import { canonicalQuery } from '../../../shared/ptSynonyms'
import type { Deal, SourceState } from '../../../shared/types'
import type { StoreRetrySource } from '../../cursor'
import type { Ctx, Env } from '../../env'
import { isShopifySearchUrl, searchShopifyBrStores } from './shopifyBr'
import { isShopeeSearchUrl, searchShopee, shopeeCredentials } from './shopee'
import { searchShopeeFlashCached } from './shopeeFlash'
import { isVtexSearchUrl, searchVtexStores } from './vtex'

const STORE_SEARCH_BUDGET_MS = 1_800
const STORE_RETRY_BUDGET_MS = 2_200
const TIMED_OUT = Symbol('store search timed out')

/** Uma fonte lenta pode aquecer seu cache sem bloquear as ofertas que as outras já entregaram. */
async function withinBudget<T>(lookup: Promise<T>, ctx: Ctx, budgetMs: number): Promise<T | typeof TIMED_OUT | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      ctx.waitUntil?.(lookup.catch(() => null))
      resolve(TIMED_OUT)
    }, budgetMs)
  })
  try {
    return await Promise.race([lookup, deadline])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export type LiveStoreStatus = { vtex: SourceState; shopify: SourceState; shopee: SourceState }
type Lookup<T> = T | typeof TIMED_OUT | null

/** Candidatas por fonte, ou por que não vieram. `off` só quando falta credencial (Shopee); nunca expõe a credencial. */
function stateOf(result: Lookup<{ deals: Deal[]; failed?: true }>, asked: boolean): SourceState {
  if (!asked) return 'skip'
  if (result === TIMED_OUT) return 'timeout'
  if (!result || result.failed) return 'error'
  return result.deals.length
}

export async function searchLiveStores(
  query: string, env: Env = {}, ctx: Ctx = {}, page = 1, retry?: StoreRetrySource,
): Promise<{ at: number; deals: Deal[]; more: boolean; partial?: StoreRetrySource; status?: LiveStoreStatus }> {
  const q = canonicalQuery(query)
  const budgetMs = retry ? STORE_RETRY_BUDGET_MS : STORE_SEARCH_BUDGET_MS
  const askVtex = retry !== 'shopee'
  const askShopify = !retry && page === 1
  const shopeeOn = !!shopeeCredentials(env)
  const askShopee = retry !== 'vtex'
  const [vtex, shopify, shopee] = await Promise.all([
    askVtex ? withinBudget(searchVtexStores(q, env, ctx, page), ctx, budgetMs) : null,
    askShopify ? withinBudget(searchShopifyBrStores(q, env, ctx), ctx, budgetMs) : null,
    askShopee ? withinBudget(searchShopee(q, env, ctx, page), ctx, budgetMs) : null,
  ])
  const status: LiveStoreStatus = {
    vtex: stateOf(vtex, askVtex),
    shopify: stateOf(shopify, askShopify),
    shopee: shopeeOn ? stateOf(shopee, askShopee) : 'off',
  }
  const deals: Deal[] = []
  const seen = new Set<string>()
  const ats: number[] = []
  for (const r of [vtex, shopify, shopee]) {
    if (!r || typeof r === 'symbol') continue
    if (r.deals.length) ats.push(r.at)
    for (const d of r.deals) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      deals.push(d)
    }
  }
  // Flash sale pública: só o recorte já em cache (aquecido pelo pool da Home).
  // Sem fetch aqui — a busca não pode competir com o orçamento nem com os mocks.
  if (page === 1 && !retry) {
    for (const d of searchShopeeFlashCached(q)) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      deals.push(d)
    }
  }
  const paginated = [vtex, shopee]
  const more = paginated.some((result) => result !== null && typeof result !== 'symbol' && result.more)
  const partial = vtex === TIMED_OUT
    ? (shopee === TIMED_OUT ? 'both' : 'vtex')
    : shopee === TIMED_OUT ? 'shopee' : undefined
  return { at: ats.length ? Math.min(...ats) : Date.now(), deals, more, ...(partial && { partial }), status }
}

/** URL de busca de qualquer vitrine ao vivo (VTEX ou Shopify BR) — útil para separar das chamadas à comunidade. */
export function isStoreSearchUrl(url: string): boolean {
  return isVtexSearchUrl(url) || isShopifySearchUrl(url) || isShopeeSearchUrl(url)
}
