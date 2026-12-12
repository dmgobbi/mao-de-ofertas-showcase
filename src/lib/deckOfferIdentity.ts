import { cleanCouponCode, couponFromText } from '../../shared/coupon'
import { offerUrlKey } from '../../shared/offerUrl'
import { priceConditionLabel } from '../../shared/priceConditions'
import { norm, productAccessory, similarTerm } from '../../shared/text'
import { stripLeadingTags } from '../../shared/title'
import type { PublicDeal } from '../../shared/types'

const VARIANT_PARAM = /^(?:sku|model|variant|variation|seller)(?:_?id)?$/i
const COLORS = /\b(?:preto|preta|branco|branca|bege|cinza|grafite|chumbo|azul|marinho|petroleo|turquesa|verde|musgo|oliva|vermelho|vermelha|vinho|bordo|amarelo|amarela|mostarda|laranja|terracota|rosa|salmao|roxo|roxa|lilas|marrom|caramelo|creme|nude|prata|dourado|dourada|cobre|rose|perola|titanio|meia[- ]noite|estelar|black|white|gray|grey)\b/g
const DASH = '[-‐‑‒–]'
const MEASURE_UNIT = String.raw`\s*(?:${DASH}\s*)?(?:kb|mb|gb|tb|v(?:olts?)?|w|wh|mah|hz|ml|litros?|kg|cm|mm|pol|un(?:idades?)?|[lgm])`
const MEASURE = String.raw`\b\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?){0,2}${MEASURE_UNIT}\b`
const MEASURES = new RegExp(MEASURE, 'g')
const WHOLE_MEASURE = new RegExp(`^${MEASURE}$`)
const OPTIONS = /\b(?:bivolt|linho|suede|veludo|couro|corino|courino|redond[oa]|quadrad[oa]|oval|retangular|(?:kit|combo|conjunto)(?: (?:com|de))? \d+|aro\.?\s*[:=]?\s*\d+)\b/g
const SIZE_JOIN = String.raw`(?:\s*${DASH}\s*|\s+)`
const SIZE_LETTERS = '(?:p{1,3}|m|g{1,4}|[sl])'
const LETTER_SIZE = String.raw`(?:(?:x{1,4}(?:${SIZE_JOIN})?)?${SIZE_LETTERS}|ex?g{1,4})`
const WORD_SIZE = '(?:pequen[oa]|medi[oa]|grande|small|medium|large)'
const AGE_SIZE = '(?:infantil|juvenil|adult[oa]|bebe)'
const SIZE_CODE = String.raw`(?=[a-z0-9]*[.,]?\d)[a-z0-9]+(?:[.,]\d+)*`
const EXTRA_SIZE = String.raw`extra(?:${SIZE_JOIN})?(?=(?:${LETTER_SIZE}|${WORD_SIZE})\b)`
const PLUS_SIZE_LABEL = String.raw`plus(?:${SIZE_JOIN}size)?`
const PLUS_SIZE = String.raw`${PLUS_SIZE_LABEL}(?:${SIZE_JOIN}(?=\d)${SIZE_CODE})?`
const SIZE_VALUE = String.raw`(?:${AGE_SIZE}${SIZE_JOIN}(?=\d)${SIZE_CODE}|${EXTRA_SIZE}(?:${LETTER_SIZE}|${WORD_SIZE})|${PLUS_SIZE}|${LETTER_SIZE}|${WORD_SIZE}|unic[oa]|petite|u|rn|${AGE_SIZE}|${SIZE_CODE})`
const SIZE_SYSTEM = String.raw`\s+(?:br|eu|us|uk)\b`
const SIZE_OPTION = String.raw`(?:${MEASURE}|${SIZE_VALUE})(?![a-z0-9]|[.,]\d)(?:${SIZE_SYSTEM})?`
const SIZE_OPTIONS = new RegExp(SIZE_OPTION, 'g')
const SIZE_LABEL = String.raw`\b(?:tamanhos?|tam|numerac(?:ao|oes))\b(?:\.\s*(?:[:=–—-]\s*)?|\s*[:=–—-]\s*|\s+)(?:de\s+)?`
const LABELED_SIZE = new RegExp(
  String.raw`${SIZE_LABEL}(${SIZE_OPTION}(?:\s*(?:/|${DASH})\s*${SIZE_OPTION})*)`,
  'g',
)
const EXTRA_SIZE_FORMAT = new RegExp(String.raw`\b${EXTRA_SIZE}`, 'g')
const LETTER_SIZE_FORMAT = new RegExp(String.raw`\b(x{1,4})${SIZE_JOIN}(?=${SIZE_LETTERS}\b)`, 'g')
const AGE_SIZE_FORMAT = new RegExp(String.raw`\b(${AGE_SIZE})${SIZE_JOIN}(?=\d)`, 'g')
const PLUS_SIZE_FORMAT = new RegExp(String.raw`\b${PLUS_SIZE_LABEL}(${SIZE_JOIN}(?=\d))?`, 'g')
const ITEM_STATE = /\b(?:usad[oa]s?|seminov[oa]s?|reembalad[oa]s?|recondicionad[oa]s?)\b/g
const SHIPPING = /\b(?:(?:sem )?frete gratis(?: (?:a partir|acima) de r\$\s*\d+(?:\.\d{3})*(?:,\d{2})?)?|frete (?:de )?r\$\s*\d+(?:\.\d{3})*(?:,\d{2})?)/
const COUPON_MENTION = /\b(?:cupom|codigo|code)(?: de desconto)?\s*(?:[:=–-]\s*)?[a-z0-9][a-z0-9_-]{2,}\b/g
const DISPLAY_PRICE = /r\$\s*\d+(?:\.\d{3})*(?:,\d{2})?/g

