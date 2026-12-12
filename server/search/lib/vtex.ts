import { resolveBrand } from '../../../shared/brands'
import { norm } from '../../../shared/text'
import type { Deal } from '../../../shared/types'
import { isFurniturePuff, isRelevantStoreProduct } from '../../../shared/relevance'
import type { Ctx, Env } from '../../env'
import { routeStores, type RoutableStore } from './storeRouting'

export const VTEX_TIMEOUT_MS = 2_500
export const VTEX_CACHE_MS = 5 * 60_000
const VTEX_KV_TTL_S = 600
const VTEX_SEARCH_TIMEOUT_MS = 1_650
const VTEX_IS_DISCOVERY_TIMEOUT_MS = 1_100
const VTEX_PARTIAL_CACHE_MS = 30_000

export const VTEX_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (compatible; MaoDeOfertas/1.0; +https://maodeofertas.com.br) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
} as const

export type VtexStore = RoutableStore & {
  slug: string
  name: string
  host: string
  brand: string
  mode: 'is' | 'catalog' | 'is-then-catalog'
}

/**
 * Lojas VTEX verificadas ao vivo (JSON público 200/206, sem WAF/captcha, preço em BRL, imagem e URL canônica /p).
 * A ordem é a prioridade dentro de cada categoria: especialista antes de marketplace.
 * Home (nov/2026): Le Biscuit (móveis e decoração, IS e catálogo sem WAF nas sondas do #49) vem antes dos marketplaces.
 * Fora (nov/2026): Petz, Petlove, Netshoes, Centauro, Drogasil, Raia, Sephora, Riachuelo, Extra, Ponto e Casas Bahia (403/WAF);
 * Cobasi, Ri Happy, Vivara e Sam's Club (JSON ok, mas ~1,8–2,5 s por consulta); Fast Shop (503), Leroy, Decathlon, Kalunga, Tok&Stok (sem API pública);
 * Beleza na Web (timeout), MadeiraMadeira, Camicado e loja LG BR (sem API pública).
 * Incluídas em 29/11/2026 após probe público 200/206, <1,2 s, preço em BRL e URL /p: Mondial e Britânia (IS), Brastemp e Consul (catálogo; IS da Brastemp veio vazio para geladeira),
 * Samsung Shop (IS; o catálogo devolve controle remoto) e Casa e Vídeo (IS; o catálogo mistura outras categorias).
 */
