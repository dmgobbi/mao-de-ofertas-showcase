import { anchorPct } from './anchor'
import { hostMatches } from './brands'
import { cleanCouponFields, couponFromText } from './coupon'
import { MAGALU_HOSTS, magaluProductSku } from './magalu'
import { isTrackingParam } from './offerUrl'
import { norm } from './text'
import type { Deal, OriginalPriceSource, PublicDeal } from './types'

type TitlePrices = { originalPrice: number; offeredPrice: number }

/** Dados do detalhe da oferta. `price` serve para comparar com a carta, sem substituir o valor publicado. */
export type CouponPricingEvidence = {
  price?: number
  originalPrice?: number
  originalPriceSource?: OriginalPriceSource
  couponCode?: string
  couponDiscountAmount?: number
  sourceKey?: string | null
  titlePrices?: TitlePrices
}

type PriceAnchor = Pick<Deal, 'originalPrice' | 'originalPriceSource'>
type CouponOffer = PriceAnchor & Pick<Deal, 'title' | 'price' | 'discountPercentage' | 'couponCode' | 'couponDiscountAmount'>
  & { titleRaw?: string; sourceUrl?: string; url?: string }

const TITLE_DE_POR = /\bde\s*R\$\s*((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})\s*(?:por|para)\s*(?:apenas\s*)?R\$\s*((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})(?![\d,]|\.\d)/i
const COUPON_OFF = /\br\$\s*((?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?)\s+(?:off|de desconto)\b/g
const COUPON_GRANTS = /\bcupom(?:\s*[:=–-]\s*|\s+)(?:[a-z0-9_-]+\s+)?(?:da|oferece|garante|concede|vale|de|para\s+(?:ganhar|receber|obter|economizar))$/
const PAYMENT_INTRO = /^(?:(?:e|valid[oa]|so|somente|apenas|exclusiv[oa]|exclusivamente|para|se|ao|quem)\s+)+/
const PAYMENT_RESTRICTION = /^(?:valid[oa]|so|somente|apenas|exclusiv[oa]|exclusivamente)\s+/
const PAYMENT_ACTION = /^(?:pague|pagar|pagando|(?:o\s+)?pagamentos?(?:\s+(?:for|feit[oa]s?|realizad[oa]s?))?|compras?\s+pagas?)\s+/
const PAYMENT_PURCHASE = /^(?:(?:nas?|as?|em)\s+)?compras?(?:\s+(?:pagas?|feitas?|realizadas?))?\s+(?=(?:(?:so|somente|apenas|exclusivamente)\s+)*(?:com|n[oa]|pel[oa]|via|em)\s+)/
const PAYMENT_METHOD = /^(?:(?:n[oa]|com(?:\s+(?:o|um|seu|qualquer))?|pel[oa]|d[oe]|via|em)\s+)?(?:cartao|credito|debito|pix|boleto|a vista|parcelad[oa]|\d+x)\b/
const DISCOUNT_SUBJECT = /^(?:(ess[ea]|est[ea])|o|a)\s+(abatimento|desconto|cupom|preco|valor|oferta)\s+(?:(?:e|fica|sai|vale)\s+)?/
const DISCOUNT_NOUN = /^(?:abatimento|desconto|cupom)$/
const CARD_DETAILS = /^(?:de\s+(?:credito|debito)(?:\s+|$))?(?:d[ao]\s+loja(?:\s+|$))?/
const PAYMENT_SUBJECT = /^(?:voce|o cliente|o pagamento|a compra|a loja)\s+/
const INSTALLMENT_MODAL = /^(?:pode|consegue|e possivel|da para)\s+(?:ser\s+)?(?:parcelar|parcelad[oa]|dividir)\b/
const INSTALLMENT_VERB = /^(?:parcela|divide)\b/
const INSTALLMENT_TARGET = /^(?:a compra|o pagamento|o valor|o total)(?:\s+|$)/
const INSTALLMENT_TERMS = /^(?:(?:em\s+)?(?:ate\s+)?\d+\s*(?:x|vezes|parcelas)(?:\s+de\s+r\$\s*\d+(?:\.\d{3})*(?:,\d{2})?)?(?:\s+|$))?(?:sem\s+(?:juros|entrada)(?:\s+e\s+(?:sem\s+)?(?:juros|entrada))?)?$/
const BENEFIT_VERB = /^(?:ganh[ae]|receb[ae]|acumul[ae]|pontua|oferece|tem|ha)\b/
const FINANCING_OBJECT = /^parcelamento\b/
// Aspas delimitam nomes com várias palavras para que uma condição posterior não vire parte do nome.
const REWARD = /^(?:(?:ate\s+)?\d+(?:\.\d{3})*\s+|o dobro de\s+)?(?:pontos|milhas)(?:\s+no programa(?: de fidelidade)?(?:\s+(?:[a-z0-9][a-z0-9-]{1,23}|"[a-z0-9 -]{1,60}"|“[a-z0-9 -]{1,60}”))?)?$/
const brl = (value: string) => Number(value.replace(/\./g, '').replace(',', '.'))
const cents = (value: number) => Math.round(value * 100)

export function titlePriceComparison(title: string): TitlePrices | undefined {
  const match = TITLE_DE_POR.exec(title)
  return match ? { originalPrice: brl(match[1]), offeredPrice: brl(match[2]) } : undefined
}

export function hasIntermediateTitlePrice(title: string, price: number): boolean {
  const comparison = titlePriceComparison(title)
  return !!comparison && cents(comparison.offeredPrice) > cents(price)
}

function matchesComparison(comparison: TitlePrices, price: number, hasCoupon: boolean, amounts: number[]): boolean {
  const offered = cents(comparison.offeredPrice)
  const final = cents(price)
  if (!(offered > 0 && cents(comparison.originalPrice) > offered)) return false
  // A oferta pode informar o preço com cupom sem o abatimento nominal. Se vier um valor, confira a diferença em centavos.
  return offered === final || (hasCoupon && offered > final && amounts.every((amount) => offered - cents(amount) === final))
}

export function originalFromTitle(title: string, price: number, hasCoupon: boolean, amount?: number): number | undefined {
  const comparison = titlePriceComparison(title)
  return comparison && matchesComparison(comparison, price, hasCoupon, amount === undefined ? [] : [amount])
    && anchorPct({ price, originalPrice: comparison.originalPrice }) !== null ? comparison.originalPrice : undefined
}

function paymentCondition(text: string): 'discount-reference' | 'payment' | undefined {
  const subject = DISCOUNT_SUBJECT.exec(text)
  const condition = text.slice(subject?.[0].length ?? 0).replace(PAYMENT_INTRO, '')
    .replace(PAYMENT_PURCHASE, '').replace(PAYMENT_ACTION, '').replace(PAYMENT_INTRO, '')
  const method = PAYMENT_METHOD.exec(condition)
  if (!method) return

  const predicate = condition.slice(method[0].length).trimStart()
  const refersToDiscount = subject ? subject[1] || DISCOUNT_NOUN.test(subject[2]) : PAYMENT_RESTRICTION.test(text)
  if (refersToDiscount && INSTALLMENT_TERMS.test(predicate.replace(CARD_DETAILS, ''))) return 'discount-reference'
  if (subject) return 'payment'

  const action = predicate.replace(PAYMENT_SUBJECT, '')
  const installment = INSTALLMENT_MODAL.exec(action) ?? (action !== predicate ? INSTALLMENT_VERB.exec(action) : null)
  if (installment && INSTALLMENT_TERMS.test(action.slice(installment[0].length).trimStart().replace(INSTALLMENT_TARGET, ''))) return
  const benefit = BENEFIT_VERB.exec(action)
  if (benefit) {
    const object = action.slice(benefit[0].length).trimStart()
    if (REWARD.test(object)) return
    const financing = FINANCING_OBJECT.exec(object)
    if (financing && INSTALLMENT_TERMS.test(object.slice(financing[0].length).trimStart())) return
  }
  return 'payment'
}

export function couponAmountFromText(couponCode: string | undefined, ...parts: string[]): number | undefined {
  const amounts = new Set<number>()
  const code = couponCode?.toLowerCase()
  const clauses = parts.flatMap((part) => {
    const sentences = part.split(/[;.!?](?=\s|$)|[\r\n]+/).map((sentence) => sentence.split(/,(?=\s|$)/).map((text) => {
      const clause = norm(text)
      return { text, clause, payment: paymentCondition(clause) }
    }))
    return sentences.flatMap((fragments, index) => {
      if (sentences[index + 1]?.[0].payment === 'discount-reference') return []
      return fragments.filter(({ payment }, i) => !payment && !fragments[i - 1]?.payment && !fragments[i + 1]?.payment)
    })
  })
  for (const { text, clause } of clauses) {
    const clauseCode = couponFromText(text)?.toLowerCase()
    if (code && clauseCode && clauseCode !== code) continue
    if (/\b(?:sem\s+(?:(?:o|um)\s+)?cupom|nao|pix|cashback|boleto)\b/.test(clause)) continue
    const matches = [...clause.matchAll(COUPON_OFF)]
    if (matches.length !== 1) continue
    const [match] = matches
    const prefix = clause.slice(0, match.index).trimEnd()
    if (/\b(?:ate|a partir de)$/.test(prefix)) continue
    const suffix = clause.slice(match.index + match[0].length)
    const link = /^\s+com(?:\s+o)?\s+([a-z0-9_-]+)/.exec(suffix)
    const linked = link?.[1]
    const linkedToCoupon = linked === 'cupom' || (!!code && linked === code)
    if (!COUPON_GRANTS.test(prefix) && !linkedToCoupon) continue
    let rest = (link && linkedToCoupon ? suffix.slice(link[0].length) : suffix).trimStart()
    const statedCode = linked === 'cupom' ? /^(?:[:=–-]\s*)?([a-z0-9_-]+)\s+/.exec(rest) : null
    if (statedCode && statedCode[1] === (clauseCode ?? code)) rest = rest.slice(statedCode[0].length)
    if (paymentCondition(rest)) continue
    const { couponDiscountAmount } = cleanCouponFields(undefined, brl(match[1]))
    if (couponDiscountAmount !== undefined) amounts.add(couponDiscountAmount)
  }
  return amounts.size === 1 ? amounts.values().next().value : undefined
}

export function matchesCouponPrice(price: number, evidencePrice?: number): boolean {
  return evidencePrice === undefined || (Number.isFinite(evidencePrice) && cents(evidencePrice) === cents(price))
}

/** Identidade conservadora do destino, incluindo vendedor e variação. */
export function couponSourceKey(target: string): string | null {
  try {
    const url = new URL(target)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null
    const host = url.hostname.replace(/^www\./, '')
    const magalu = MAGALU_HOSTS.some((name) => hostMatches(host, name))
    const path = hostMatches(host, 'magazinevoce.com.br') ? url.pathname.replace(/^\/[^/]+/, '') : url.pathname
    const sku = magalu ? magaluProductSku(path) : undefined
    url.searchParams.sort()
    const params = [...url.searchParams].filter(([name]) => !isTrackingParam(name)
      && !(magalu && /^(?:partner_id|promoter_id)$/i.test(name))
      && !(hostMatches(host, 'amazon.com.br') && /^(?:tag|ascsubtag|linkid)$/i.test(name)))
    return JSON.stringify([sku ? 'magalu' : host, sku ?? url.pathname.replace(/\/+$/, ''), params, url.hash])
  } catch {
    return null
  }
}

export function matchesCouponSource(target: string | undefined, sourceKey?: string | null): boolean {
  return sourceKey === undefined || (sourceKey !== null && !!target && couponSourceKey(target) === sourceKey)
}

export function withCouponPricing<T extends CouponOffer>(deal: T, evidence: CouponPricingEvidence): T {
  if (!matchesCouponPrice(deal.price, evidence.price) || !matchesCouponSource(deal.sourceUrl ?? deal.url, evidence.sourceKey)) return deal
  const coupon = cleanCouponFields(evidence.couponCode, evidence.couponDiscountAmount)
  if (deal.couponCode && coupon.couponCode && deal.couponCode.toLowerCase() !== coupon.couponCode.toLowerCase()) return deal

  const couponCode = deal.couponCode ?? coupon.couponCode
  const title = deal.titleRaw ?? deal.title
  const couponDiscountAmount = deal.couponDiscountAmount ?? coupon.couponDiscountAmount ?? couponAmountFromText(couponCode, title)
  const hasCoupon = !!couponCode || couponDiscountAmount !== undefined
  const amounts = [couponDiscountAmount, coupon.couponDiscountAmount].filter((amount): amount is number => amount !== undefined)
  const comparisons = [titlePriceComparison(title), evidence.titlePrices].filter((comparison): comparison is TitlePrices => !!comparison)
  const rejected = new Set(comparisons.filter((comparison) => !matchesComparison(comparison, deal.price, hasCoupon, amounts))
    .map((comparison) => cents(comparison.originalPrice)))
  const isRejected = ({ originalPrice, originalPriceSource }: PriceAnchor) => originalPriceSource !== 'structured'
    && originalPrice != null && rejected.has(cents(originalPrice))
  const candidates: PriceAnchor[] = [deal, evidence, ...comparisons.map(({ originalPrice }) => ({ originalPrice, originalPriceSource: 'title' as const }))]
  const valid = candidates.filter((anchor) => !isRejected(anchor) && anchorPct({ price: deal.price, originalPrice: anchor.originalPrice }) !== null)
  const { originalPrice, originalPriceSource } = valid.find((anchor) => anchor.originalPriceSource === 'structured') ?? valid[0] ?? {}
  const computed = anchorPct({ price: deal.price, originalPrice })
  const discountPercentage = !hasCoupon && computed !== null ? deal.discountPercentage ?? computed : computed
  const removePreviousAnchor = computed === null && isRejected(deal)
  if (couponCode === deal.couponCode && couponDiscountAmount === deal.couponDiscountAmount
    && !removePreviousAnchor && (discountPercentage === null || (originalPrice === deal.originalPrice
      && originalPriceSource === deal.originalPriceSource && discountPercentage === deal.discountPercentage))) return deal

  return {
    ...deal,
    ...(couponCode ? { couponCode } : {}),
    ...(couponDiscountAmount !== undefined ? { couponDiscountAmount } : {}),
    ...(discountPercentage !== null ? { originalPrice, originalPriceSource, discountPercentage }
      : removePreviousAnchor ? { originalPrice: null, originalPriceSource: undefined, discountPercentage: null } : {}),
  }
}

/** A procedência estruturada precisa vir da fonte da oferta. Um Pack contém um retrato enviado pelo usuário. */
export function couponPricingForPack(deal: PublicDeal): PublicDeal {
  const snapshot = deal.originalPriceSource === 'structured' ? { ...deal, originalPriceSource: undefined } : deal
  if (snapshot.originalPrice == null || !(snapshot.couponCode || snapshot.couponDiscountAmount)) return snapshot
  return titlePriceComparison(snapshot.titleRaw ?? snapshot.title) ? withCouponPricing(snapshot, {}) : snapshot
}
