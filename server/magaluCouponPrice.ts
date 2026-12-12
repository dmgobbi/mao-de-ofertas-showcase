import { anchorPct } from '../shared/anchor'
import { hostMatches } from '../shared/brands'
import { cleanCouponCode, cleanCouponFields } from '../shared/coupon'
import { MAGALU_HOSTS, magaluProductSku } from '../shared/magalu'
import { isTrackingParam } from '../shared/offerUrl'
import type { Deal } from '../shared/types'

const SKU_PARAM = /^(sku|sku_id|skuid|idsku)$/i
const AFFILIATE_PARAM = /^(partner_id|promoter_id)$/i

type MagaluCouponOffer = {
  sourceUrl: string
  sku: string
  sellerId?: string
  couponCode: string
}

type MagaluCouponPrice = {
  sku: string
  sellerId: string
  defaultSellerVerified?: true
  couponCode: string
  currency: 'BRL'
  originalPrice?: number
  shelfPrice?: number
  couponDiscountAmount?: number
}

export type MagaluCouponPriceLookup = (offer: Readonly<MagaluCouponOffer>) => Promise<MagaluCouponPrice | null>

function offerFor(deal: Deal): MagaluCouponOffer | undefined {
  const couponCode = cleanCouponCode(deal.couponCode)
  if (!couponCode) return
  let url: URL
  try {
    url = new URL(deal.sourceUrl)
  } catch {
    return
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return
  if (!MAGALU_HOSTS.some((host) => hostMatches(url.hostname, host))) return
  const path = hostMatches(url.hostname, 'magazinevoce.com.br') ? url.pathname.replace(/^\/[^/]+/, '') : url.pathname
  const sku = magaluProductSku(path)
  const sellers = url.searchParams.getAll('seller_id')
  if (!sku || sellers.length > 1 || (sellers.length === 1 && !sellers[0].trim())) return
  for (const [name, value] of url.searchParams) {
    if (name === 'seller_id' || isTrackingParam(name) || AFFILIATE_PARAM.test(name)) continue
    if (!SKU_PARAM.test(name) || value !== sku) return
  }
  return { sourceUrl: deal.sourceUrl, sku, sellerId: sellers[0], couponCode }
}

function cents(value: number | undefined): number | undefined {
  if (!value || !Number.isFinite(value)) return
  const rounded = Math.round(value * 100)
  return Number.isSafeInteger(rounded) && rounded > 0 ? rounded : undefined
}

/** Aplica preços da mesma oferta e da mesma condição de pagamento. A fonte autorizada é injetada pelo chamador. */
export async function enrichMagaluCouponPrice(deal: Deal, lookup?: MagaluCouponPriceLookup): Promise<Deal> {
  if (!lookup) return deal
  const offer = offerFor(deal)
  const final = cents(deal.price)
  if (!offer || final === undefined) return deal

  let quote: MagaluCouponPrice | null
  try {
    quote = await lookup(offer)
  } catch {
    return deal
  }
  if (!quote || quote.currency !== deal.currency || quote.sku !== offer.sku) return deal
  const coupon = cleanCouponFields(quote.couponCode, quote.couponDiscountAmount)
  if (coupon.couponCode?.toUpperCase() !== offer.couponCode.toUpperCase()) return deal
  if (typeof quote.sellerId !== 'string' || !quote.sellerId.trim()) return deal
  if (offer.sellerId ? quote.sellerId !== offer.sellerId : quote.defaultSellerVerified !== true) return deal

  const shelf = cents(quote.shelfPrice)
  const recordedAmount = cents(deal.couponDiscountAmount)
  const quotedAmount = cents(coupon.couponDiscountAmount)
  if (recordedAmount !== undefined && quotedAmount !== undefined && recordedAmount !== quotedAmount) return deal
  const amount = recordedAmount ?? quotedAmount
  if (quote.shelfPrice !== undefined && (shelf === undefined || shelf < final || (amount !== undefined && shelf - amount !== final))) return deal

  const list = cents(quote.originalPrice)
  const minimumList = shelf ?? final + (amount ?? 0)
  const originalPrice = list !== undefined && list >= minimumList ? list / 100 : undefined
  const discountPercentage = anchorPct({ price: deal.price, originalPrice })
  const couponDiscountAmount = amount === undefined ? deal.couponDiscountAmount : amount / 100
  if (discountPercentage === null && couponDiscountAmount === deal.couponDiscountAmount) return deal
  return {
    ...deal,
    ...(discountPercentage === null ? {} : { originalPrice, originalPriceSource: 'structured' as const, discountPercentage }),
    ...(couponDiscountAmount === undefined ? {} : { couponDiscountAmount }),
  }
}
