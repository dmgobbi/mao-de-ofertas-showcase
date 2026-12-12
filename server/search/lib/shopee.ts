import { norm } from '../../../shared/text'
import { SHOPEE_MAX_PAGE, isShopeeAffiliateUrl, shopeeProductKey, validShopeePageRef } from '../../../shared/shopeeUrls'
import type { Deal } from '../../../shared/types'
import { isRelevantStoreProduct } from '../../../shared/relevance'
import { monetize } from '../../monetize'
import type { Ctx, Env } from '../../env'

/**
 * Shopee Affiliate Open API BR (GraphQL `productOfferV2`), para a busca de valor.
 *  - POST https://open-api.affiliate.shopee.com.br/graphql
 *  - `Authorization: SHA256 Credential={appId}, Timestamp={unix s}, Signature={sha256 hex de appId + timestamp + payload + secret}`
 *  - Só Web Crypto (Workers / Pages Functions): nada de `node:crypto`.
 *  - Sem `SHOPEE_AFFILIATE_APP_ID` / `SHOPEE_AFFILIATE_SECRET`: não faz nada (sem rede, sem KV, sem erro).
 *  - Falha da Shopee nunca derruba a busca: devolve vazio.
 * Nunca inventa temperatura (vendas/estrelas não viram “quente”).
 */
export const SHOPEE_ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql'
export const SHOPEE_TIMEOUT_MS = 2_000
export const SHOPEE_CACHE_MS = 5 * 60_000
export const SHOPEE_PAGE_SIZE = 20
export { SHOPEE_MAX_PAGE }
const SHOPEE_KV_TTL_S = 600
const SHOPEE_KV_PREFIX = 'deals:search:shopee:'
const MAX_MEMORY_PAGES = 128
const MAX_LOOKUP_PAGES = 32
const BACKOFF_RATE_LIMIT_MS = 60_000
const BACKOFF_NO_ACCESS_MS = 10 * 60_000

type Credentials = { appId: string; secret: string }

