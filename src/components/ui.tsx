import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { brandByKey } from '../../shared/brands'
import { priceConditionLabel } from '../../shared/priceConditions'
import type { PublicDeal } from '../../shared/types'
import { dealOriginKind, type DealOriginKind } from '../../shared/relevance'
import type { CornerBadge } from './DealPrice'
import { copyText } from '../lib/coupons'
import { temp } from '../lib/format'
import { isDark, reducedMotion, toggleTheme } from '../lib/theme'

/** ♠ — logo, também o interruptor de modo escuro. */
export function Logo() {
  const [dark, setDark] = useState(isDark)
  const [spin, setSpin] = useState(0)
  const themeDescription = useId()
  const label = dark ? 'Ativar modo claro' : 'Ativar modo escuro'
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={themeDescription}
      title={label}
      onClick={() => {
        if (reducedMotion()) setSpin(0)
        else setSpin((s) => s + 1)
        setDark(toggleTheme())
      }}
      className="grid size-11 shrink-0 place-items-center rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
    >
      <span id={themeDescription} hidden>{dark ? 'Tema atual: escuro.' : 'Tema atual: claro.'}</span>
      <span
        aria-hidden
        data-theme-card
        className="grid h-8 w-6 place-items-center rounded-sm border border-ink bg-ink text-bg transition-transform duration-300 ease-out motion-reduce:transition-none dark:bg-card dark:text-ink"
        style={{ transform: spin ? `rotateY(${spin * 360}deg)` : undefined }}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor">
          <path d="M12 1.8c-3.1 4.6-8 7.6-8 11.8a4.1 4.1 0 0 0 7.1 2.7c-.1 1.8-.7 3.4-2.1 5.1h6c-1.4-1.7-2-3.3-2.1-5.1a4.1 4.1 0 0 0 7.1-2.7c0-4.2-4.9-7.2-8-11.8Z" />
        </svg>
      </span>
    </button>
  )
}

const SUITS = ['♠', '♥', '♦', '♣']

/** Se a recarga chega rápido, o palco de embaralhar fica visível pelo tempo mínimo do gesto. */
export function useMinimumShuffle(active: boolean): boolean {
  const [visible, setVisible] = useState(active)
  const started = useRef<number | null>(null)
  const timer = useRef<number | null>(null)
  const still = reducedMotion()
  useEffect(() => {
    if (active) {
      if (started.current === null) started.current = Date.now()
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
      setVisible(true)
      return
    }
    if (started.current === null) {
      setVisible(false)
      return
    }
    const remaining = still ? 0 : Math.max(0, 1150 - (Date.now() - started.current))
    if (!remaining) {
      started.current = null
      setVisible(false)
      return
    }
    timer.current = window.setTimeout(() => {
      timer.current = null
      started.current = null
      setVisible(false)
    }, remaining)
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [active, still])
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])
  return active || visible
}

/** Embaralhamento curto dentro da área da carta; mantém o mesmo espaço enquanto o feed responde. */
export function ShuffleStage({ label = 'Embaralhando mais ofertas…', className = '' }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={`flex h-full min-h-64 w-full flex-col items-center justify-center gap-5 overflow-hidden rounded-[22px] border border-line bg-card px-5 py-6 shadow-card ${className}`}>
      <div aria-hidden className="shuffle-cards relative aspect-[3/4] w-[72%] max-h-[70%] max-w-[17rem]">
        <span className="shuffle-card shuffle-card-back absolute inset-0 rounded-[18px] border border-line bg-soft" />
        <span className="shuffle-card shuffle-card-mid absolute inset-0 rounded-[18px] border border-line bg-card" />
        <span className="shuffle-card shuffle-card-front absolute inset-0 rounded-[18px] border border-line bg-card shadow-card">
          <span className="absolute left-3 top-3 text-2xl text-muted">♠</span>
          <span className="absolute bottom-3 right-3 rotate-180 text-2xl text-muted">♣</span>
          <span className="absolute inset-x-5 bottom-12 h-2 rounded-full bg-soft" />
          <span className="absolute inset-x-8 bottom-6 h-2 rounded-full bg-soft" />
        </span>
      </div>
      <p className="shrink-0 text-center text-sm text-muted">{label}</p>
    </div>
  )
}