export const VTEX_STORES: VtexStore[] = [
  { slug: 'drogariasaopaulo', name: 'Drogaria São Paulo', host: 'www.drogariasaopaulo.com.br', brand: 'drogariasaopaulo', mode: 'is-then-catalog', categories: ['beauty', 'skincare', 'pharma'], aliases: ['drogaria sao paulo'], general: true },
  { slug: 'epocacosmeticos', name: 'Época Cosméticos', host: 'www.epocacosmeticos.com.br', brand: 'epocacosmeticos', mode: 'catalog', categories: ['beauty', 'skincare'], aliases: ['epoca', 'epoca cosmeticos'], general: true },
  { slug: 'paguemenos', name: 'Pague Menos', host: 'www.paguemenos.com.br', brand: 'paguemenos', mode: 'is', categories: ['beauty', 'skincare', 'pharma', 'market'], aliases: ['pague menos', 'paguemenos'] },
  { slug: 'lebiscuit', name: 'Le Biscuit', host: 'www.lebiscuit.com.br', brand: 'lebiscuit', mode: 'is-then-catalog', categories: ['home'], aliases: ['le biscuit', 'lebiscuit'] },
  { slug: 'polishop', name: 'Polishop', host: 'www.polishop.com.br', brand: 'polishop', mode: 'is', categories: ['appliances', 'home'], aliases: ['polishop'] },
  { slug: 'electrolux', name: 'Electrolux', host: 'loja.electrolux.com.br', brand: 'electrolux', mode: 'is', categories: ['appliances'], aliases: ['electrolux'] },
  { slug: 'philco', name: 'Philco', host: 'www.philco.com.br', brand: 'philco', mode: 'is', categories: ['appliances', 'electronics'], aliases: ['philco'] },
  { slug: 'mondial', name: 'Mondial', host: 'www.mondial.com.br', brand: 'mondial', mode: 'is', categories: ['appliances'], aliases: ['mondial'] },
  { slug: 'britania', name: 'Britânia', host: 'www.britania.com.br', brand: 'britania', mode: 'is', categories: ['appliances'], aliases: ['britania'] },
  { slug: 'brastemp', name: 'Brastemp', host: 'www.brastemp.com.br', brand: 'brastemp', mode: 'catalog', categories: ['appliances'], aliases: ['brastemp'] },
  { slug: 'consul', name: 'Consul', host: 'www.consul.com.br', brand: 'consul', mode: 'catalog', categories: ['appliances'], aliases: ['consul'] },
  { slug: 'trackfield', name: 'Track&Field', host: 'www.tf.com.br', brand: 'trackfield', mode: 'is', categories: ['shoes', 'sports'], aliases: ['track field', 'trackfield', 'track and field'] },
  { slug: 'mizuno', name: 'Mizuno', host: 'www.mizuno.com.br', brand: 'mizuno', mode: 'is', categories: ['shoes', 'sports'], aliases: ['mizuno'] },
  { slug: 'asics', name: 'ASICS', host: 'www.asics.com.br', brand: 'asics', mode: 'is', categories: ['shoes', 'sports'], aliases: ['asics'] },
  { slug: 'cea', name: 'C&A', host: 'www.cea.com.br', brand: 'cea', mode: 'is', categories: ['fashion', 'underwear', 'shoes'], aliases: ['cea', 'c&a'], general: true },
  { slug: 'hering', name: 'Hering', host: 'www.hering.com.br', brand: 'hering', mode: 'catalog', categories: ['fashion', 'underwear'], aliases: ['hering'] },
  { slug: 'reserva', name: 'Reserva', host: 'www.usereserva.com', brand: 'reserva', mode: 'is-then-catalog', categories: ['fashion'], aliases: ['reserva', 'usereserva'] },
  { slug: 'farm', name: 'FARM Rio', host: 'www.farmrio.com.br', brand: 'farm', mode: 'is', categories: ['fashion'], aliases: ['farm', 'farm rio'] },
  { slug: 'carrefour', name: 'Carrefour', host: 'www.carrefour.com.br', brand: 'carrefour', mode: 'is', categories: ['beauty', 'skincare', 'pharma', 'sports', 'appliances', 'electronics', 'home', 'pet', 'market', 'drinkware', 'snacks'], aliases: ['carrefour'], general: true },
  { slug: 'americanas', name: 'Americanas', host: 'www.americanas.com.br', brand: 'americanas', mode: 'is', categories: ['beauty', 'skincare', 'pharma', 'shoes', 'appliances', 'electronics', 'home', 'pet', 'market', 'drinkware', 'eyewear'], aliases: ['americanas'], general: true },
  { slug: 'arno', name: 'Arno', host: 'www.arno.com.br', brand: 'arno', mode: 'is', categories: ['appliances'], aliases: ['arno'] },
  { slug: 'oster', name: 'Oster', host: 'www.oster.com.br', brand: 'oster', mode: 'is', categories: ['appliances'], aliases: ['oster'] },
  { slug: 'multilaser', name: 'Multilaser', host: 'www.multilaser.com.br', brand: 'multilaser', mode: 'is', categories: ['electronics', 'appliances'], aliases: ['multilaser'] },
  { slug: 'samsungshop', name: 'Samsung', host: 'shop.samsung.com.br', brand: 'samsung', mode: 'is', categories: ['electronics'], aliases: ['samsung'] },
  { slug: 'casaevideo', name: 'Casa e Vídeo', host: 'www.casaevideo.com.br', brand: 'casaevideo', mode: 'is', categories: ['electronics', 'appliances'], aliases: ['casa e video', 'casaevideo'] },
]