/** As duas variáveis, sem espaços; qualquer uma faltando = adaptador desligado. */
export function shopeeCredentials(env: Pick<Env, 'SHOPEE_AFFILIATE_APP_ID' | 'SHOPEE_AFFILIATE_SECRET'> = {}): Credentials | null {
  const appId = typeof env.SHOPEE_AFFILIATE_APP_ID === 'string' ? env.SHOPEE_AFFILIATE_APP_ID.trim() : ''
  const secret = typeof env.SHOPEE_AFFILIATE_SECRET === 'string' ? env.SHOPEE_AFFILIATE_SECRET.trim() : ''
  return appId && secret ? { appId, secret } : null
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Cabeçalho `Authorization`. `payload` é a string EXATA do corpo enviado (byte a byte). */
export async function shopeeAuthorization(appId: string, secret: string, payload: string, timestamp: number): Promise<string> {
  const signature = await sha256Hex(`${appId}${timestamp}${payload}${secret}`)
  return `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`
}

/** Corpo GraphQL. A palavra vai como literal JSON (aspas e barras escapadas): não há como a busca fechar a string e injetar campos. */
export function shopeePayload(keyword: string, page = 1, limit = SHOPEE_PAGE_SIZE): string {
  const kw = JSON.stringify(keyword.slice(0, 80))
  const p = Math.max(1, Math.min(SHOPEE_MAX_PAGE, Math.floor(page)))
  const query = `query { productOfferV2(keyword: ${kw}, listType: 0, sortType: 1, page: ${p}, limit: ${limit}) { nodes { itemId productName productLink offerLink imageUrl priceMin priceMax priceDiscountRate sales ratingStar shopId shopName } pageInfo { page limit hasNextPage } } }`
  return JSON.stringify({ query })
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN
  return Number.isFinite(n) ? n : undefined
}

function priceInReais(raw: unknown): number | undefined {
  return typeof raw === 'string' && !/^\d+(?:[.,]\d+)?$/.test(raw.trim()) ? undefined : num(raw)
}
const httpsUrl = (v: unknown) => {
  const s = str(v)
  return s.startsWith('//') ? 'https:' + s : /^https?:\/\//i.test(s) ? s : ''
}
function shopeeId(value: unknown): string | null {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null
  const id = str(value)
  return /^[1-9]\d{0,18}$/.test(id) ? id : null
}

export function shopeeNodeToDeal(node: unknown): Deal | null {
  if (!isRecord(node)) return null
  const itemId = shopeeId(node.itemId)
  const shopId = shopeeId(node.shopId)
  const title = str(node.productName).replace(/\s+/g, ' ')
  const imageUrl = httpsUrl(node.imageUrl)
  const price = priceInReais(node.priceMin)
  if (!itemId || !shopId || !title || !imageUrl || !price || price <= 0) return null

  const key = `${shopId}:${itemId}`
  const productLink = httpsUrl(node.productLink)
  const sourceUrl = shopeeProductKey(productLink) === key ? monetize(productLink) : `https://shopee.com.br/product/${shopId}/${itemId}`
  const offerLink = httpsUrl(node.offerLink)
  const rate = num(node.priceDiscountRate)
  const discount = priceInReais(node.priceMax) === price && rate !== undefined && Number.isInteger(rate) && rate > 0 && rate < 100 ? rate : null
  return {
    id: `shopee:${itemId}`,
    title,
    price,
    discountPercentage: discount,
    currency: 'BRL',
    imageUrl,
    sourceUrl,
    ...(isShopeeAffiliateUrl(offerLink, key) ? { affiliateUrl: offerLink } : {}),
    store: { name: 'Shopee', slug: 'shopee', domain: 'shopee.com.br', brand: 'shopee' },
    source: 'shopee',
    origin: 'store',
  }
}

export type ShopeePage = { at: number; deals: Deal[]; more: boolean }

/** Códigos de erro da Open API → quanto tempo calar (sem tempestade de tentativas). */
const blockedUntil = new Map<string, number>()
export function __resetShopee() {
  mem.clear()
  blockedUntil.clear()
}
const mem = new Map<string, ShopeePage>()

const accountKey = (appId: string) => `v4:${encodeURIComponent(appId)}:`

function rememberPage(key: string, page: ShopeePage): void {
  mem.delete(key)
  mem.set(key, page)
  if (mem.size > MAX_MEMORY_PAGES) {
    const oldest = mem.keys().next().value
    if (oldest !== undefined) mem.delete(oldest)
  }
}

const fresh = (page: ShopeePage, now: number) => page.at <= now && now - page.at < SHOPEE_CACHE_MS

async function readCachedPage(env: Env, key: string): Promise<ShopeePage | null> {
  const hit = mem.get(key)
  if (hit && fresh(hit, Date.now())) return hit
  try {
    const raw = await env.KV?.get(SHOPEE_KV_PREFIX + key)
    if (raw) {
      const page = JSON.parse(raw) as ShopeePage
      if (Array.isArray(page?.deals) && typeof page.more === 'boolean' && typeof page.at === 'number' && fresh(page, Date.now())) {
        rememberPage(key, page)
        return page
      }
    }
  } catch {
    /* página ausente ou indisponível */
  }
  return null
}

/** Reaproveita o cache da Open API sem disparar buscas a partir de uma referência do cliente. */
export function createShopeeOfferLookup(env: Env) {
  const appId = shopeeCredentials(env)?.appId
  const pages = new Map<string, Promise<ShopeePage | null>>()
  return async (reference: unknown, id: string, productKey: string) => {
    const ref = validShopeePageRef(reference)
    if (!appId || !ref) return null
    let page = pages.get(ref)
    if (!page) {
      if (pages.size >= MAX_LOOKUP_PAGES) return null
      page = readCachedPage(env, accountKey(appId) + ref)
      pages.set(ref, page)
    }
    const deal = (await page)?.deals.find((item) => item?.id === id && item.source === 'shopee'
      && shopeeProductKey(item.sourceUrl) === productKey && typeof item.affiliateUrl === 'string'
      && isShopeeAffiliateUrl(item.affiliateUrl, productKey))
    return deal ? { deal, appId } : null
  }
}

function withPageReference(page: ShopeePage, reference: string): ShopeePage {
  return { ...page, deals: page.deals.map((deal) => ({ ...deal, shopeePageRef: reference })) }
}

/** Recupera apenas ofertas ainda frescas que o servidor recebeu da conta configurada. */
export function findShopeeDeal(env: Env, id: string): { deal: Deal; appId: string } | null {
  const appId = shopeeCredentials(env)?.appId
  if (!appId) return null
  const prefix = accountKey(appId)
  const now = Date.now()
  for (const [key, page] of mem) {
    if (!key.startsWith(prefix) || !fresh(page, now)) continue
    const deal = page.deals.find((offer) => offer?.id === id && offer.source === 'shopee')
    if (deal) return { deal, appId }
  }
  return null
}

function errorCode(body: unknown): number | undefined {
  if (!isRecord(body) || !Array.isArray(body.errors) || !body.errors.length) return undefined
  const first = body.errors[0]
  const code = isRecord(first) && isRecord(first.extensions) ? num(first.extensions.code) : undefined
  return code ?? 0
}

export async function fetchShopeePage(creds: Credentials, query: string, page: number, now = () => Date.now()): Promise<ShopeePage> {
  const payload = shopeePayload(query, page)
  const timestamp = Math.floor(now() / 1000)
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), SHOPEE_TIMEOUT_MS)
  try {
    const authorization = await shopeeAuthorization(creds.appId, creds.secret, payload, timestamp)
    ctl.signal.throwIfAborted()
    const res = await fetch(SHOPEE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MaoDeOfertas/1.0 (+https://maodeofertas.com.br)',
        Authorization: authorization,
      },
      body: payload,
      redirect: 'error',
      signal: ctl.signal,
    })
    if (!res.ok) throw new Error(`shopee ${res.status}`)
    const body: unknown = await res.json()
    ctl.signal.throwIfAborted()
    // Erros de GraphQL chegam com HTTP 200.
    const code = errorCode(body)
    if (code !== undefined) {
      const pause = code === 10030 ? BACKOFF_RATE_LIMIT_MS : code === 10035 ? BACKOFF_NO_ACCESS_MS : 0
      if (pause) blockedUntil.set(creds.appId, Math.max(blockedUntil.get(creds.appId) ?? 0, now() + pause))
      throw new Error(`shopee error ${code}`)
    }
    const data = isRecord(body) && isRecord(body.data) && isRecord(body.data.productOfferV2) ? body.data.productOfferV2 : null
    const info = data && isRecord(data.pageInfo) ? data.pageInfo : null
    if (!data || !Array.isArray(data.nodes) || typeof info?.hasNextPage !== 'boolean' || (info.page != null && info.page !== page)) {
      throw new Error('página Shopee inválida')
    }
    const seen = new Set<string>()
    const deals: Deal[] = []
    for (const node of data.nodes) {
      const deal = shopeeNodeToDeal(node)
      if (!deal || seen.has(deal.id)) continue
      if (!isRelevantStoreProduct(query, deal.title, 'Shopee')) continue
      seen.add(deal.id)
      deals.push(deal)
    }
    return { at: now(), deals, more: info.hasNextPage && page < SHOPEE_MAX_PAGE }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Busca na Shopee. Desligada sem credenciais (nada de rede, nada de KV); qualquer falha vira “sem ofertas”, com `failed`
 * (pausa por limite ou erro) só para o diagnóstico `sources` — nunca vai para o cache.
 */
