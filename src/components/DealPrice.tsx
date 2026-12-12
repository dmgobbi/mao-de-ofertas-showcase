import { anchorPct } from '../../shared/anchor'
import { discountOf } from '../../shared/discount'
import type { PublicDeal } from '../../shared/types'
import { money } from '../lib/format'

const wholeMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0, maximumFractionDigits: 0 })
const couponMoney = { format: (value: number) => Number.isInteger(value) ? wholeMoney.format(value) : money(value) }

export type CouponTone = 'accent' | 'neutral'
/** Selo do canto: percentual provado, valor fixo provado ou só o código (sem valor). */
export type CornerBadge = { kind: 'pct'; pct: number } | { kind: 'amount'; amount: string } | { kind: 'code' }

/**
 * O que cada carta mostra no preço. Nunca inventa preço de lista nem percentual: o selo de valor só existe com
 * `couponDiscountAmount` comprovado, e o código do cupom nunca é lido como número.
 */
export function priceDisplay(deal: PublicDeal) {
  const anchored = anchorPct(deal)
  const amount = deal.couponDiscountAmount ?? 0
  const hasAmount = Number.isFinite(amount) && amount > 0
  const withCoupon = !!deal.couponCode || hasAmount
  const pct = Math.round(discountOf(deal))
  const amountOnly = withCoupon && anchored === null && hasAmount
  const amountText = amountOnly ? couponMoney.format(amount).replace(/\u00a0/g, ' ') : undefined
  const couponLabel = !withCoupon ? undefined : amountText ? `${amountText} OFF com cupom` : 'com cupom'
  const proven = pct > 0 || anchored !== null || hasAmount
  const badge: CornerBadge | null = pct ? { kind: 'pct', pct } : amountText ? { kind: 'amount', amount: amountText } : withCoupon ? { kind: 'code' } : null
  return {
    pct, original: anchored === null ? undefined : deal.originalPrice!, couponLabel,
    couponTone: (proven ? 'accent' : 'neutral') as CouponTone, badge,
  }
}

export function OriginalPrice({ value, size = 'text-sm', compact = false }: { value?: number; size?: string; compact?: boolean }) {
  if (!value) return null
  // Compacto (uma linha com o preço): só o valor riscado à vista; o “De” fica para quem usa leitor de tela.
  if (compact) return <del className={`shrink-0 whitespace-nowrap tabular-nums text-muted decoration-muted ${size}`}><span className="sr-only">De </span>{money(value)}</del>
  return <del className={`shrink-0 whitespace-nowrap font-mono tabular-nums text-muted decoration-muted ${size}`}>De {money(value)}</del>
}

/** “com cupom” ao lado do preço. Com valor fixo comprovado vira semibold; com desconto provado usa a cor de destaque. */
export function CouponPriceLabel({ label, tone = 'neutral' }: { label?: string; tone?: CouponTone }) {
  if (!label) return null
  const fixed = label.includes('OFF')
  return <span className={`text-sm leading-tight ${fixed ? 'font-semibold' : 'font-medium'} ${tone === 'accent' ? 'text-accent-ink' : 'text-ink'}`}>{label}</span>
}

/** “R$ 1.950 a menos”: inteiro sem centavos; com centavos só quando existem. */
export function savedLabel(amount: number): string | null {
  if (!(amount > 0)) return null
  const n = Number.isInteger(amount) ? wholeMoney.format(amount) : money(amount)
  return `${n.replace(/\u00a0/g, ' ')} a menos`
}

export function SavedAmount({ value, className }: { value: number; className?: string }) {
  const text = savedLabel(value)
  if (!text) return null
  return (
    <span className={className ?? 'text-lg font-semibold tabular-nums tracking-tight text-accent'}>
      {text}
    </span>
  )
}
