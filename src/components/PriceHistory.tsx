import { useId, useState } from 'react'
import type { PublicPriceHistory } from '../../shared/priceHistory'
import { shortDate } from '../../shared/priceHistory'
import { money } from '../lib/format'
import { Icon } from './ui'

type Series = Extract<PublicPriceHistory, { kind: 'series' }>

/** Mini-linha do selo: sem eixo, sem cor de destaque (o vermelho é só do desconto). Da esquerda (mais antigo) para a direita (hoje). */
function Sparkline({ points, className, strokeWidth = 1.5 }: { points: number[]; className?: string; strokeWidth?: number }) {
  const w = 100
  const h = 32
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const xy = points.map((p, i) => [points.length === 1 ? w : (i / (points.length - 1)) * w, max === min ? h / 2 : 2 + (1 - (p - min) / span) * (h - 4)] as const)
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden className={`overflow-visible ${className ?? ''}`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={strokeWidth} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Geometria do gráfico em % (0–100) — pura, para o SVG esticar sem distorcer o traço e o texto ficar em HTML.
 * Cada ponto é um dia de preço: o degrau do dia i ocupa [i/n, (i+1)/n], então o último preço chega até a borda direita.
 */
export function stepChart(points: number[]) {
  const n = points.length
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min
  const y = (p: number) => (span ? (1 - (p - min) / span) * 100 : 50)
  const x = (i: number) => (i / n) * 100
  const f = (v: number) => +v.toFixed(2)
  let line = `M0 ${f(y(points[0]))}`
  points.forEach((p, i) => {
    if (i) line += ` V${f(y(p))}`
    line += ` H${f(x(i + 1))}`
  })
  const area = `${line} V100 H0 Z`
  // O mínimo destacado é o mais recente (o que interessa para “já esteve mais barato”); o máximo, o primeiro.
  const minAt = points.lastIndexOf(min)
  const maxAt = points.indexOf(max)
  return { line, area, flat: !span, min: { x: f(x(minAt + 0.5)), y: f(y(min)), value: min }, max: { x: f(x(maxAt + 0.5)), y: f(y(max)), value: max } }
}

/** Rótulo que acompanha um ponto sem sair do quadro: `left: x%` + `translateX(-x%)` prende a ponta nas bordas. */
const pin = (x: number) => ({ left: `${x}%`, transform: `translateX(-${x}%)` })

/**
 * Gráfico nosso (série própria, do comparador ou da loja — o cliente não sabe qual): linha em degraus, área suave,
 * mínimo destacado, rótulos de menor e maior preço e as datas de início e fim. Cor só de tinta (claro/escuro pelo tema).
 * Sem animação: nada a explicar aqui, e `prefers-reduced-motion` fica respeitado por construção.
 */
function HistoryChart({ history }: { history: Series }) {
  const g = stepChart(history.points)
  const summary = g.flat
    ? `Preço de ${money(g.min.value)} de ${shortDate(history.from)} a ${shortDate(history.to)}, sem variação.`
    : `Preço entre ${money(g.min.value)} e ${money(g.max.value)} de ${shortDate(history.from)} a ${shortDate(history.to)}.`
  return (
    <figure data-history-chart role="img" aria-label={summary} className="flex min-h-0 flex-1 flex-col rounded-xl border border-line px-3 pt-2 pb-1.5 text-ink">
      {/* Faixas de 24px em cima (maior) e embaixo (menor) guardam os rótulos (16px) e o ponto do mínimo fora da linha. */}
      <div className="relative min-h-0 flex-1" aria-hidden>
        {!g.flat && (
          <span data-chart-max className="absolute top-0 whitespace-nowrap text-[11px] leading-4 text-muted tabular-nums" style={pin(g.max.x)}>
            Maior {money(g.max.value)}
          </span>
        )}
        <div className="absolute inset-x-0 top-6 bottom-6">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <path d={g.area} fill="currentColor" fillOpacity={0.07} />
            <path d={g.line} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          <span
            data-chart-min-dot
            className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-ink"
            style={{ left: `${g.min.x}%`, top: `${g.min.y}%` }}
          />
        </div>
        <span data-chart-min className="absolute bottom-0 whitespace-nowrap text-[11px] font-semibold leading-4 tabular-nums" style={pin(g.min.x)}>
          {g.flat ? money(g.min.value) : `Menor ${money(g.min.value)}`}
        </span>
      </div>
      <div aria-hidden className="mt-1 flex justify-between border-t border-line pt-1 text-[11px] leading-4 text-muted tabular-nums">
        <span>{shortDate(history.from)}</span>
        <span>{shortDate(history.to)}</span>
      </div>
    </figure>
  )
}

/**
 * Gráfico público de terceiros (Amazon, sem série nossa). A URL pede `title=0&legend=0`: sem o título do produto, sem a
 * legenda com os nomes das fontes e sem a marca, então a imagem inteira cabe no quadro e não há corte.
 */
export function ChartImage({ src, className = '' }: { src: string; className?: string }) {
  return (
    <div className={`flex min-h-0 flex-1 flex-col justify-center ${className}`}>
      <div data-history-chart-img className="overflow-hidden rounded-xl border border-line bg-white">
        <img
          src={src}
          alt="Gráfico do histórico de preço deste produto nos últimos 90 dias"
          width={500}
          height={200}
          loading="lazy"
          className="block h-auto w-full"
        />
      </div>
    </div>
  )
}

const range = (h: Series) => `${shortDate(h.from)}–${shortDate(h.to)}`
const period = (h: PublicPriceHistory) => (h.kind === 'series' ? `${range(h)} · ${h.days} dias` : 'Últimos 90 dias')

/** Painel sobre a foto: gráfico, período e o aviso de sempre. Sem nome de fonte (#101). */
function Panel({ history, onClose, titleId }: { history: PublicPriceHistory; onClose: () => void; titleId: string }) {
  return (
    <div
      data-nodrag
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="absolute inset-0 z-30 flex flex-col gap-2 bg-card p-4"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p id={titleId} className="text-sm font-semibold tracking-tight">Histórico de preço</p>
          <p className="text-xs text-muted tabular-nums">{period(history)}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          autoFocus
          aria-label="Fechar histórico de preço"
          className="-mr-1.5 -mt-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-ink"
        >
          <Icon.x className="h-4 w-4" />
        </button>
      </div>
      {history.kind === 'series' ? <HistoryChart history={history} /> : <ChartImage src={history.chart} />}
      <p className="text-xs leading-snug text-muted">Confira o preço final na loja.</p>
    </div>
  )
}


/** Gráfico e extremos, sem o painel sobre a foto — usado na folha de detalhes. */
export function PriceHistoryBody({ history }: { history?: PublicPriceHistory }) {
  if (!history) return null
  const series = history.kind === 'series' ? history : null
  if (series && !series.chip) return null
  return (
    <div className="mt-3 flex flex-col gap-2">
      <p className="text-sm font-semibold tracking-tight">Histórico de preço</p>
      <p className="text-xs text-muted">
        {history.kind === 'series' ? `${range(history)} · ${history.days} dias` : 'Últimos 90 dias'}
      </p>
      {history.kind === 'series' ? (
        <>
          <div className="flex h-24 items-center rounded-xl border border-line px-3 py-3 text-ink">
            <Sparkline points={history.points} className="h-full w-full" strokeWidth={2} />
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-soft px-2.5 py-1.5">
              <dt className="text-muted">Menor no período</dt>
              <dd className="font-mono text-sm font-semibold tabular-nums">{money(history.min)}</dd>
            </div>
            <div className="rounded-lg bg-soft px-2.5 py-1.5">
              <dt className="text-muted">Maior no período</dt>
              <dd className="font-mono text-sm font-semibold tabular-nums">{money(history.max)}</dd>
            </div>
          </dl>
        </>
      ) : (
        <ChartImage src={history.chart} className="flex-none" />
      )}
    </div>
  )
}

/**
 * Selo do histórico sob o preço: frase curta + mini-linha + intervalo. Toque abre o painel sobre a foto.
 * Só existe quando o servidor mandou uma série confiável (ou o gráfico de terceiros) — sem dado seguro, o card não diz nada.
 */
export function PriceHistoryLine({ history, interactive = true, onOpen }: { history?: PublicPriceHistory; interactive?: boolean; onOpen?: () => void }) {
  const [open, setOpen] = useState(false)
  const titleId = useId()
  if (!history) return null
  const series = history.kind === 'series' ? history : null
  if (series && !series.chip) return null
  const label = series ? series.chip!.text : 'Histórico de preço'
  const dates = series ? range(series) : '90 dias'
  // Uma linha de 24px que quebra para uma 2ª linha escondida: o selo nunca é cortado; o intervalo aparece se couber
  // (está sempre no painel e no aria-label). Sem medição em JS, sem reticências.
  const content = (
    <>
      {series ? <Sparkline points={series.points} className="h-6 w-7 shrink-0 py-[5px] text-ink" /> : <Icon.chart className="h-6 w-3.5 shrink-0" />}
      <span className={`h-6 shrink-0 whitespace-nowrap text-ink ${series?.chip?.tone === 'good' ? 'font-semibold' : 'font-medium'}`}>{label}</span>
      <span className="h-6 shrink-0 whitespace-nowrap text-muted tabular-nums">· {dates}</span>
    </>
  )
  const row = 'flex h-6 flex-wrap items-center gap-x-1.5 overflow-hidden text-xs leading-6'
  if (!interactive) return <p className={`mt-0.5 min-w-0 ${row}`}>{content}</p>
  return (
    <>
      <div className="mt-0.5 min-w-0">
        <button
          type="button"
          data-nodrag
          data-price-history
          onClick={(e) => {
            e.stopPropagation()
            if (onOpen) onOpen()
            else setOpen(true)
          }}
          aria-expanded={open}
          aria-label={`${label}. Período: ${series ? `${range(series)}, ${series.days} dias` : 'últimos 90 dias'}. Ver histórico de preço`}
          className={`relative z-20 -mx-1 max-w-[calc(100%+0.5rem)] rounded-md px-1 text-left transition hover:bg-soft focus-visible:outline-2 focus-visible:outline-ink ${row}`}
        >
          {content}
        </button>
      </div>
      {/* O painel se posiciona pelo card inteiro (o bloco de texto não é posicionado). */}
      {open && !onOpen && <Panel history={history} onClose={() => setOpen(false)} titleId={titleId} />}
    </>
  )
}
