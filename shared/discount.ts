import type { Deal } from './types'
import { anchorPct } from './anchor'

type Discounted = Pick<Deal, 'discountPercentage' | 'originalPrice' | 'price' | 'couponCode' | 'couponDiscountAmount'>

/** Percentual de desconto da oferta, ou 0 quando não há preço original maior que o atual. */
export function discountOf(d: Discounted): number {
  const reported = d.discountPercentage ?? 0
  return d.couponCode || (d.couponDiscountAmount ?? 0) > 0
    ? anchorPct(d) ?? 0
    : reported > 0 && reported < 100 ? reported : anchorPct(d) ?? 0
}

export const hasDiscount = (d: Discounted) => discountOf(d) > 0 || (d.couponDiscountAmount ?? 0) > 0

/**
 * Desconto comprovado: âncora sã (preço “de” da loja/título) ou valor fixo de cupom.
 * Não inventa preço de lista. Cartas só com código de cupom, sem “de”, não passam.
 */
export function hasVerifiableDiscount(d: Discounted): boolean {
  if (anchorPct(d) !== null) return true
  return (d.couponDiscountAmount ?? 0) > 0
}

/**
 * Mantém cartas com desconto comprovado; esconde as demais quando já há o bastante.
 * Se faltar, rebaixa as sem desconto para o fim. Nunca devolve a lista vazia se havia cartas.
 */
export function preferVerifiableDiscounts<T extends Discounted>(deals: readonly T[], minKeep = 8): T[] {
  const yes = deals.filter(hasVerifiableDiscount)
  const no = deals.filter((d) => !hasVerifiableDiscount(d))
  if (!yes.length) return [...deals]
  if (yes.length >= minKeep || !no.length) return yes
  return [...yes, ...no]
}

/** Abaixo deste número de ofertas com o filtro, frete grátis / desconto viram preferência (não exclusão). */
export const SOFT_FILTER_MIN = 5
