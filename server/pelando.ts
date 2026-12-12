import { anchorPct } from '../shared/anchor'
import { hostOf, resolveBrand } from '../shared/brands'
import { cleanCouponCode, cleanCouponFields, couponFromText } from '../shared/coupon'
import { couponAmountFromText, originalFromTitle, titlePriceComparison, withCouponPricing, type CouponPricingEvidence } from '../shared/couponPricing'
import type { Deal } from '../shared/types'
import { cleanSourceUrl, cleanTitle } from './clean'

export const PELANDO_BASE = 'https://api-web.pelando.com.br'

/**
 * Verificado ao vivo: o UA padrão do curl recebe 403 do Cloudflare da Pelando;
 * um UA "Mozilla/5.0 (compatible; …)" recebe 200. Nunca enviar `Origin` (→ 500).
 */
export const UPSTREAM_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'Accept-Language': 'pt-BR,pt;q=0.9',
  'User-Agent': 'Mozilla/5.0 (compatible; MaoDeOfertas/1.0)',
}

type Raw = Record<string, unknown>
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

/** Melhor imagem: maior largura do imageSrcset (0x300+), senão imageUrl (0x100). */
export function pickImage(r: Raw): string | null {
  const set = Array.isArray(r.imageSrcset) ? (r.imageSrcset as Raw[]) : []
  const best = set
    .map((e) => ({ url: str(e?.url), w: num(e?.width) ?? 0 }))
    .filter((e): e is { url: string; w: number } => !!e.url && /^https:\/\//.test(e.url))
    .sort((a, b) => b.w - a.w)[0]
  if (best) return best.url
  const u = str(r.imageUrl)
  return u && /^https:\/\//.test(u) ? u : null
}

const TITLE_DISC = /(?<!até\s)(?<!ate\s)(?<![\d.,])(\d{1,2})\s?%\s*(?:de\s+)?(?:off|desconto)\b(?!.*\bcdi\b)/i

const INACTIVE_COUPON = /\b(?:cupom|c[oó]digo)\s+(?:antigo|anterior)\b|\b(?:expirou|venceu|vencido|expirado|inativo|encerrado|desativado|n[aã]o\s+(?:use|aplique|funciona|(?:est[aá]|[eé])\s+(?:mais\s+)?(?:ativo|v[aá]lido))|deixou\s+de\s+funcionar)\b/i
const UNCONFIRMED_COUPON = /\btalvez\b|\b(?:se|caso)\b[^.!?;]*(?:\bfuncionar\b|\bvolt[ae]r?\b|\bestiver\s+(?:v[aá]lido|ativo|dispon[ií]vel)\b)/i
const COUPON_REFERENCE = /^(?:(?:o|este|esse)\s+)?(?:cupom|c[oó]digo)\b|^(?:j[aá]\s+)?(?:venceu|expirou|n[aã]o\s+funciona)\b/i

function activeCouponDescription(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const sentences = cleanTitle(raw.replace(/<br\s*\/?\s*>|<\/p>|[\r\n]+/gi, '. ')).split(/(?<=[.!?;])\s+/)
  return sentences.filter((sentence, i) => {
    if (!/\b(?:cupom|c[oó]digo|code)\b/i.test(sentence)) return true
    if (INACTIVE_COUPON.test(sentence) || UNCONFIRMED_COUPON.test(sentence)) return false
    const next = sentences[i + 1]
    if (!next || !COUPON_REFERENCE.test(next) || !INACTIVE_COUPON.test(next)) return true
    const nextCode = couponFromText(next)
    return !!nextCode && nextCode !== couponFromText(sentence)
  }).join(' ')
}

export function pelandoPricing(r: Raw, title = cleanTitle(r.title)): CouponPricingEvidence {
  const description = activeCouponDescription(r.description)
  const couponCode = cleanCouponCode(r.couponCode) ?? couponFromText(title) ?? couponFromText(description)
  const structured = cleanCouponFields(couponCode, r.discountFixed)
  const amount = structured.couponDiscountAmount ?? couponAmountFromText(couponCode, title, description)
  const rawPrice = num(r.price)
  const price = rawPrice && rawPrice > 0 ? rawPrice : undefined
  const originalPrice = num(r.originalPrice)
  const sourceAnchor = originalPrice && originalPrice > 0 && (price === undefined || anchorPct({ price, originalPrice }) !== null)
    ? originalPrice : undefined
  const original = sourceAnchor ?? (price ? originalFromTitle(title, price, !!couponCode || amount !== undefined, amount) : undefined)
  const titlePrices = titlePriceComparison(title)
  return {
    ...structured,
    ...(amount !== undefined ? { couponDiscountAmount: amount } : {}),
    ...(price !== undefined ? { price } : {}),
    ...(original !== undefined ? { originalPrice: original, originalPriceSource: sourceAnchor !== undefined ? 'structured' : 'title' } : {}),
    ...(titlePrices ? { titlePrices } : {}),
  }
}

/** Desconto % só quando a API informa ou o título é explícito (“40% OFF”). Nunca inventamos preço original. */
export function titleDiscount(title: string): number | null {
  const m = TITLE_DISC.exec(title)
  if (!m) return null
  const n = parseInt(m[1], 10)
  return n >= 3 && n <= 95 ? n : null
}

export function titleFreeShipping(title: string): boolean {
  return /frete\s+gr[aá]tis/i.test(title)
}

/** Mapeia um item bruto do feed Pelando para Deal — ou null se reprovar no filtro defensivo. */
export function mapPelando(r: Raw, now = Date.now()): Deal | null {
  // --- filtro defensivo ---
  if (r.kind != null && r.kind !== 'promotion') return null
  if (r.status != null && r.status !== 'active') return null
  if (r.expired === true) return null
  // Itens que a própria Pelando esconde do feed (moderação, duplicados): nunca viram carta.
  if (r.hideInFeed === true) return null
  const exp = str(r.expiresAt)
  if (exp && Date.parse(exp) < now) return null
  const price = num(r.price)
  if (!price || price <= 0) return null
  const sourceUrl = cleanSourceUrl(r.sourceUrl)
  if (!sourceUrl) return null
  const imageUrl = pickImage(r)
  if (!imageUrl) return null
  const id = str(r.id)
  const title = cleanTitle(r.title)
  if (!id || !title) return null

  const storeRaw = (r.store ?? {}) as Raw
  const host = hostOf(sourceUrl)
  const brand = resolveBrand({ host, name: str(storeRaw.name) ?? undefined, slug: str(storeRaw.slug) ?? undefined })

  const apiDisc = num(r.discountPercentage)
  const discountPercentage = apiDisc && apiDisc > 0 && apiDisc < 100 ? Math.round(apiDisc) : titleDiscount(title)

  const deal: Deal = {
    id,
    slug: str(r.slug) ?? undefined,
    title,
    price,
    originalPrice: null,
    discountPercentage,
    currency: 'BRL',
    imageUrl,
    sourceUrl,
    store: {
      name: brand?.name ?? str(storeRaw.name) ?? host ?? 'Loja',
      slug: str(storeRaw.slug) ?? host ?? 'loja',
      domain: host,
      brand: brand?.key,
    },
    temperature: num(r.temperature),
    commentCount: num(r.commentCount),
    freeShipping: r.freeShipping === true || titleFreeShipping(title),
    kind: 'promotion',
    status: 'active',
    postedAt: str(r.firstApprovedAt) ?? str(r.createdAt),
    source: 'pelando',
  }
  return withCouponPricing(deal, pelandoPricing(r, title))
}

/** Só põe a chave quando existe código (cartas sem cupom ficam idênticas às de antes). */
export const withCoupon = (code: string | undefined): { couponCode?: string } => (code ? { couponCode: code } : {})

export type FeedPage = { deals: Deal[]; next: string | null; total?: number; rawCount: number }

/** Extrai `data.deals` (ou variações) do JSON do feed e mapeia/filtra. */
export function parsePelandoPayload(json: unknown, kind: 'hottest' | 'search', page = 1): FeedPage {
  const root = (json ?? {}) as Raw
  const data = (root.data ?? root) as Raw
  const list = (Array.isArray(data.deals) ? data.deals : Array.isArray(data.items) ? data.items : Array.isArray(data.results) ? data.results : []) as Raw[]
  const pageInfo = (data.pageInfo ?? {}) as Raw
  const deals = list.map((r) => mapPelando(r)).filter((d): d is Deal => !!d)
  let next: string | null = null
  let total: number | undefined
  if (kind === 'hottest') {
    if (pageInfo.hasNextPage === true && str(pageInfo.endCursor)) next = `a:${pageInfo.endCursor}`
  } else {
    total = num(pageInfo.total) ?? undefined
    const size = list.length
    if (total && page * 50 < total && size > 0) next = `p:${page + 1}`
  }
  return { deals, next, total, rawCount: list.length }
}

export function hottestUrl(cursor?: string | null): string {
  const p = new URLSearchParams({ limit: '50', hideExpired: 'true' })
  if (cursor?.startsWith('a:')) p.set('after', cursor.slice(2))
  return `${PELANDO_BASE}/feed/v2/hottest?${p}`
}

export function searchUrl(term: string, cursor?: string | null): string {
  const p = new URLSearchParams({ term, kind: 'promotion', size: '50', hideExpired: 'true' })
  if (cursor?.startsWith('p:')) p.set('page', cursor.slice(2))
  return `${PELANDO_BASE}/feed/search?${p}`
}

export const pageOf = (cursor?: string | null) => (cursor?.startsWith('p:') ? parseInt(cursor.slice(2), 10) || 1 : 1)