/** Teto de lojas VTEX por busca: cobre a categoria sem estourar subrequests do Worker. */
export const VTEX_MAX_STORES = 6

/** Lojas VTEX consultadas para esta busca (citadas pelo nome > categoria > conjunto geral). */
export function routeVtexStores(query: string): VtexStore[] {
  return routeStores(query, VTEX_STORES, VTEX_MAX_STORES)
}

const VTEX_HOSTS = new Set(VTEX_STORES.map((s) => s.host.replace(/^www\./, '')))

export function isVtexSearchUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    return VTEX_HOSTS.has(host) && /\/api\//.test(url)
  } catch {
    return false
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export function parseVtexProducts(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (isRecord(payload) && Array.isArray(payload.products)) return payload.products.filter(isRecord)
  return []
}

function num(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.replace(/\s/g, '').replace(',', '.'))
    if (Number.isFinite(n)) return n
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function http(v: unknown): string | undefined {
  const s = str(v)
  if (s.startsWith('https://') || s.startsWith('http://')) return s
  if (s.startsWith('//')) return 'https:' + s
}

function priceRangeOf(product: Record<string, unknown>): { price?: number; list?: number } {
  const range = isRecord(product.priceRange) ? product.priceRange : undefined
  const selling = range && isRecord(range.sellingPrice) ? range.sellingPrice : undefined
  const list = range && isRecord(range.listPrice) ? range.listPrice : undefined
  const lowList = num(list?.lowPrice)
  const highList = num(list?.highPrice)
  return {
    price: num(selling?.lowPrice) ?? num(selling?.highPrice),
    list: lowList === highList ? lowList : undefined,
  }
}

type Offer = { price: number; list: number; available: boolean }

function offersOf(product: Record<string, unknown>): Offer[] {
  const items = Array.isArray(product.items) ? product.items.filter(isRecord) : []
  const out: Offer[] = []
  for (const item of items) {
    const sellers = Array.isArray(item.sellers) ? item.sellers.filter(isRecord) : []
    for (const seller of sellers) {
      const offer = isRecord(seller.commertialOffer)
        ? seller.commertialOffer
        : isRecord(seller.commercialOffer)
          ? seller.commercialOffer
          : undefined
      if (!offer) continue
      const price = num(offer.Price) ?? num(offer.spotPrice) ?? 0
      const list = num(offer.ListPrice) ?? 0
      const qty = num(offer.AvailableQuantity) ?? 0
      out.push({ price, list, available: qty > 0 || offer.IsAvailable === true })
    }
  }
  return out
}

function imageOf(product: Record<string, unknown>): string | undefined {
  const items = Array.isArray(product.items) ? product.items.filter(isRecord) : []
  for (const item of items) {
    const images = Array.isArray(item.images) ? item.images.filter(isRecord) : []
    for (const image of images) {
      const url = http(image.imageUrl ?? image.url)
      if (url) return url
    }
  }
  return http(product.imageUrl ?? product.image)
}

export function productUrl(host: string, product: Record<string, unknown>): string | undefined {
  const linkText = str(product.linkText).replace(/^\/+|\/+$/g, '')
  if (linkText) return `https://${host}/${linkText}/p`
  const link = str(product.link)
  if (link.startsWith('/')) return `https://${host}${link}`
  try {
    if (link.startsWith('http')) {
      const u = new URL(link)
      u.protocol = 'https:'
      u.host = host
      return u.toString()
    }
  } catch {
    /* link inválido */
  }
}

/** Alguns sellers de marketplace mandam o nome com CDATA cru ("![cdata[Ração Premier…]]"). */
export function cleanTitle(raw: string): string {
  return raw.replace(/<?!?\[cdata\[/gi, '').replace(/\]\]>?/g, '').replace(/\s+/g, ' ').trim()
}

export function productToDeal(product: Record<string, unknown>, store: VtexStore): Deal | null {
  const title = cleanTitle(str(product.productName || product.productTitle || product.name))
  const id = str(product.productId || product.cacheId || product.id)
  if (!title || !id) return null
  const url = productUrl(store.host, product)
  const imageUrl = imageOf(product)
  if (!url || !imageUrl) return null

  const range = priceRangeOf(product)
  const offers = offersOf(product)
  const available = offers.filter((o) => o.available && o.price > 0).sort((a, b) => a.price - b.price)
  const best = available[0]
  const price = (best?.price && best.price > 0 ? best.price : undefined)
    ?? (range.price && range.price > 0 ? range.price : undefined)
  if (!price || price <= 0) return null
  if (offers.length && !available.length) return null
  // "De" só conta com 1%+ de diferença: R$ 79,99 → R$ 79,90 não é desconto, é ruído (e o card mostraria "de" sem %).
  const realList = (v?: number) => (v && v >= price * 1.01 ? v : undefined)
  const list = realList(best ? best.list : range.list)

  const discountPercentage = list && list > price ? Math.round((1 - price / list) * 100) : null
  const resolved = resolveBrand({ host: store.host.replace(/^www\./, ''), name: store.name, slug: store.slug })

  return {
    id: `vtex:${store.slug}:${id}`,
    title,
    price,
    originalPrice: list && list > price ? list : null,
    discountPercentage: discountPercentage && discountPercentage > 0 ? discountPercentage : null,
    currency: 'BRL',
    imageUrl,
    sourceUrl: url,
    store: {
      name: store.name,
      slug: store.slug,
      domain: store.host.replace(/^www\./, ''),
      brand: resolved?.key ?? store.brand,
    },
    source: 'vtex',
    origin: 'store',
  }
}

export function dropPriceOutliers(deals: Deal[]): Deal[] {
  if (deals.length < 3) return deals
  const prices = [...deals.map((d) => d.price)].sort((a, b) => a - b)
  let cap: number
  if (prices.length === 3) cap = prices[1] * 2.5
  else {
    // Com >= 4 ofertas, a referência é a mediana da metade mais barata: anúncios inflados não puxam o teto para cima.
    const low = prices.slice(0, Math.floor(prices.length / 2))
    const m = Math.floor(low.length / 2)
    const med = low.length % 2 ? low[m] : (low[m - 1] + low[m]) / 2
    cap = med * 2.2
  }
  if (cap <= 0) return deals
  return deals.filter((d) => d.price <= cap)
}

export function dealsFromVtexPayload(payload: unknown, store: VtexStore, query: string): Deal[] {
  const deals: Deal[] = []
  const seen = new Set<string>()
  for (const product of parseVtexProducts(payload)) {
    const deal = productToDeal(product, store)
    if (!deal) continue
    // O nome da loja conta como marca: "air fryer polishop" casa com a Airfryer iChef vendida pela própria Polishop.
    if (!isRelevantStoreProduct(query, deal.title, `${str(product.brand)} ${store.name} ${(store.aliases ?? []).join(' ')}`)) continue
    if (seen.has(deal.id)) continue
    seen.add(deal.id)
    deals.push(deal)
  }
  return isFurniturePuff(query) ? deals : dropPriceOutliers(deals)
}

export const VTEX_PAGE_SIZE = 12
const VTEX_MAX_PAGES = { is: 50, catalog: Math.floor(2_500 / VTEX_PAGE_SIZE) + 1 } as const
type VtexPath = keyof typeof VTEX_MAX_PAGES

/** `page` é 1-based: IS usa `page`; o catálogo usa a janela `_from/_to` (inclusiva) do mesmo tamanho. */
export function vtexEndpoint(store: VtexStore, path: VtexPath, query: string, page = 1): string {
  const q = encodeURIComponent(query)
  const n = Math.max(1, Math.floor(page))
  if (path === 'is') return `https://${store.host}/api/io/_v/api/intelligent-search/product_search/?query=${q}&count=${VTEX_PAGE_SIZE}${n > 1 ? `&page=${n}` : ''}`
  const from = (n - 1) * VTEX_PAGE_SIZE
  return `https://${store.host}/api/catalog_system/pub/products/search?ft=${q}&_from=${from}&_to=${from + VTEX_PAGE_SIZE - 1}`
}

async function fetchVtexResponse(url: string, signal: AbortSignal) {
  const res = await fetch(url, { headers: VTEX_HEADERS, signal })
  if (res.status !== 200 && res.status !== 206) throw new Error(`vtex ${res.status}`)
  return { payload: await res.json() as unknown, resources: res.headers.get('resources') }
}

export async function fetchVtexJson(url: string, timeoutMs = VTEX_TIMEOUT_MS): Promise<unknown> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    return (await fetchVtexResponse(url, ctl.signal)).payload
  } finally {
    clearTimeout(t)
  }
}

