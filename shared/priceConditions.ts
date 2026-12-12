import { resolveBrand } from './brands'
import type { StoreInfo } from './types'
import { norm, PARTICLES } from './text'

const LEADING_TAG = /^\s*(?:\[([^\]]+)\]|\(([^)]+)\))/
const GROUP = /^grupo de ([2-9]|[1-9]\d+)$/
const QUANTITY_PRICE = /(?:^|[|+/])\s*([2-9]|[1-9]\d+)\s*un(?:ids?|idades?)?\.?\s*r\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?)\s*\/\s*un\b/g
const COUPON_TAG = /^cupom(?:\s*:\s*[a-z0-9_-]+)?$/
const COUPON_ACTION = /\b(?:(nao )?(?:use|aplique|ative) o|com|novo)\s+cupom\b/g
const NON_CONDITIONAL_COUPON = /^\s+(?:fiscal|ou\s+sem)\b/
const COUPON_NOTE_END = /[;()[\]—–|]+|[.!?](?=\s|$)|\s+-\s+/
const COUPON_DETAIL_SEPARATOR = new RegExp(',|' + COUPON_NOTE_END.source)
const COUPON_CODE = /^\s*:?\s*([a-z0-9][a-z0-9._-]*)/
const COUPON_REFERENCE = /^(?:(?:o|os|este|estes|esse|esses) )?(?:cupom|cupons|codigo|codigos)(?::?\s+([a-z0-9][a-z0-9._-]*))?$/
const STATUS_TIME = /(?:a|de|pela) (?:manha|tarde|noite|madrugada)|desde [a-z]+(?:-feira)?|(?:desde|em) \d{1,2}\/\d{1,2}(?:\/\d{2,4})?|as \d{1,2}(?:h\d{0,2}|:\d{2})|ha \d+ (?:minutos?|horas?|dias?)/
const STATUS_QUALIFIER = /no (?:momento|carrinho)|ja|ainda|agora|hoje|ontem|atualmente|infelizmente|aparentemente|mais|esta|estao|ficou|ficaram|foi|foram/
const QUALIFIER = '(?:' + STATUS_TIME.source + '|' + STATUS_QUALIFIER.source + ')(?:[ ,]+|$)'
const LEADING_QUALIFIERS = new RegExp('^(?:' + QUALIFIER + ')*')
const TRAILING_QUALIFIERS = new RegExp('(?:^|[ ,]+)(?:' + QUALIFIER + ')+$')
const INACTIVE_COUPON = /\b(?:expirados?|expirou|expiraram|esgotados?|esgotou|esgotaram|encerrados?|vencidos?|invalidos?|indispon(?:ivel|iveis)|nao funcionam?|nao valem?|nao (?:esta|estao)(?: mais)? dispon(?:ivel|iveis))\b/
const EXPLICIT_SUBSCRIPTION = /\b(?:(?:com|na) assinatura|ao assinar)(?=$|\s*[,.;:!?)\]—–|]|\s+(?:mensal|anual|recorrente|do plano|do clube|da loja|da amazon|o plano)\b|\s+por r\$)/

/** “à vista no Pix”: a condição aparece por extenso, sem depender de mais nada no título. */
const PIX_CASH = /\ba vista (?:no|via|com|pelo) pix\b/g
/** “no Pix” / “via Pix” solto: só vale quando o título anuncia um preço (R$) — evita nome de produto ou chave Pix. */
const PIX_PAYMENT = /\b(?:no|via|pelo) pix\b/g
/** Quem recebe/ganha algo “no Pix” (cashback, saque, devolução) não está anunciando condição de preço. */
const PIX_PAYOUT = /\b(?:cashback|bonus|ganhe|ganha|receba|recebe|devolve|devolucao|reembolso|volta|saque|transferencia|deposito|deposite|aceita|aceitamos|aceitar|chave|envie|enviar|mande)\b/
const NEGATION = /\b(?:nao|sem|nem)\b/
/** “10x sem juros”, “12x de R$ 99,90 sem juros”: parcelas anunciadas (2 a 24). */
const INSTALLMENTS = /(?:^|[^a-z0-9])(\d{1,2})\s?x\s+(?:de\s+r\$\s*(?:\d{1,3}(?:\.\d{3})*|\d+)(?:,\d{2})?\s+)?sem juros\b/g

/** Palavras imediatamente antes de `index` (até `count`), para checar negação/recebimento sem varrer o título todo. */
function wordsBefore(text: string, index: number, count: number): string {
  return text.slice(0, index).split(/[\s,;:()\[\]|]+/).filter(Boolean).slice(-count).join(' ')
}