/** Animação de carta virando enquanto a mão é dada. */
export function DealLoader({ label = 'Embaralhando as cartas…' }: { label?: string }) {
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % 4), 450)
    return () => clearInterval(t)
  }, [])
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-4 py-20">
      <div className="flip-card grid h-20 w-14 place-items-center rounded-lg border border-line bg-card text-4xl shadow-card" style={{ perspective: 400 }}>
        <span aria-hidden>{SUITS[i]}</span>
      </div>
      <p className="text-sm text-muted">{label}</p>
    </div>
  )
}

export function StoreBadge({ brand, name, size = 22 }: { brand?: string; name: string; size?: number }) {
  const b = brandByKey(brand)
  const mark = b?.mark ?? (name.trim()[0] ?? '?').toUpperCase()
  const bg = b?.bg ?? 'var(--soft)'
  const fg = b?.fg ?? 'var(--ink)'
  const long = mark.length > 2
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={name} className="shrink-0 rounded" style={{ boxShadow: '0 0 0 1px rgb(0 0 0 / 0.08)' }}>
      <rect width="24" height="24" rx="5" fill={bg} />
      <text x="12" y="12" dy=".35em" textAnchor="middle" fill={fg} fontWeight="700" fontSize={long ? 8.5 : mark.length === 2 ? 10.5 : 13} fontFamily="Inter Variable, sans-serif">
        {mark}
      </text>
    </svg>
  )
}

/** Vermelho: um dos DOIS únicos usos de cor de destaque. */
export function DiscountBadge({ pct, className = '', compact = false }: { pct: number; className?: string; compact?: boolean }) {
  const size = compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-3 py-1.5 text-sm'
  return (
    <span data-discount-badge className={`discount-seal rounded-full font-bold leading-none tabular-nums text-white ${size} ${className}`}>-{pct}%</span>
  )
}

/** Selo de cupom no canto da foto: mesma altura, peso e cor do DiscountBadge. `amount` só quando o valor foi comprovado. */
export function CouponBadge({ amount, className = '', compact = false }: { amount?: string; className?: string; compact?: boolean }) {
  const size = compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-3 py-1.5 text-sm'
  return (
    <span data-coupon-badge className={`discount-seal inline-flex min-w-0 max-w-full items-center gap-1 rounded-full font-bold leading-none tabular-nums text-white ${size} ${className}`}>
      <Icon.tag className={compact ? 'h-2.5 w-2.5 shrink-0' : 'h-3 w-3 shrink-0'} />
      <span className="truncate">{amount ? `−${amount} com cupom` : 'CUPOM'}</span>
    </span>
  )
}

/** Escolhe o selo do canto: percentual, valor fixo ou CUPOM. */
export function PriceBadge({ badge, className = '', compact = false }: { badge: CornerBadge | null; className?: string; compact?: boolean }) {
  if (!badge) return null
  if (badge.kind === 'pct') return <DiscountBadge pct={badge.pct} className={className} compact={compact} />
  return <CouponBadge amount={badge.kind === 'amount' ? badge.amount : undefined} className={className} compact={compact} />
}

type OriginDeal = Pick<PublicDeal, 'id' | 'source' | 'temperature'> & Partial<Pick<PublicDeal, 'origin' | 'catalog'>>

const ORIGIN_LABEL: Record<DealOriginKind, string> = { catalog: 'Catálogo', store: 'Na loja agora', community: 'Comunidade' }

/**
 * Selo de origem sobre a foto (#101): “Catálogo” (catálogo público da loja), “Na loja agora” (vitrine ao vivo) ou
 * “Comunidade” — esta com o calor de sempre quando não há desconto no canto. Nunca inventa temperatura para loja.
 */
export function OriginBadge({ deal, withTemp, compact = false }: { deal: OriginDeal; withTemp: boolean; compact?: boolean }) {
  const kind = dealOriginKind(deal)
  const heat = kind === 'community' && withTemp && deal.temperature && deal.temperature > 0 ? temp(deal.temperature) : null
  const size = compact ? 'gap-1 px-1.5 py-1 text-[11px]' : 'gap-1.5 px-2 py-1 text-xs'
  return (
    <span data-origin={kind} className={`inline-flex items-center whitespace-nowrap rounded-full bg-card/95 font-medium leading-none text-ink shadow-card backdrop-blur ${size}`}>
      {ORIGIN_LABEL[kind]}
      {heat && (
        <span className="inline-flex items-center gap-0.5 tabular-nums">
          <span aria-hidden className="text-muted">·</span>
          <Icon.flame className={compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} />
          {heat}°
        </span>
      )}
    </span>
  )
}