type StorePage = { deals: Deal[]; more: boolean; path: VtexPath }

function hasNextVtexPage(path: VtexPath, page: number, payload: unknown, resources: string | null): boolean {
  if (page >= VTEX_MAX_PAGES[path]) return false
  const length = parseVtexProducts(payload).length
  if (length < VTEX_PAGE_SIZE) return false
  if (path === 'catalog') {
    if (resources === null) return true
    const range = resources.match(/^(\d+)-(\d+)\/(\d+)$/)
    const from = (page - 1) * VTEX_PAGE_SIZE
    return !!range && Number(range[1]) === from && Number(range[2]) === from + VTEX_PAGE_SIZE - 1
      && Number(range[2]) + 1 < Number(range[3])
  }

  if (!isRecord(payload)) return false
  const pagination = isRecord(payload.pagination) ? payload.pagination : undefined
  const current = isRecord(pagination?.current) ? num(pagination.current.index) : undefined
  const perPage = num(pagination?.perPage)
  if ((current !== undefined && current !== page) || (perPage !== undefined && perPage !== VTEX_PAGE_SIZE)) return false
  const count = num(pagination?.count)
  if (count !== undefined && count <= page) return false
  const next = isRecord(pagination?.next) ? num(pagination.next.index) : undefined
  if (next !== undefined) return next === page + 1
  const total = num(payload.recordsFiltered)
  return total === undefined || total > page * VTEX_PAGE_SIZE
}