function hasPixCondition(text: string): boolean {
  const accepted = (re: RegExp) =>
    [...text.matchAll(re)].some((m) => {
      const before = wordsBefore(text, m.index, 5)
      return !NEGATION.test(before) && !PIX_PAYOUT.test(before)
    })
  return accepted(PIX_CASH) || (/r\$\s*\d/.test(text) && accepted(PIX_PAYMENT))
}

function installmentsLabel(text: string): string | undefined {
  for (const m of text.matchAll(INSTALLMENTS)) {
    const n = Number(m[1])
    if (n >= 2 && n <= 24 && !NEGATION.test(wordsBefore(text, m.index + m[0].indexOf(m[1]), 3))) return n + 'x sem juros'
  }
  return undefined
}

function statusSubject(fragment: string): string {
  return fragment.replace(/^[ ,:]+|[ ,:]+$/g, '')
    .replace(LEADING_QUALIFIERS, '')
    .replace(TRAILING_QUALIFIERS, '')
}

function matchesCoupon(subject: string, code: string | undefined): boolean {
  if (!subject || subject === code) return true
  const reference = COUPON_REFERENCE.exec(subject)
  return reference !== null && (!reference[1] || reference[1] === code)
}

function hasInactiveCouponStatus(text: string, code: string | undefined): boolean {
  const status = INACTIVE_COUPON.exec(text)
  if (!status) return false

  const before = statusSubject(text.slice(0, status.index))
  const after = statusSubject(text.slice(status.index + status[0].length))
  return (!before || !after) && matchesCoupon(before || after, code)
}

function hasExplicitCoupon(text: string): boolean {
  const mentions = [...text.matchAll(COUPON_ACTION)]
  return mentions.some((mention, index) => {
    const detail = text.slice(mention.index + mention[0].length, mentions[index + 1]?.index)
    if (mention[1] || NON_CONDITIONAL_COUPON.test(detail)) return false

    const separator = COUPON_DETAIL_SEPARATOR.exec(detail)
    const clause = detail.slice(0, separator?.index)
    const note = separator ? detail.slice(separator.index + separator[0].length).split(COUPON_NOTE_END, 1)[0] : ''
    const code = COUPON_CODE.exec(clause)?.[1]
    const couponCode = code && !PARTICLES.has(code) ? code : undefined
    return !hasInactiveCouponStatus(clause, couponCode) && !hasInactiveCouponStatus(note, couponCode)
  })
}

export function priceConditionLabel(title: string, store: StoreInfo): string | undefined {
  let description = norm(title)
  const labels = new Set<string>()
  for (let match = LEADING_TAG.exec(description); match; match = LEADING_TAG.exec(description)) {
    const tag = match[1] ?? match[2]
    const amazon = (store.brand ?? resolveBrand({ host: store.domain, name: store.name })?.key) === 'amazon'
    for (const part of tag.split(/[|+/]/).map((value) => value.trim())) {
      const group = GROUP.exec(part)
      if (group) labels.add('Grupo de ' + group[1])
      if (amazon && part === 'prime') labels.add('Prime')
      if ((amazon && part === 'rec' && !/\b(?:dvd|blu[ -]?ray|filme)\b/.test(description)) || part === 'recorrencia') labels.add('Recorrência')
      if (COUPON_TAG.test(part) || hasExplicitCoupon(part)) labels.add('Cupom')
      if (part === 'assinatura' || EXPLICIT_SUBSCRIPTION.test(part)) labels.add('Assinatura')
    }
    for (const [, count, price] of tag.matchAll(QUANTITY_PRICE)) {
      labels.add(count + ' unidades a R$ ' + price + ' cada')
    }
    description = description.slice(match[0].length)
  }
  if (hasExplicitCoupon(description)) labels.add('Cupom')
  if (EXPLICIT_SUBSCRIPTION.test(description)) labels.add('Assinatura')
  if (/\b(?:com|na) recorrencia\b(?!\s+ou\s+sem\b)/.test(description)) labels.add('Recorrência')
  // Pix e parcelas valem em qualquer posição do título (inclusive dentro de um colchete inicial).
  const full = norm(title)
  if (hasPixCondition(full)) labels.add('No Pix')
  const installments = installmentsLabel(full)
  if (installments) labels.add(installments)
  return labels.size ? [...labels].join(' · ') : undefined
}