function variantParams(raw: string): string[] {
  try {
    return [...new URL(raw).searchParams]
      .filter(([name]) => VARIANT_PARAM.test(name))
      .map((pair) => JSON.stringify(pair))
      .sort()
  } catch {
    return []
  }
}

function normalizeMeasure(measure: string): string {
  return measure.replace(/[-‐‑‒–\s]/g, '').replaceAll('×', 'x').replaceAll(',', '.')
    .replace(/volts?$/, 'v').replace(/litros?$/, 'l').replace(/unidades?$/, 'un')
}

function normalizeSizeOption(option: string): string {
  if (WHOLE_MEASURE.test(option)) return normalizeMeasure(option)
  return option.replace(EXTRA_SIZE_FORMAT, 'extra ').replace(LETTER_SIZE_FORMAT, '$1')
    .replace(AGE_SIZE_FORMAT, '$1 ').replace(PLUS_SIZE_FORMAT, (_, numbered) => numbered ? 'plus ' : 'plus')
    .replaceAll(',', '.')
}

function labeledSizes(product: string): string[] {
  return [...product.matchAll(LABELED_SIZE)].map(([, size]) => {
    if (WHOLE_MEASURE.test(size)) return normalizeMeasure(size)
    const value = size.replace(SIZE_OPTIONS, normalizeSizeOption)
      .replace(/[‐‑‒–]/g, '-').replace(/\s*([/-])\s*/g, '$1')
    return 'tamanho ' + value
  })
}

function variantsOf(title: string, rawTitle: string) {
  const product = norm(stripLeadingTags(title)).replace(SHIPPING, ' ').replace(COUPON_MENTION, ' ').replace(DISPLAY_PRICE, ' ')
  const model = similarTerm(product)
  const options = [
    ...(product.match(COLORS) ?? []),
    ...(product.replace(LABELED_SIZE, ' ').match(MEASURES) ?? []).map(normalizeMeasure),
    ...(product.match(OPTIONS) ?? []),
    ...labeledSizes(rawTitle.replace(COUPON_MENTION, ' ')),
    ...(rawTitle.match(ITEM_STATE) ?? []),
  ]
  const accessory = productAccessory(product, true)
  return [/\d/.test(model) ? model : '', accessory, [...new Set(options)].sort()]
}

/** A URL identifica o produto. Só comparamos preços quando as variantes e condições anunciadas coincidem. */
export function dealKeys(deal: PublicDeal): [string, string] {
  const rawTitle = deal.titleRaw ?? deal.title
  const title = norm(rawTitle)
  const coupon = cleanCouponCode(deal.couponCode) ?? couponFromText(rawTitle)
  const terms = (priceConditionLabel(rawTitle, deal.store)?.split(' · ') ?? [])
    .filter((condition) => !coupon || condition !== 'Cupom')
    .map((condition) => condition.replace(/^(\d+ unidades) a R\$ .+ cada$/, '$1'))
  if (!terms.includes('No Pix') && /\ba vista\b/.test(title)) terms.push('À vista')
  for (const [, payment] of title.matchAll(/\b(?:no|via|pelo) (boleto|cartao(?: de (?:credito|debito))?)\b/g)) terms.push(payment)

  const shipping = title.match(SHIPPING)?.[0].replace('frete de ', 'frete ').replace(/r\$\s*/g, 'r$ ')
  const product = deal.shopeeProductKey
    ? 'shopee.com.br/product/' + deal.shopeeProductKey.replace(':', '/')
    : offerUrlKey(deal.url)
  const offer = JSON.stringify([
    product, variantParams(deal.url), variantsOf(deal.title, title), coupon,
    [...new Set(terms)].sort(), shipping ?? (deal.freeShipping ? 'frete gratis' : undefined),
  ])
  return ['id:' + deal.id, 'offer:' + offer]
}