async function fetchStore(store: VtexStore, query: string, page: number, firstPath?: VtexPath): Promise<StorePage> {
  const deadline = performance.now() + VTEX_SEARCH_TIMEOUT_MS
  const tryPath = async (path: VtexPath, requestedPage: number, timeoutMs = VTEX_SEARCH_TIMEOUT_MS): Promise<StorePage> => {
    if (requestedPage > VTEX_MAX_PAGES[path]) return { deals: [], more: false, path }
    const remaining = Math.min(timeoutMs, deadline - performance.now())
    if (remaining <= 0) throw new DOMException('Prazo da consulta VTEX esgotado', 'TimeoutError')
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), remaining)
    try {
      const { payload, resources } = await fetchVtexResponse(vtexEndpoint(store, path, query, requestedPage), ctl.signal)
      return {
        deals: dealsFromVtexPayload(payload, store, query),
        more: hasNextVtexPage(path, requestedPage, payload, resources),
        path,
      }
    } finally {
      clearTimeout(timer)
    }
  }
  if (store.mode !== 'is-then-catalog') return tryPath(store.mode, page)
  if (firstPath) return tryPath(firstPath, page)
  // A escolha do motor deixa um intervalo para a consulta ao catálogo dentro do mesmo prazo.
  const first = await tryPath('is', 1, VTEX_IS_DISCOVERY_TIMEOUT_MS).catch(() => null)
  if (first?.deals.length) return page === 1 ? first : tryPath('is', page)
  return tryPath('catalog', page)
}

type VtexSearchSnapshot = { at: number; deals: Deal[]; more: boolean; catalogFallbacks: string[] }
type CachedVtexSearchSnapshot = VtexSearchSnapshot & { unresolvedRoutes: string[] }
const mem = new Map<string, { snapshot: CachedVtexSearchSnapshot; maxAge: number }>()

