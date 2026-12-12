import { resolveBrand } from '../../../shared/brands'
import { isRelevantStoreProduct } from '../../../shared/relevance'
import { norm } from '../../../shared/text'
import type { Deal } from '../../../shared/types'
import type { Ctx, Env } from '../../env'
import { routeStores, type RoutableStore } from './storeRouting'
import { dropPriceOutliers, VTEX_HEADERS } from './vtex'

/**
 * Vitrine ao vivo de marcas brasileiras DTC em Shopify (como o Hold'em faz lá fora):
 * `GET /search/suggest.json?q=…&resources[type]=product` — JSON público, preço e compare_at em BRL, imagem no cdn.shopify.com.
 * Só entra quando a busca é da categoria da marca ou cita a marca: nunca gasta subrequest com "iPhone" numa loja de sérum.
 */
export const SHOPIFY_TIMEOUT_MS = 2_000
export const SHOPIFY_CACHE_MS = 5 * 60_000
const SHOPIFY_KV_TTL_S = 600
/** Teto de lojas Shopify por busca. */
export const SHOPIFY_MAX_STORES = 6

export type ShopifyStore = RoutableStore & {
  slug: string
  name: string
  host: string
  brand: string
}

/**
 * Verificadas ao vivo (nov/2026): 200 JSON em < 0,5 s, moeda BRL (/meta.json), página /products/<handle> 200 e imagem 200.
 * Incluídas em 29/11/2026 após /products.json 200, BRL e compare_at_price > price: Lola Cosmetics, Desinchá, Dailus, Yuool, Zissou, Linus, Caderno Inteligente, Coffee++, Care Natural Beauty.
 * Fora: Kopenhagen e Puravida (403), Dux, Growth, Creamy, Ocean Drop, Baw, Principia, Gocase, Wepink, Essential (sem products.json útil / outra plataforma).
 */
export const SHOPIFY_BR_STORES: ShopifyStore[] = [
  { slug: 'sallve', name: 'Sallve', host: 'www.sallve.com.br', brand: 'sallve', categories: ['skincare'], aliases: ['sallve'] },
  { slug: 'simpleorganic', name: 'Simple Organic', host: 'www.simpleorganic.com.br', brand: 'simpleorganic', categories: ['skincare'], aliases: ['simple organic', 'simpleorganic'] },
  { slug: 'insider', name: 'Insider', host: 'www.insiderstore.com.br', brand: 'insider', categories: ['fashion', 'underwear'], aliases: ['insider', 'insider store'] },
  { slug: 'minimalclub', name: 'Minimal Club', host: 'www.minimalclub.com.br', brand: 'minimalclub', categories: ['fashion'], aliases: ['minimal club', 'minimalclub'] },
  { slug: 'pantys', name: 'Pantys', host: 'www.pantys.com.br', brand: 'pantys', categories: ['underwear'], aliases: ['pantys'] },
  { slug: 'cariuma', name: 'Cariuma', host: 'www.cariuma.com.br', brand: 'cariuma', categories: ['shoes'], aliases: ['cariuma'] },
  { slug: 'zerezes', name: 'Zerezes', host: 'www.zerezes.com.br', brand: 'zerezes', categories: ['eyewear'], aliases: ['zerezes'] },
  { slug: 'stanley', name: 'Stanley', host: 'www.stanley1913.com.br', brand: 'stanley', categories: ['drinkware'], aliases: ['stanley'] },
  { slug: 'boldsnacks', name: 'BOLD', host: 'www.boldsnacks.com.br', brand: 'boldsnacks', categories: ['snacks'], aliases: ['bold', 'bold snacks'] },
  { slug: 'lolacosmetics', name: 'Lola Cosmetics', host: 'www.lolacosmetics.com.br', brand: 'lolacosmetics', categories: ['skincare'], aliases: ['lola cosmetics'] },
  { slug: 'desincha', name: 'Desinchá', host: 'www.desincha.com.br', brand: 'desincha', categories: ['snacks'], aliases: ['desincha'] },
  { slug: 'dailus', name: 'Dailus', host: 'www.dailus.com.br', brand: 'dailus', categories: ['skincare'], aliases: ['dailus'] },
  { slug: 'yuool', name: 'Yuool', host: 'www.yuool.com.br', brand: 'yuool', categories: ['shoes'], aliases: ['yuool'] },
  { slug: 'zissou', name: 'Zissou', host: 'zissou.com.br', brand: 'zissou', categories: ['home'], aliases: ['zissou'] },
  { slug: 'linus', name: 'Linus', host: 'www.uselinus.com.br', brand: 'linus', categories: ['fashion'], aliases: ['linus'] },
  { slug: 'cadernointeligente', name: 'Caderno Inteligente', host: 'www.cadernointeligente.com.br', brand: 'cadernointeligente', categories: ['home'], aliases: ['caderno inteligente'] },
  { slug: 'coffeemais', name: 'Coffee++', host: 'www.coffeemais.com', brand: 'coffeemais', categories: ['snacks'], aliases: ['coffee++', 'coffee mais', 'coffeemais'] },
  { slug: 'carenaturalbeauty', name: 'Care Natural Beauty', host: 'www.carenaturalbeauty.com.br', brand: 'carenaturalbeauty', categories: ['skincare'], aliases: ['care natural', 'care natural beauty'] },
]


