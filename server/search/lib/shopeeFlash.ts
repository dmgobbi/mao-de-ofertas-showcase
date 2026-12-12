import { isRelevantStoreProduct } from '../../../shared/relevance'
import { norm } from '../../../shared/text'
import type { Deal } from '../../../shared/types'
import type { Ctx, Env } from '../../env'

/**
 * Flash Sale pública da Shopee BR.
 *
 * GET /api/v4/flash_sale/get_all_sessions
 * GET /api/v4/flash_sale/flash_sale_get_items?promotionid=…&limit=50&offset=0
 *
 * Sonda de 29/11/2026: 200 com preço e preço anterior, sem login e sem captcha.
 * O UA padrão do curl e o "Mozilla/5.0 (compatible; MaoDeOfertas/1.0)" da Pelando
 * recebem 403 do ALB; um UA de navegador comum recebe 200. Sem cookie, sem token
 * antivírus (af-ac-enc-dat / x-sap-sec) e sem proxy residencial.
 *
 * Isso não substitui a Affiliates Open API: é só o recorte da vitrine relâmpago.
 * Sem SHOPEE_AFFILIATE_APP_ID/SECRET a busca no catálogo inteiro continua desligada.
 */
export const SHOPEE_FLASH_SESSIONS_URL = 'https://shopee.com.br/api/v4/flash_sale/get_all_sessions'
export const SHOPEE_FLASH_ITEMS_PATH = 'https://shopee.com.br/api/v4/flash_sale/flash_sale_get_items'
export const SHOPEE_FLASH_TIMEOUT_MS = 2_000
export const SHOPEE_FLASH_CACHE_MS = 5 * 60_000
export const SHOPEE_FLASH_PAGE_SIZE = 50
export const SHOPEE_FLASH_MAX_PAGES = 2
export const SHOPEE_PRICE_UNIT = 100_000
export const SHOPEE_FLASH_MIN_PRICE = 15

/** UA de navegador: a API pública recusa o UA "compatible" da Pelando (403). */
export const SHOPEE_FLASH_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'Accept-Language': 'pt-BR,pt;q=0.9',
  'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
}

const KV_KEY = 'deals:pool:shopee-flash'
const KV_TTL_S = 600

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')

/** Preços da flash sale vêm em inteiros × 100000 (6699000 → R$ 66,90). */
export function shopeeMoney(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
  if (!Number.isFinite(n) || n <= 0) return undefined
  return Math.round((n / SHOPEE_PRICE_UNIT) * 100) / 100
}

export function shopeeFlashImageUrl(image: string): string | undefined {
  const id = image.trim()
  if (!/^[a-z0-9-]+$/i.test(id)) return undefined
  return `https://cf.shopee.com.br/file/${id}`
}

export function shopeeFlashProductUrl(shopid: string, itemid: string): string {
  return `https://shopee.com.br/product/${shopid}/${itemid}`
}

export function shopeeFlashItemsUrl(promotionid: string | number, offset = 0, limit = SHOPEE_FLASH_PAGE_SIZE): string {
  const params = new URLSearchParams({
    promotionid: String(promotionid),
    sort_soldout: 'true',
    itemids: '',
    limit: String(limit),
    offset: String(offset),
  })
  return `${SHOPEE_FLASH_ITEMS_PATH}?${params}`
}

type Session = { promotionid: string; is_ongoing: boolean; start_time?: number; end_time?: number }

export function parseShopeeFlashSessions(payload: unknown, now = Date.now()): Session[] {
  if (!isRecord(payload) || payload.error) return []
  const data = isRecord(payload.data) ? payload.data : payload
  const sessions = Array.isArray(data.sessions) ? data.sessions.filter(isRecord) : []
  const out: Session[] = []
  for (const s of sessions) {
    const promotionid = str(s.promotionid)
    if (!promotionid) continue
    const start = typeof s.start_time === 'number' ? s.start_time * 1000 : 0
    const end = typeof s.end_time === 'number' ? s.end_time * 1000 : 0
    const ongoing = s.is_ongoing === true || (start > 0 && end > 0 && now >= start && now < end)
    out.push({ promotionid, is_ongoing: ongoing, start_time: start, end_time: end })
  }
  return out
}

export function pickOngoingSession(sessions: Session[]): Session | undefined {
  return sessions.find((s) => s.is_ongoing) ?? sessions[0]
}

/** 5–85% de desconto e âncora no máximo 3× o preço (mesma regra do pool verificado). */
export function flashAnchorOk(price: number, was: number): boolean {
  if (!(price >= SHOPEE_FLASH_MIN_PRICE) || was <= price) return false
  if (was > price * 3) return false
  const pct = (1 - price / was) * 100
  return pct >= 5 && pct <= 85
}

export function shopeeFlashItemToDeal(item: Record<string, unknown>): Deal | null {
  if (item.is_shopee_food === true) return null
  if (item.hidden_price_display === true) return null
  const stock = typeof item.stock === 'number' ? item.stock : typeof item.flash_sale_stock === 'number' ? item.flash_sale_stock : 1
  if (stock <= 0) return null
  const name = str(item.name) || str(item.promo_name)
  const itemid = str(item.itemid)
  const shopid = str(item.shopid)
  const image = shopeeFlashImageUrl(str(item.image))
  if (!name || !itemid || !shopid || !image) return null
  const price = shopeeMoney(item.price)
  const was = shopeeMoney(item.price_before_discount)
  if (!price || !was || !flashAnchorOk(price, was)) return null
  const discountPercentage = Math.round((1 - price / was) * 100)
  return {
    id: `shopee:flash:${shopid}:${itemid}`,
    title: name,
    price,
    originalPrice: was,
    originalPriceSource: 'structured',
    discountPercentage,
    currency: 'BRL',
    imageUrl: image,
    sourceUrl: shopeeFlashProductUrl(shopid, itemid),
    store: { name: 'Shopee', slug: 'shopee', domain: 'shopee.com.br', brand: 'shopee' },
    source: 'shopee',
    origin: 'store',
  }
}

