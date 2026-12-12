import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { PublicDeal } from '../../shared/types'
import type { PublicPriceHistory } from '../../shared/priceHistory'
import { shortDate } from '../../shared/priceHistory'
import { money } from '../lib/format'
import { savedLabel } from './DealPrice'
import { useSheetHistory } from '../lib/useSheetHistory'
import { Icon } from './ui'

type Series = Extract<PublicPriceHistory, { kind: 'series' }>

function median(points: number[]): number {
  const s = [...points].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

function rangeLabel(history: PublicPriceHistory): string {
  if (history.kind === 'series') {
    const dates = `${shortDate(history.from)}–${shortDate(history.to)}`
    return history.days ? `${dates} · ${history.days} dias` : dates
  }
  return 'Últimos 90 dias'
}

/** Gráfico em degraus, mínimo marcado, ponto do preço atual. Sem nome de fonte. */
function HistoryChart({ series, current }: { series: Series; current: number }) {
  const w = 320
  const h = 160
  const padX = 8
  const padY = 16
  const min = series.min
  const max = series.max
  const span = max - min || 1
  const n = series.points.length
  const xAt = (i: number) => padX + (n <= 1 ? (w - padX * 2) / 2 : (i / (n - 1)) * (w - padX * 2))
  const yAt = (p: number) => padY + (1 - (p - min) / span) * (h - padY * 2)
  const steps: string[] = []
  series.points.forEach((p, i) => {
    const x = xAt(i)
    const y = yAt(p)
    if (i === 0) steps.push(`M${x.toFixed(1)} ${y.toFixed(1)}`)
    else {
      steps.push(`L${x.toFixed(1)} ${yAt(series.points[i - 1]!).toFixed(1)}`)
      steps.push(`L${x.toFixed(1)} ${y.toFixed(1)}`)
    }
  })
  const lastX = xAt(n - 1)
  const area = `${steps.join(' ')} L${lastX.toFixed(1)} ${(h - padY / 2).toFixed(1)} L${xAt(0).toFixed(1)} ${(h - padY / 2).toFixed(1)} Z`
  const minIdx = series.points.lastIndexOf(min)
  const cy = yAt(Math.min(max, Math.max(min, current)))
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Preço entre ${money(min)} e ${money(max)}`} className="h-44 w-full overflow-visible text-ink">
      <path d={area} fill="currentColor" className="opacity-10 motion-safe:transition-opacity" />
      <path d={steps.join(' ')} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      {minIdx >= 0 && (
        <circle cx={xAt(minIdx)} cy={yAt(min)} r={4} fill="currentColor" />
      )}
      <circle cx={lastX} cy={cy} r={5} fill="var(--accent, currentColor)" stroke="var(--bg, #fff)" strokeWidth={2} />
    </svg>
  )
}

export function PriceHistorySheet({
  deal,
  history,
  open,
  onClose,
}: {
  deal: PublicDeal
  history?: PublicPriceHistory
  open: boolean
  onClose: () => void
}) {
  const close = useSheetHistory(open, onClose, `history:${deal.id}`)
  const startY = useRef<number | null>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    panel.current?.querySelector<HTMLElement>('button')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [open, close])

  if (!open || !history) return null

  const series = history.kind === 'series' ? history : null
  const typical = series && series.points.length ? median(series.points) : null
  const vsTypical = typical !== null && typical > deal.price ? typical - deal.price : 0
  const savedText = vsTypical > 0 ? savedLabel(vsTypical) : null
  const atMin = series != null && deal.price <= series.min + 0.009

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    startY.current = e.clientY
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const y0 = startY.current
    startY.current = null
    if (y0 == null) return
    if (e.clientY - y0 > 56) close()
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button type="button" aria-label="Fechar" tabIndex={-1} onClick={close} className="anim-fade absolute inset-0 cursor-default bg-black/40 backdrop-blur-sm" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Histórico de preço"
        data-nodrag
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { startY.current = null }}
        className="anim-slide-up relative m-3 mb-[max(0.75rem,env(safe-area-inset-bottom))] flex max-h-[min(36rem,calc(100dvh-1.5rem))] w-full max-w-lg flex-col overflow-y-auto rounded-2xl border border-line bg-card p-5 shadow-card"
      >
        <div className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-line sm:hidden" aria-hidden />
        <button type="button" onClick={close} aria-label="Fechar" className="absolute right-2 top-2 grid h-12 w-12 place-items-center rounded-full text-muted transition hover:text-ink focus-visible:outline-2 focus-visible:outline-ink active:scale-95">
          <Icon.x className="h-4 w-4" />
        </button>
        <p className="pr-10 text-lg font-semibold tracking-tight">Histórico de preço</p>
        <p className="mt-0.5 text-sm text-muted">{rangeLabel(history)}</p>

        {series ? (
          <div className="mt-4 rounded-2xl border border-line px-3 py-3">
            <HistoryChart series={series} current={deal.price} />
          </div>
        ) : history.kind === 'keepa' ? (
          <div data-history-chart-img className="mt-4 overflow-hidden rounded-2xl border border-line bg-white">
            <img
              src={history.chart}
              alt="Gráfico do histórico de preço deste produto nos últimos 90 dias"
              width={500}
              height={200}
              className="block h-auto w-full"
            />
          </div>
        ) : null}

        <dl className={`mt-4 grid gap-2 text-center ${series ? 'grid-cols-3' : 'grid-cols-1'}`}>
          <div className="rounded-xl bg-soft px-2 py-3">
            <dt className="text-xs text-muted">Agora</dt>
            <dd className="mt-1 whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums tracking-tight min-[380px]:text-sm min-[430px]:text-base">{money(deal.price)}</dd>
          </div>
          {series && typical != null && (
            <>
              <div className="rounded-xl bg-soft px-2 py-3">
                <dt className="text-xs text-muted">Típico</dt>
                <dd className="mt-1 whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums tracking-tight min-[380px]:text-sm min-[430px]:text-base">{money(typical)}</dd>
              </div>
              <div className="rounded-xl bg-soft px-2 py-3">
                <dt className="text-xs text-muted">Menor</dt>
                <dd className="mt-1 whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums tracking-tight min-[380px]:text-sm min-[430px]:text-base">{money(series.min)}</dd>
              </div>
            </>
          )}
        </dl>

        {atMin ? (
          <p className="mt-4 text-base font-semibold tracking-tight">No menor preço do período.</p>
        ) : savedText ? (
          <p className="mt-4 text-base font-semibold tracking-tight text-accent">{savedText} que o preço típico.</p>
        ) : series ? (
          <p className="mt-4 text-sm text-muted">Maior no período: {money(series.max)}.</p>
        ) : (
          <p className="mt-4 text-sm text-muted">Aqui só temos o gráfico dos últimos 90 dias, sem o preço típico deste produto.</p>
        )}
        <p className="mt-2 text-xs leading-snug text-muted">Confira o preço final na loja.</p>
      </div>
    </div>,
    document.body,
  )
}
