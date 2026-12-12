/**
 * Histórico de preço por produto (#BFSB-44): tipos e a regra do selo.
 * O selo só existe quando a série é confiável; texto em PT-BR natural, só com o intervalo de datas.
 * O nome da fonte não vai ao cliente (#101); o servidor ainda sabe a fonte (chave de retirada por fonte).
 * Proibido aqui: “60 dias”, “preço real”, “desconto verificado”.
 */

/** Fonte de uma série numérica. `own` = coleta nossa (desde a data em que começamos), `zoom` = comparador Zoom. */
export type SeriesSource = 'zoom' | 'own' | 'kabum'
export type HistorySource = SeriesSource | 'keepa'
export const HISTORY_SOURCES: readonly HistorySource[] = ['zoom', 'own', 'kabum', 'keepa']

/** Série guardada no resumo (servidor): dias ISO (AAAA-MM-DD) e preço em reais. */
export type StoredSeries = { s: SeriesSource; d: string[]; p: number[] }

export type HistoryChip = { text: string; tone: 'good' | 'neutral' }

/** Como o cliente recebe. Sem série confiável, o campo não vem. */
export type PublicPriceHistory =
  | {
      kind: 'series'
      /** Chave interna (retirada por fonte); nunca vira texto visível. */
      source: SeriesSource
      from: string
      to: string
      days: number
      min: number
      max: number
      /** Preços em ordem cronológica (para a mini-linha). */
      points: number[]
      chip: HistoryChip | null
    }
  | { kind: 'keepa'; asin: string; chart: string }

/**
 * Só os campos do contrato público. O que foi montado antes (catálogo publicado com `sourceLabel`/`note`)
 * não leva o nome da fonte ao cliente (#101).
 */
export function toPublicHistory(h: PublicPriceHistory | null | undefined): PublicPriceHistory | undefined {
  if (!h) return undefined
  if (h.kind === 'keepa') return { kind: 'keepa', asin: h.asin, chart: h.chart }
  const { source, from, to, days, min, max, points, chip } = h
  return { kind: 'series', source, from, to, days, min, max, points, chip }
}

/** Uma série precisa cobrir 30 dias para dizer “em 30 dias”, e ter ao menos 14 para qualquer selo. */
export const FULL_WINDOW_DAYS = 30
export const MIN_DAYS_FOR_CHIP = 14
/** Série cujo último ponto tem mais de 2 dias não fala do preço de hoje. */
export const MAX_STALE_DAYS = 2
/** Diferença mínima para dizer “já esteve mais barato” (evita centavos). */
const CHEAPER_MIN_GAP = 0.03

const DAY_MS = 86_400_000
const dayNum = (iso: string) => Math.floor(Date.parse(iso + 'T12:00:00Z') / DAY_MS)
export const isoDay = (t: number | Date = Date.now()) => new Date(t).toISOString().slice(0, 10)

const brl = (v: number) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })
export const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

/** Série limpa: ordenada, sem preço inválido, só os últimos `keepDays`. */
export function cleanSeries(series: StoredSeries, today: string, keepDays = 45): { d: string[]; p: number[] } {
  const t = dayNum(today)
  const pairs = series.d
    .map((d, i) => [d, series.p[i]] as const)
    .filter(([d, p]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(p) && p > 0 && t - dayNum(d) < keepDays && dayNum(d) <= t)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
  return { d: pairs.map((x) => x[0]), p: pairs.map((x) => x[1]) }
}

/**
 * Regra do selo, com o preço da oferta de agora:
 *  - série cobre ≥ 30 dias e preço ≤ mínimo dos últimos 30 → “Menor preço em 30 dias”;
 *  - série de 14 a 29 dias e preço abaixo do mínimo dela → “Abaixo do menor preço dos últimos N dias”;
 *  - preço parado ≥ 14 dias e oferta igual → “Preço igual há N dias”;
 *  - série cobre ≥ 30 dias e o mínimo foi ≥ 3% menor → “Já esteve R$ X mais barato”;
 *  - qualquer outra coisa (série curta, velha, dúvida) → sem selo.
 */
export function historyChip(series: { d: string[]; p: number[] }, price: number, today: string): HistoryChip | null {
  if (!(price > 0) || series.d.length < 2) return null
  const t = dayNum(today)
  const last = dayNum(series.d[series.d.length - 1])
  if (t - last > MAX_STALE_DAYS) return null
  const days = last - dayNum(series.d[0]) + 1
  if (days < MIN_DAYS_FOR_CHIP) return null
  const cents = (v: number) => Math.round(v * 100)
  if (days >= FULL_WINDOW_DAYS) {
    const window = series.p.filter((_, i) => last - dayNum(series.d[i]) < FULL_WINDOW_DAYS)
    const min30 = Math.min(...window)
    if (cents(price) <= cents(min30)) return { text: 'Menor preço em 30 dias', tone: 'good' }
    const max30 = Math.max(...window)
    if (cents(min30) === cents(max30) && cents(price) === cents(min30)) return { text: `Preço igual há ${days} dias`, tone: 'neutral' }
    if (price - min30 >= CHEAPER_MIN_GAP * price) return { text: `Já esteve ${brl(Math.round((price - min30) * 100) / 100)} mais barato`, tone: 'neutral' }
    return null
  }
  const min = Math.min(...series.p)
  const max = Math.max(...series.p)
  if (cents(price) < cents(min)) return { text: `Abaixo do menor preço dos últimos ${days} dias`, tone: 'good' }
  if (cents(min) === cents(max) && cents(price) === cents(min)) return { text: `Preço igual há ${days} dias`, tone: 'neutral' }
  return null
}

/** Monta o que o cliente recebe a partir de uma série guardada. `null` = sem dado confiável para mostrar. */
export function publicSeries(stored: StoredSeries, price: number, today: string): PublicPriceHistory | null {
  const s = cleanSeries(stored, today)
  if (s.d.length < 2) return null
  const from = s.d[0]
  const to = s.d[s.d.length - 1]
  const days = dayNum(to) - dayNum(from) + 1
  if (days < MIN_DAYS_FOR_CHIP || dayNum(today) - dayNum(to) > MAX_STALE_DAYS) return null
  return {
    kind: 'series',
    source: stored.s,
    from,
    to,
    days,
    min: Math.min(...s.p),
    max: Math.max(...s.p),
    points: s.p.map((v) => Math.round(v * 100) / 100),
    chip: historyChip(s, price, today),
  }
}

/** Gráfico público da Keepa (Amazon BR): só a imagem, nunca um número nosso em cima dela. */
export const keepaChartUrl = (asin: string) =>
  `https://graph.keepa.com/pricehistory.png?asin=${encodeURIComponent(asin)}&domain=com.br&salesrank=0&range=90&width=500&height=200&title=0&legend=0`

export function amazonAsin(url: string): string | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)amazon\.com\.br$/i.test(u.hostname)) return null
    const m = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?]|$)/i.exec(u.pathname + '/')
    return m ? m[1].toUpperCase() : null
  } catch {
    return null
  }
}

export function kabumId(url: string): string | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)kabum\.com\.br$/i.test(u.hostname)) return null
    return /^\/produto\/(\d{3,})/.exec(u.pathname)?.[1] ?? null
  } catch {
    return null
  }
}