const SHOPIFY_HOSTS = new Set(SHOPIFY_BR_STORES.map((s) => s.host.replace(/^www\./, '')))

export function isShopifySearchUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return SHOPIFY_HOSTS.has(u.hostname.replace(/^www\./, '')) && (u.pathname === '/search/suggest.json' || u.pathname === '/products.json')
  } catch {
    return false
  }
}

/** Sem conjunto geral: marca DTC só entra pela categoria ou pelo nome. */
export function routeShopifyStores(query: string): ShopifyStore[] {
  return routeStores(query, SHOPIFY_BR_STORES, SHOPIFY_MAX_STORES, false)
}

export function shopifyEndpoint(store: ShopifyStore, query: string): string {
  return `https://${store.host}/search/suggest.json?q=${encodeURIComponent(query)}&resources%5Btype%5D=product&resources%5Blimit%5D=10`
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

/** Preço do suggest.json vem em reais como string decimal ("31.96"). */
function money(v: unknown): number | undefined {
  const s = str(v).trim()
  if (!s) return undefined
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined
}

function https(v: unknown): string | undefined {
  const s = str(v)
  if (s.startsWith('https://')) return s
  if (s.startsWith('//')) return 'https:' + s
  if (s.startsWith('http://')) return 'https://' + s.slice(7)
}

export function parseShopifyProducts(payload: unknown): Record<string, unknown>[] {
  if (!isRecord(payload) || !isRecord(payload.resources) || !isRecord(payload.resources.results)) return []
  const products = payload.resources.results.products
  return Array.isArray(products) ? products.filter(isRecord) : []
}

const GIFT_CARD = /\b(?:gift ?card|cartao[- ]presente|vale[- ]presente)\b/

/** URL canônica: https://<loja>/products/<handle>, sem os parâmetros de rastreio da busca (_pos, _psq…). */
export function shopifyProductUrl(store: ShopifyStore, product: Record<string, unknown>): string | undefined {
  const handle = str(product.handle).trim()
  if (/^[a-z0-9][a-z0-9-]*$/i.test(handle)) return `https://${store.host}/products/${handle}`
  const url = str(product.url)
  const m = /^\/products\/([a-z0-9][a-z0-9-]*)/i.exec(url)
  if (m) return `https://${store.host}/products/${m[1]}`
}

/** Marca DTC no título ("Sérum Uniformizador Sallve"): a busca "sérum sallve" casa, como nos títulos de marketplace. */
function titleWithBrand(title: string, product: Record<string, unknown>, store: ShopifyStore): string {
  const vendor = str(product.vendor).trim()
  const brand = vendor && vendor.length <= 30 && !/^\d+$/.test(vendor) ? vendor : store.name
  const known = [brand, store.name, ...(store.aliases ?? [])].map(norm)
  const t = norm(title)
  return known.some((k) => k && t.includes(k)) ? title : `${title} ${brand}`
}

export function shopifyProductToDeal(product: Record<string, unknown>, store: ShopifyStore): Deal | null {
  const rawTitle = str(product.title).trim()
  const title = rawTitle ? titleWithBrand(rawTitle, product, store) : ''
  const id = str(product.id)
  if (!title || !id) return null
  if (product.available === false) return null
  if (GIFT_CARD.test(norm(`${title} ${str(product.type)}`))) return null
  const url = shopifyProductUrl(store, product)
  const featured = isRecord(product.featured_image) ? product.featured_image.url : undefined
  const imageUrl = https(product.image) ?? https(featured)
  if (!url || !imageUrl) return null
  const price = money(product.price) ?? money(product.price_min)
  if (!price) return null
  const compare = money(product.compare_at_price_max) ?? money(product.compare_at_price_min)
  const list = compare && compare > price && price >= compare * 0.1 ? compare : undefined
  const discountPercentage = list ? Math.round((1 - price / list) * 100) : null
  const resolved = resolveBrand({ host: store.host.replace(/^www\./, ''), name: store.name, slug: store.slug })
  return {
    id: `shopify:${store.slug}:${id}`,
    title,
    price,
    originalPrice: list ?? null,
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
    source: 'shopify',
    origin: 'store',
  }
}

/** Busca da comunidade sem o nome da marca: "camiseta insider" → "camiseta" na própria Insider. */
export function shopifyQueryFor(query: string, store: ShopifyStore): string {
  let q = ' ' + norm(query).replace(/[^a-z0-9]+/g, ' ').trim() + ' '
  for (const alias of store.aliases ?? []) q = q.replace(' ' + alias + ' ', ' ')
  const out = q.trim()
  return out || norm(query).trim()
}

export function dealsFromShopifyPayload(payload: unknown, store: ShopifyStore, query: string): Deal[] {
  const deals: Deal[] = []
  const seen = new Set<string>()
  for (const product of parseShopifyProducts(payload)) {
    const deal = shopifyProductToDeal(product, store)
    if (!deal || seen.has(deal.id)) continue
    // A marca da loja conta como marca do produto: "sérum sallve" casa com "Sérum Uniformizador" da Sallve.
    if (!isRelevantStoreProduct(query, deal.title, `${str(product.vendor)} ${store.name} ${(store.aliases ?? []).join(' ')}`)) continue
    seen.add(deal.id)
    deals.push(deal)
  }
  return dropPriceOutliers(deals)
}

export async function fetchShopifyJson(url: string, timeoutMs = SHOPIFY_TIMEOUT_MS): Promise<unknown> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers: VTEX_HEADERS, signal: ctl.signal })
    if (res.status !== 200) throw new Error(`shopify ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(t)
  }
}

type ShopifySnapshot = { at: number; deals: Deal[] }
const mem = new Map<string, ShopifySnapshot>()

export function __resetShopifyCache() {
  mem.clear()
}

export async function searchShopifyBrStores(query: string, env: Env = {}, ctx: Ctx = {}): Promise<ShopifySnapshot> {
  const key = norm(query).trim()
  const now = Date.now()
  if (!key) return { at: now, deals: [] }
  const stores = routeShopifyStores(query)
  if (!stores.length) return { at: now, deals: [] }
  const hit = mem.get(key)
  if (hit && now - hit.at < SHOPIFY_CACHE_MS) return hit

  const kvKey = 'deals:search:shopify:' + key
  if (env.KV) {
    try {
      const raw = await env.KV.get(kvKey)
      if (raw) {
        const snap = JSON.parse(raw) as ShopifySnapshot
        if (Array.isArray(snap?.deals) && typeof snap.at === 'number' && snap.at <= now && now - snap.at < SHOPIFY_CACHE_MS) {
          mem.set(key, snap)
          return snap
        }
      }
    } catch {
      /* KV ilegível: busca ao vivo */
    }
  }

  const results = await Promise.allSettled(
    stores.map(async (store) => dealsFromShopifyPayload(await fetchShopifyJson(shopifyEndpoint(store, shopifyQueryFor(query, store))), store, query)),
  )
  const deals: Deal[] = []
  const seen = new Set<string>()
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    for (const deal of result.value) {
      if (seen.has(deal.id)) continue
      seen.add(deal.id)
      deals.push(deal)
    }
  }
  const packed = { at: now, deals }
  mem.set(key, packed)
  const write = env.KV?.put(kvKey, JSON.stringify(packed), { expirationTtl: SHOPIFY_KV_TTL_S }).catch(() => undefined)
  if (write) ctx.waitUntil ? ctx.waitUntil(write) : void write
  return packed
}
