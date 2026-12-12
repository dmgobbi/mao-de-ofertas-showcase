import { hostOf, resolveBrand } from '../shared/brands'
import { norm } from '../shared/text'
import type { Deal } from '../shared/types'
import { cleanSourceUrl, cleanTitle } from './clean'
import { cleanCouponCode, couponFromText } from '../shared/coupon'
import { titleFreeShipping, withCoupon } from './pelando'

/**
 * Gatry — feed de backup. Só a URL SEM query string é permitida pelo robots.txt
 * (`Disallow: /*?`), então buscamos o endpoint puro (10 itens) e filtramos localmente.
 */
export const GATRY_URL = 'https://gatry.com/v1/promotions'
const IMG = 'https://d3h0muvr7057ky.cloudfront.net/'

type Raw = Record<string, unknown>
const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function mapGatry(r: Raw, now = Date.now()): Deal | null {
  if (r.kind != null && r.kind !== 'promotion') return null
  if (r.status != null && r.status !== 'active') return null
  const until = s(r.valid_until)
  if (until && Date.parse(until) < now) return null
  const cents = n(r.price_cents)
  if (!cents || cents <= 0) return null
  const sourceUrl = cleanSourceUrl(r.url)
  if (!sourceUrl) return null
  const keys = Array.isArray(r.image_keys) ? (r.image_keys as unknown[]) : []
  const key = s(keys[0])
  if (!key) return null
  const id = s(r.id)
  const title = cleanTitle(r.title)
  if (!id || !title) return null
  const host = hostOf(sourceUrl)
  const brand = resolveBrand({ host, name: s(r.store_name) ?? undefined })
  const old = n(r.old_price_cents)
  const price = cents / 100
  return {
    id: `g:${id}`,
    slug: undefined,
    title,
    price,
    originalPrice: old && old > cents ? old / 100 : null,
    discountPercentage: old && old > cents ? Math.round((1 - cents / old) * 100) : null,
    currency: 'BRL',
    imageUrl: IMG + key,
    sourceUrl,
    store: {
      name: brand?.name ?? s(r.store_name) ?? host ?? 'Loja',
      slug: s(r.store_domain) ?? host ?? 'loja',
      domain: host ?? s(r.store_domain) ?? undefined,
      brand: brand?.key,
    },
    temperature: null,
    commentCount: n(r.comment_count),
    freeShipping: r.free_shipping === true || titleFreeShipping(title),
    kind: 'promotion',
    status: 'active',
    postedAt: s(r.approved_at) ?? s(r.created_at),
    source: 'gatry',
    ...withCoupon(cleanCouponCode(r.code) ?? couponFromText(title) ?? couponFromText(r.description)),
  }
}

export function parseGatryPayload(json: unknown): Deal[] {
  const list = ((json as Raw | null)?.promotions ?? []) as Raw[]
  return Array.isArray(list) ? list.map((r) => mapGatry(r)).filter((d): d is Deal => !!d) : []
}

/** Filtro local por termo (já que o Gatry não aceita query). Vazio = tudo. */
export function filterByTerms(deals: Deal[], terms: string[]): Deal[] {
  const t = terms.map(norm).filter(Boolean)
  if (!t.length) return deals
  return deals.filter((d) => {
    const hay = norm(d.title)
    return t.some((x) => x.split(' ').every((w) => hay.includes(w)))
  })
}
