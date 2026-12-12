import { resolveBrand } from '../shared/brands'
import { anchorPct, looksLikePart } from '../shared/anchor'
import type { Deal } from '../shared/types'
import type { Ctx, Env } from './env'
import { getSnapshot } from './cache'
import type { Snapshot } from './upstream'
import { fetchVtexJson, parseVtexProducts, productToDeal, VTEX_STORES, type VtexStore } from './search/lib/vtex'
import { fetchShopifyJson, SHOPIFY_BR_STORES, type ShopifyStore } from './search/lib/shopifyBr'
import { listShopeeFlash } from './search/lib/shopeeFlash'

/**
 * Pool de ofertas físicas COM desconto verificado, direto das lojas (sem consulta de busca):
 *  - VTEX: `intelligent-search` com query VAZIA e `sort=discount:desc` (catálogo: `O=OrderByBestDiscountDESC`) → maior ListPrice→Price da loja;
 *  - Shopify BR: `/products.json` com `compare_at_price > price`.
 * Passa pelas regras de {@link anchorPct} (≤ 3× o preço, 5–85%), sem brinde de R$ 0, sem peça de reposição, com foto.
 * Cache no mesmo esquema do resto (memória → Cache API → KV); a resposta NUNCA espera uma loja lenta.
 */
export const POOL_KEY = 'pool:verified'
export const POOL_STORE_TIMEOUT_MS = 2_200
/** No caminho do pedido (sem cache) cada loja tem ~1 s: a mais lenta não atrasa a Home. O cron usa o limite largo. */
export const POOL_REQUEST_STORE_TIMEOUT_MS = 1_000
/** Quanto a resposta de /api/deals espera pelo pool quando ele não está em cache. */
export const POOL_BUDGET_MS = 1_200
export const POOL_PER_STORE = 8
export const POOL_MAX = 120
export const POOL_CONCURRENCY = 5
/** Piso: abaixo de R$ 15 é brinde/peça, não oferta. */
export const POOL_MIN_PRICE = 15

/** Lojas rápidas e de produto próprio (marketplaces gerais ficam de fora: o sort por desconto deles é ruído). */
const POOL_VTEX = ['polishop', 'electrolux', 'philco', 'arno', 'oster', 'asics', 'mizuno', 'trackfield', 'reserva', 'farm', 'cea', 'epocacosmeticos', 'drogariasaopaulo', 'hering', 'multilaser']
const POOL_SHOPIFY = ['sallve', 'simpleorganic', 'insider', 'cariuma', 'boldsnacks', 'lolacosmetics', 'desincha', 'dailus', 'yuool', 'zissou', 'linus', 'cadernointeligente', 'coffeemais', 'carenaturalbeauty']

export function poolVtexEndpoint(store: VtexStore): string {
  if (store.mode === 'catalog') return `https://${store.host}/api/catalog_system/pub/products/search?O=OrderByBestDiscountDESC&_from=0&_to=11`
  return `https://${store.host}/api/io/_v/api/intelligent-search/product_search/?query=&sort=discount:desc&count=12`
}

export const poolShopifyEndpoint = (store: ShopifyStore) => `https://${store.host}/products.json?limit=100`

/** Filtro de sanidade comum: âncora real, foto, preço mínimo, sem peça. Devolve a oferta com o % recalculado, ou null. */
export function verifiedDeal(d: Deal): Deal | null {
  if (!d.imageUrl || !(d.price >= POOL_MIN_PRICE)) return null
  const pct = anchorPct(d)
  if (pct === null) return null
  if (looksLikePart(d.title)) return null
  return { ...d, discountPercentage: pct }
}