export function __resetVtexCache() {
  mem.clear()
}

export async function searchVtexStores(query: string, env: Env = {}, ctx: Ctx = {}, page = 1): Promise<VtexSearchSnapshot> {
  const term = norm(query).trim()
  const now = Date.now()
  if (!term || !Number.isInteger(page) || page < 1 || page > VTEX_MAX_PAGES.catalog) {
    return { at: now, deals: [], more: false, catalogFallbacks: [] }
  }

  const pageKey = (requestedPage: number, route = '') => `deals:search:vtex:v4:${requestedPage}:${route}:${term}`
  const cached = async (key: string): Promise<CachedVtexSearchSnapshot | null> => {
    const hit = mem.get(key)
    if (hit && now - hit.snapshot.at < hit.maxAge) return hit.snapshot
    try {
      const raw = await env.KV?.get(key)
      if (raw) {
        const snap = JSON.parse(raw) as CachedVtexSearchSnapshot
        if (Array.isArray(snap?.deals) && typeof snap.more === 'boolean' && Array.isArray(snap.catalogFallbacks)
          && Array.isArray(snap.unresolvedRoutes) && typeof snap.at === 'number' && snap.at <= now && now - snap.at < VTEX_CACHE_MS) {
          mem.set(key, { snapshot: snap, maxAge: VTEX_CACHE_MS })
          return snap
        }
      }
    } catch {
      /* KV ilegível: busca ao vivo */
    }
    return null
  }

  const stores = routeVtexStores(query)
  // O IS e o catálogo ordenam os resultados de maneira diferente. A continuação preserva a fonte da página 1.
  const needsFirstPage = page > 1 && stores.some((store) => store.mode === 'is-then-catalog')
  const first = needsFirstPage ? await cached(pageKey(1)) : null
  // Uma rota ausente na primeira página não pode compartilhar o cache de uma rota já conhecida.
  const routesKnown = !needsFirstPage || (first && first.unresolvedRoutes.length === 0)
  const kvKey = routesKnown ? pageKey(page, first?.catalogFallbacks.join(',')) : null
  const hit = kvKey && await cached(kvKey)
  if (hit) return hit
  const results = await Promise.allSettled(stores.map((store) => {
    const firstPath = first && !first.unresolvedRoutes.includes(store.slug)
      ? first.catalogFallbacks.includes(store.slug) ? 'catalog' : 'is'
      : undefined
    return fetchStore(store, query, page, firstPath)
  }))
  const deals: Deal[] = []
  const seen = new Set<string>()
  const catalogFallbacks: string[] = []
  const unresolvedRoutes: string[] = []
  let more = false
  let complete = true
  for (const [i, result] of results.entries()) {
    const store = stores[i]
    if (result.status !== 'fulfilled') {
      complete = false
      if (store.mode === 'is-then-catalog') unresolvedRoutes.push(store.slug)
      continue
    }
    more ||= result.value.more
    if (store.mode === 'is-then-catalog' && result.value.path === 'catalog') catalogFallbacks.push(store.slug)
    for (const deal of result.value.deals) {
      if (seen.has(deal.id)) continue
      seen.add(deal.id)
      deals.push(deal)
    }
  }
  const packed = { at: now, deals, more, catalogFallbacks, unresolvedRoutes }
  if (!kvKey) return packed
  if (!complete) {
    if (deals.length || more) mem.set(kvKey, { snapshot: packed, maxAge: VTEX_PARTIAL_CACHE_MS })
    return packed
  }
  mem.set(kvKey, { snapshot: packed, maxAge: VTEX_CACHE_MS })
  const write = env.KV?.put(kvKey, JSON.stringify(packed), { expirationTtl: VTEX_KV_TTL_S }).catch(() => undefined)
  if (write) ctx.waitUntil ? ctx.waitUntil(write) : void write
  return packed
}