export async function searchShopee(query: string, env: Env = {}, ctx: Ctx = {}, page = 1): Promise<ShopeePage & { failed?: true }> {
  const empty = { at: Date.now(), deals: [] as Deal[], more: false }
  const creds = shopeeCredentials(env)
  const text = norm(query)
  if (!creds || !text || !Number.isInteger(page) || page < 1 || page > SHOPEE_MAX_PAGE) return empty
  try {
    const ref = `${page}:${await sha256Hex(JSON.stringify([creds.secret, text]))}`
    const key = accountKey(creds.appId) + ref
    const hit = await readCachedPage(env, key)
    if (hit) return withPageReference(hit, ref)

    const until = blockedUntil.get(creds.appId) ?? 0
    if (Date.now() < until) return { ...empty, failed: true }
    blockedUntil.delete(creds.appId)
    const packed = await fetchShopeePage(creds, text, page)
    rememberPage(key, packed)
    const write = env.KV?.put(SHOPEE_KV_PREFIX + key, JSON.stringify(packed), { expirationTtl: SHOPEE_KV_TTL_S }).catch(() => undefined)
    if (write) ctx.waitUntil ? ctx.waitUntil(write) : void write
    return withPageReference(packed, ref)
  } catch {
    return { ...empty, failed: true }
  }
}

export function isShopeeSearchUrl(url: string): boolean {
  return url === SHOPEE_ENDPOINT
}