export function dealsFromVtexPool(payload: unknown, store: VtexStore): Deal[] {
  const out: Deal[] = []
  for (const product of parseVtexProducts(payload)) {
    const deal = productToDeal(product, store)
    const ok = deal && verifiedDeal(deal)
    if (ok) out.push(ok)
  }
  return out.sort((a, b) => (b.discountPercentage ?? 0) - (a.discountPercentage ?? 0)).slice(0, POOL_PER_STORE)
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const money = (v: unknown): number | undefined => {
  const n = Number(str(v).replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined
}
const GIFT = /\b(?:gift ?card|cartao[- ]presente|vale[- ]presente|brinde)\b/i

/** `/products.json` (formato do admin público do Shopify): variantes com `price` e `compare_at_price` em texto decimal. */
export function dealsFromShopifyPool(payload: unknown, store: ShopifyStore): Deal[] {
  const products = isRecord(payload) && Array.isArray(payload.products) ? payload.products.filter(isRecord) : []
  const resolved = resolveBrand({ host: store.host.replace(/^www\./, ''), name: store.name, slug: store.slug })
  const out: Deal[] = []
  for (const p of products) {
    const title = str(p.title).trim()
    const id = str(p.id)
    const handle = str(p.handle).trim()
    if (!title || !id || !/^[a-z0-9][a-z0-9-]*$/i.test(handle) || GIFT.test(title)) continue
    const variants = Array.isArray(p.variants) ? p.variants.filter(isRecord) : []
    // Melhor variante: disponível, preço > 0 (R$ 0 é brinde) e compare_at maior.
    let best: { price: number; was: number } | null = null
    for (const v of variants) {
      if (v.available === false) continue
      const price = money(v.price)
      const was = money(v.compare_at_price)
      if (!price || !was || was <= price) continue
      if (!best || 1 - price / was > 1 - best.price / best.was) best = { price, was }
    }
    if (!best) continue
    const images = Array.isArray(p.images) ? p.images.filter(isRecord) : []
    const first = images[0] ?? (isRecord(p.image) ? p.image : undefined)
    const src = first ? str(first.src) : ''
    const imageUrl = src.startsWith('//') ? 'https:' + src : src.startsWith('https://') ? src : src.startsWith('http://') ? 'https://' + src.slice(7) : ''
    const deal: Deal = {
      id: `shopify:${store.slug}:${id}`,
      title,
      price: best.price,
      originalPrice: best.was,
      discountPercentage: null,
      currency: 'BRL',
      imageUrl,
      sourceUrl: `https://${store.host}/products/${handle}`,
      store: { name: store.name, slug: store.slug, domain: store.host.replace(/^www\./, ''), brand: resolved?.key ?? store.brand },
      source: 'shopify',
      origin: 'store',
    }
    const ok = verifiedDeal(deal)
    if (ok) out.push(ok)
  }
  return out.sort((a, b) => (b.discountPercentage ?? 0) - (a.discountPercentage ?? 0)).slice(0, POOL_PER_STORE)
}

/** Intercala por loja (cada loja da melhor para a pior) para a lista não vir em blocos de uma marca só. */
export function roundRobinByStore(groups: Deal[][], max = POOL_MAX): Deal[] {
  const out: Deal[] = []
  const seen = new Set<string>()
  for (let i = 0; out.length < max; i++) {
    let any = false
    for (const g of groups) {
      const d = g[i]
      if (!d) continue
      any = true
      if (seen.has(d.id)) continue
      seen.add(d.id)
      out.push(d)
    }
    if (!any) break
  }
  return out
}

/** Alterna fontes e, dentro de cada fonte, lojas; limita a concentração nas primeiras posições. */
export function roundRobinBySource(groups: Deal[][], max = POOL_MAX): Deal[] {
  const bySource = new Map<string, Deal[][]>()
  for (const group of groups) {
    const source = group[0]?.source
    if (!source) continue
    const stores = bySource.get(source) ?? []
    stores.push(group)
    bySource.set(source, stores)
  }
  const sources = [...bySource.entries()].map(([source, stores]) => {
    const ordered: Deal[] = []
    const longest = Math.max(0, ...stores.map((store) => store.length))
    for (let i = 0; i < longest; i++) for (const store of stores) if (store[i]) ordered.push(store[i])
    return { source, ordered, cursor: 0, count: 0 }
  })
  const out: Deal[] = []
  const seen = new Set<string>()
  const fairLimit = Math.ceil(Math.min(max, 40) * 0.45)
  while (out.length < max) {
    const candidates = sources.filter((group) => group.count < (sources.length > 1 && out.length < 40 ? fairLimit : max))
    let selected: typeof sources[number] | undefined
    let deal: Deal | undefined
    const orderedCandidates = candidates.sort((a, b) => a.count - b.count)
    for (const group of orderedCandidates) {
      while (group.cursor < group.ordered.length) {
        const candidate = group.ordered[group.cursor++]
        if (!seen.has(candidate.id)) { deal = candidate; break }
      }
      if (deal) { selected = group; break }
    }
    // O teto só ordena as 40 primeiras: se as fontes abaixo dele acabaram, segue com as que ainda têm ofertas.
    if (!selected) {
      const eligible = new Set(orderedCandidates)
      for (const group of sources.filter((item) => !eligible.has(item)).sort((a, b) => a.count - b.count)) {
        while (group.cursor < group.ordered.length) {
          const candidate = group.ordered[group.cursor++]
          if (!seen.has(candidate.id)) { deal = candidate; break }
        }
        if (deal) { selected = group; break }
      }
    }
    if (!selected || !deal) break
    seen.add(deal.id)
    selected.count++
    out.push(deal)
  }
  return out
}

/** Busca o pool com limite de subrequests; cada timeout começa quando o job inicia. */
export async function fetchVerifiedPool(timeoutMs = POOL_STORE_TIMEOUT_MS, concurrency = POOL_CONCURRENCY): Promise<Snapshot> {
  const vtex = VTEX_STORES.filter((s) => POOL_VTEX.includes(s.slug))
  const shopify = SHOPIFY_BR_STORES.filter((s) => POOL_SHOPIFY.includes(s.slug))
  const jobs: Array<() => Promise<Deal[]>> = [
    () => listShopeeFlash({}, {}, timeoutMs).then((snap) => snap.deals.slice(0, POOL_PER_STORE)),
  ]
  for (let i = 0; i < Math.max(vtex.length, shopify.length); i++) {
    const shop = shopify[i]
    if (shop) jobs.push(() => fetchShopifyJson(poolShopifyEndpoint(shop), timeoutMs).then((payload) => dealsFromShopifyPool(payload, shop)))
    const store = vtex[i]
    if (store) jobs.push(() => fetchVtexJson(poolVtexEndpoint(store), timeoutMs).then((payload) => dealsFromVtexPool(payload, store)))
  }

  const settled: PromiseSettledResult<Deal[]>[] = new Array(jobs.length)
  let next = 0
  const worker = async () => {
    while (true) {
      const index = next++
      if (index >= jobs.length) return
      try {
        settled[index] = { status: 'fulfilled', value: await jobs[index]() }
      } catch (reason) {
        settled[index] = { status: 'rejected', reason }
      }
    }
  }
  const limit = Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : POOL_CONCURRENCY
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker))
  const groups = settled.filter((r): r is PromiseFulfilledResult<Deal[]> => r.status === 'fulfilled').map((r) => r.value)
  return { deals: roundRobinBySource(groups), fetchedAt: Date.now(), next: null, source: 'stores' }
}

const timeout = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms))

/**
 * O pool para a resposta de /api/deals: do cache na hora; sem cache, espera no máximo `budgetMs` e segue sem ele
 * (a busca continua em segundo plano e o próximo pedido já encontra). Nunca lança.
 */
export async function verifiedPool(env: Env, ctx: Ctx, budgetMs = POOL_BUDGET_MS): Promise<Deal[]> {
  const job = getSnapshot(env, ctx, POOL_KEY, () => fetchVerifiedPool(POOL_REQUEST_STORE_TIMEOUT_MS)).then((r) => r.snap.deals, () => [] as Deal[])
  if (ctx.waitUntil) ctx.waitUntil(job)
  const got = await Promise.race([job, timeout(budgetMs)])
  return got ?? []
}