/** Rótulo de origem em texto, para listas (carrinho e pacote). Vitrine ao vivo não ganha rótulo: “agora” envelhece na lista. */
export function originTag(deal: OriginDeal): string | null {
  const kind = dealOriginKind(deal)
  return kind === 'store' ? null : ORIGIN_LABEL[kind]
}

/**
 * Condição de preço anunciada no título (Prime, cupom, assinatura, grupo, Pix, parcelas…), em UMA linha discreta
 * sob o preço. Sem condição, não renderiza nada (nem espaço reservado). `compact` (carta e grade) trunca em uma linha.
 */
export function PriceCondition({ deal, compact, omitCoupon }: {
  deal: Pick<PublicDeal, 'title' | 'store'> & Partial<Pick<PublicDeal, 'titleRaw'>>; compact?: boolean; omitCoupon?: boolean
}) {
  // O cartão mostra o título sem `[Grupo de 3]`/`[Cupom]`; a condição de preço continua lendo o título original.
  const condition = priceConditionLabel(deal.titleRaw ?? deal.title, deal.store)
  const label = omitCoupon ? condition?.split(' · ').filter((item) => item !== 'Cupom').join(' · ') : condition
  if (!label) return null
  return (
    <p className={`mt-0.5 text-xs font-medium leading-snug text-muted${compact ? ' truncate' : ''}`}>
      <span className="sr-only">Condição anunciada. </span>
      {label}
    </p>
  )
}

export function Chip({ children, onClick, active, ...rest }: { children: ReactNode; onClick?: () => void; active?: boolean } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...rest}
      className={`min-h-12 rounded-full border px-4 text-sm transition active:scale-95 ${
        active ? 'border-ink bg-ink text-bg' : 'border-line bg-card text-ink hover:border-ink/60'
      }`}
    >
      {children}
    </button>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex min-h-12 items-center gap-3 rounded-full px-2 text-sm text-ink">
      <span className={`relative h-6 w-10 shrink-0 rounded-full border transition ${checked ? 'border-ink bg-ink' : 'border-line bg-soft'}`}>
        <span className={`absolute top-1 h-4 w-4 rounded-full transition-all ${checked ? 'left-5 bg-bg' : 'left-1 bg-muted'}`} />
      </span>
      {label}
    </button>
  )
}

export const Icon = {
  chart: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M3 17l5-5 4 3 8-8" /><path d="M3 21h18" /></svg>
  ),
  check: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  ),
  x: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M6 6l12 12M18 6L6 18" /></svg>
  ),
  out: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M7 17L17 7M8 7h9v9" /></svg>
  ),
  undo: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></svg>
  ),
  percent: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M18 6L6 18" /><circle cx="7.5" cy="7.5" r="2.5" /><circle cx="16.5" cy="16.5" r="2.5" /></svg>
  ),
  sparkle: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z" /><path d="M18.5 15v5M16 17.5h5" /></svg>
  ),
  grid: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></svg>
  ),
  deck: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><rect x="6" y="3" width="12" height="16" rx="2.5" /><path d="M9 22h6" strokeLinecap="round" /></svg>
  ),
  trash: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13" /></svg>
  ),
  chevron: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M6 9l6 6 6-6" /></svg>
  ),
  back: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M15 6l-6 6 6 6" /></svg>
  ),
  sliders: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>
  ),
  arrow: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
  ),
  /* Marca oficial do WhatsApp (Simple Icons, viewBox 0 0 24 24, CC0). */
  whatsapp: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" /></svg>
  ),
  cart: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M3 4h2.2l2.1 10.2a1.5 1.5 0 001.5 1.2h8.1a1.5 1.5 0 001.4-1.1L20 8H6.2" /><circle cx="9.5" cy="19.5" r="1.3" /><circle cx="17" cy="19.5" r="1.3" /></svg>
  ),
  hand: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><rect x="4" y="6.5" width="10" height="14" rx="2" transform="rotate(-15 9 13.5)" /><rect x="7" y="5" width="10" height="14" rx="2" /><rect x="10" y="6.5" width="10" height="14" rx="2" transform="rotate(15 15 13.5)" /></svg>
  ),
  tag: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" /><circle cx="7.5" cy="7.5" r="1" fill="currentColor" /></svg>
  ),
  flame: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4.1 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z" /></svg>
  ),
  more: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={p.className ?? 'h-5 w-5'}><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
  ),
  discover: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-6 w-6'}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
  ),
  table: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-6 w-6'}><rect x="7.5" y="3.5" width="12" height="16" rx="2.5" /><path d="M4.5 8v10a2.5 2.5 0 002.5 2.5h8.5" /></svg>
  ),
  moon: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" /></svg>
  ),
  google: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M20 12.2c0-.6-.1-1.2-.2-1.7H12v3.3h4.5a3.9 3.9 0 01-1.7 2.5v2.1h2.7c1.6-1.5 2.5-3.7 2.5-6.2z" fill="currentColor" stroke="none" /><path d="M12 20.5c2.3 0 4.2-.8 5.5-2.1l-2.7-2.1c-.8.5-1.7.8-2.8.8-2.1 0-3.9-1.4-4.6-3.4H4.6v2.1A8.5 8.5 0 0012 20.5z" fill="currentColor" stroke="none" /><path d="M7.4 13.7a5.1 5.1 0 010-3.4V8.2H4.6a8.5 8.5 0 000 7.6z" fill="currentColor" stroke="none" /><path d="M12 6.9c1.2 0 2.2.4 3.1 1.2l2.3-2.3A8.2 8.2 0 0012 3.5 8.5 8.5 0 004.6 8.2l2.8 2.1C8.1 8.3 9.9 6.9 12 6.9z" fill="currentColor" stroke="none" /></svg>
  ),
  apple: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={p.className ?? 'h-5 w-5'}><path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.8-3.1-.8-1.6 0-3.1.9-3.9 2.4-1.7 2.9-.4 7.2 1.2 9.6.8 1.2 1.7 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8s1.8.8 3.1.8c1.3 0 2.1-1.2 2.9-2.3.9-1.3 1.3-2.6 1.3-2.7 0 0-2.5-1-2.7-4.2zM14.1 5.7c.6-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.4-.6.7-1.1 1.8-1 2.9 1.1.1 2.2-.5 2.8-1.3z" /></svg>
  ),
  share: (p: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={p.className ?? 'h-4 w-4'}><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6" /></svg>
  ),
}