export function dealsFromShopeeFlashPayload(payload: unknown): Deal[] {
  if (!isRecord(payload) || payload.error) return []
  const data = isRecord(payload.data) ? payload.data : payload
  const items = Array.isArray(data.items) ? data.items.filter(isRecord) : []
  const deals: Deal[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const deal = shopeeFlashItemToDeal(item)
    if (!deal || seen.has(deal.id)) continue
    seen.add(deal.id)
    deals.push(deal)
  }
  return deals
}

async function fetchJson(url: string, timeoutMs = SHOPEE_FLASH_TIMEOUT_MS): Promise<unknown> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers: SHOPEE_FLASH_HEADERS, signal: ctl.signal })
    if (res.status !== 200) throw new Error(`shopee flash ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(t)
  }
}

export type FlashSnapshot = { at: number; deals: Deal[] }

const mem = new Map<string, FlashSnapshot>()

export function __resetShopeeFlashCache() {
  mem.clear()
}

/** Só a memória já aquecida. Não dispara rede — seguro no caminho da busca. */
export function peekShopeeFlashCache(): FlashSnapshot | undefined {
  const hit = mem.get(KV_KEY)
  if (!hit) return undefined
  if (Date.now() - hit.at >= SHOPEE_FLASH_CACHE_MS) return undefined
  return hit
}

/** Recorte da vitrine relâmpago já em cache. Sem fetch. */
export function searchShopeeFlashCached(query: string): Deal[] {
  const text = norm(query).trim()
  if (!text) return []
  const snap = peekShopeeFlashCache()
  if (!snap) return []
  return snap.deals.filter((d) => isRelevantStoreProduct(query, d.title))
}


async function loadFlashSale(env: Env = {}, ctx: Ctx = {}, timeoutMs = SHOPEE_FLASH_TIMEOUT_MS): Promise<FlashSnapshot> {
  const now = Date.now()
  const hit = mem.get(KV_KEY)
  if (hit && now - hit.at < SHOPEE_FLASH_CACHE_MS) return hit
  if (env.KV) {
    try {
      const raw = await env.KV.get(KV_KEY)
      if (raw) {
        const snap = JSON.parse(raw) as FlashSnapshot
        if (Array.isArray(snap?.deals) && typeof snap.at === 'number' && now - snap.at < SHOPEE_FLASH_CACHE_MS) {
          mem.set(KV_KEY, snap)
          return snap
        }
      }
    } catch {
      /* KV ilegível: busca ao vivo */
    }
  }

  const sessions = parseShopeeFlashSessions(await fetchJson(SHOPEE_FLASH_SESSIONS_URL, timeoutMs), now)
  const current = pickOngoingSession(sessions)
  if (!current) return { at: now, deals: [] }

  const pages: Deal[][] = []
  for (let page = 0; page < SHOPEE_FLASH_MAX_PAGES; page++) {
    const offset = page * SHOPEE_FLASH_PAGE_SIZE
    try {
      pages.push(dealsFromShopeeFlashPayload(await fetchJson(shopeeFlashItemsUrl(current.promotionid, offset), timeoutMs)))
    } catch {
      break
    }
    if ((pages.at(-1)?.length ?? 0) < SHOPEE_FLASH_PAGE_SIZE) break
  }
  const deals: Deal[] = []
  const seen = new Set<string>()
  for (const group of pages) {
    for (const d of group) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      deals.push(d)
    }
  }
  const packed = { at: now, deals }
  mem.set(KV_KEY, packed)
  const write = env.KV?.put(KV_KEY, JSON.stringify(packed), { expirationTtl: KV_TTL_S }).catch(() => undefined)
  if (write) ctx.waitUntil ? ctx.waitUntil(write) : void write
  return packed
}

/** Vitrine relâmpago inteira (Home / pool verificado). Falha vira lista vazia. */
export async function listShopeeFlash(env: Env = {}, ctx: Ctx = {}, timeoutMs = SHOPEE_FLASH_TIMEOUT_MS): Promise<FlashSnapshot> {
  try {
    return await loadFlashSale(env, ctx, timeoutMs)
  } catch {
    return { at: Date.now(), deals: [] }
  }
}

/** Recorte da vitrine relâmpago que casa com a busca. Sem credencial de afiliado. */
export async function searchShopeeFlash(query: string, env: Env = {}, ctx: Ctx = {}): Promise<FlashSnapshot & { failed?: true }> {
  const text = norm(query).trim()
  const now = Date.now()
  if (!text) return { at: now, deals: [] }
  try {
    const snap = await loadFlashSale(env, ctx)
    return { at: snap.at, deals: snap.deals.filter((d) => isRelevantStoreProduct(query, d.title)) }
  } catch {
    return { at: now, deals: [], failed: true }
  }
}