/**
 * Cupom de 1 toque (padrão Pelando/Promobit: código à vista, toque copia). Pílula tracejada e compacta, em mono;
 * o toque copia, troca o texto por “✓ Copiado” por ~2 s e anuncia por leitor de tela. `data-nodrag` + stopPropagation
 * garantem que o toque nunca vira arrasto da carta nem do item do carrinho. Sem código, não existe.
 */
export function CouponChip({ code, className = '' }: { code?: string; className?: string }) {
  const [copied, setCopied] = useState<null | 'ok' | 'fail'>(null)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(null), 2000)
    return () => clearTimeout(t)
  }, [copied])
  if (!code) return null
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <button
      type="button"
      data-nodrag
      data-coupon={code}
      onPointerDown={stop}
      onClick={async (e) => {
        e.stopPropagation()
        e.preventDefault()
        setCopied((await copyText(code)) ? 'ok' : 'fail')
      }}
      aria-label={`Copiar cupom ${code}`}
      title="Toque para copiar o cupom"
      className={`group inline-flex min-h-11 max-w-full shrink-0 items-center ${className}`}
    >
      <span
        className={`inline-flex h-7 min-w-0 max-w-[11rem] items-center gap-1.5 rounded-lg border border-dashed px-2 text-xs leading-none transition active:scale-95 ${
          copied === 'ok' ? 'border-ink bg-ink text-bg' : 'border-ink/45 bg-soft text-ink group-hover:border-ink'
        }`}
      >
        {copied === 'ok' ? (
          <>
            <Icon.check className="h-3.5 w-3.5 shrink-0" />
            <span className="font-semibold">Copiado</span>
          </>
        ) : copied === 'fail' ? (
          <span className="truncate font-mono font-semibold tracking-wide">{code}</span>
        ) : (
          <>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted">
              <path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z" />
              <circle cx="7.5" cy="7.5" r="1.3" />
            </svg>
            <span className="truncate font-mono font-semibold tracking-wide">{code}</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted">
              <rect x="8" y="8" width="12" height="12" rx="2" />
              <path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" />
            </svg>
          </>
        )}
      </span>
      <span className="sr-only" aria-live="polite">
        {copied === 'ok' ? `Cupom ${code} copiado` : copied === 'fail' ? `Não deu para copiar. Cupom: ${code}` : ''}
      </span>
    </button>
  )
}
