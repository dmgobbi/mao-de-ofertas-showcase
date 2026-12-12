import { anchorPct } from '../../shared/anchor'
import { publicSeries, type PublicPriceHistory } from '../../shared/priceHistory'
import type { CatalogLimits } from './limits'

/**
 * Degraus do catálogo (decididos a partir da linha do D1, sem rede):
 *  - A: série própria com ≥ 14 dias (regra do selo de histórico) que sustenta o "de" (ele foi preço praticado) ou
 *       mostra uma queda de ≥ 5 %. Ganha o selo de histórico.
 *  - B: sem série madura, mas o "de" passa na âncora E existe um sinal independente: campanha da própria loja com
 *       data (offer), página de ofertas da Amazon, vendedor da própria loja, campanha da VTEX ou queda já vista na
 *       nossa série curta. À vista/Pix sozinho NÃO é sinal.
 *  - C: o resto (score = NULL; nunca aparece). Série madura que NÃO sustenta o "de" também cai aqui.
 */
export type Tier = 'A' | 'B' | 'C'

/** Bits do campo `sig`: sinais independentes que o coletor observou. */
export const SIG = { OFFER: 1, DEALS_PAGE: 2, OWN_SELLER: 4, CLUSTER: 8 } as const

export type Hist = Array<[string, number]>

export type CatalogRow = {
  product_key: string
  src: 'kabum' | 'vtex' | 'amazon'
  store: string
  title: string
  url: string
  image: string | null
  brand: string | null
  ean: string | null
  price: number
  list_price: number | null
  list_src: 'store' | 'pix' | null
  ends_at: number | null
  sig: number
  hist: string | null
  first_day: string
  seen_day: string
  changed_day: string
  tier: Tier
  score: number | null
}

export const MIN_PRICE = 15
export const B_MAX_PCT = 60

/** Ordem na Mesa: descontos plausíveis (até ~40 %) sobem; acima disso o "de" é cada vez mais suspeito e desce. */
export const bRank = (pct: number) => (pct <= 40 ? pct : Math.max(0, 40 - (pct - 40) * 1.2))
const A_BASE = 20_000
const DAY_MS = 86_400_000
const dayNum = (iso: string) => Math.floor(Date.parse(iso + 'T12:00:00Z') / DAY_MS)
const isoOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10)

export function parseHist(raw: string | null | undefined): Hist {
  if (!raw) return []
  try {
    const v = JSON.parse(raw)
    if (!Array.isArray(v)) return []
    return v.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && Number.isFinite(e[1]) && e[1] > 0)
  } catch {
    return []
  }
}

/** Corta o que passou da janela, mantendo o último evento anterior a ela (o preço no 1º dia da janela). */
export function pruneHist(hist: Hist, today: string, histDays: number): Hist {
  const t = dayNum(today)
  const firstIn = hist.findIndex(([d]) => t - dayNum(d) < histDays)
  return firstIn > 0 ? hist.slice(firstIn - 1) : hist
}

/** Junta dois históricos de eventos; no mesmo dia vale o `primary` (nossa coleta). Eventos repetidos são colapsados. */
export function mergeHist(primary: Hist, external: Hist, today: string, histDays: number): Hist {
  const byDay = new Map<string, number>()
  for (const [d, c] of external) byDay.set(d, c)
  for (const [d, c] of primary) byDay.set(d, c)
  const days = [...byDay.keys()].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && dayNum(d) <= dayNum(today)).sort()
  const out: Hist = []
  for (const d of days) {
    const c = byDay.get(d)!
    if (!out.length || out[out.length - 1][1] !== c) out.push([d, c])
  }
  return pruneHist(out, today, histDays)
}

/** Acrescenta o evento de preço (só se mudou em relação ao último) e corta o que passou da janela. */
export function pushHist(hist: Hist, day: string, cents: number, histDays: number): Hist {
  const out = hist.slice()
  const last = out[out.length - 1]
  if (!last || last[1] !== cents) {
    if (last && last[0] === day) last[1] = cents
    else out.push([day, cents])
  }
  return pruneHist(out, day, histDays)
}

/** Eventos → um ponto por dia até `seenDay` (preço em reais), para as funções de `shared/priceHistory`. */
export function expandHist(hist: Hist, seenDay: string, today: string, histDays: number): { d: string[]; p: number[] } {
  if (!hist.length) return { d: [], p: [] }
  const end = Math.min(dayNum(seenDay), dayNum(today))
  const start = Math.max(dayNum(hist[0][0]), end - histDays + 1)
  const d: string[] = []
  const p: number[] = []
  let i = 0
  for (let n = start; n <= end; n++) {
    while (i + 1 < hist.length && dayNum(hist[i + 1][0]) <= n) i++
    d.push(isoOf(n))
    p.push(hist[i][1] / 100)
  }
  return { d, p }
}

const cents = (v: number) => Math.round(v * 100)
const fnv = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export type Verdict = {
  tier: Tier
  score: number | null
  /** Percentual exibido (âncora ou queda própria). */
  pct: number | null
  /** "de" exibido, em reais. */
  was: number | null
  ph: PublicPriceHistory | null
}

const C: Verdict = { tier: 'C', score: null, pct: null, was: null, ph: null }

export function evaluate(
  r: Pick<CatalogRow, 'product_key' | 'price' | 'list_price' | 'ends_at' | 'sig' | 'hist' | 'seen_day' | 'src'>,
  today: string,
  limits: Pick<CatalogLimits, 'histDays' | 'touchDays'>,
  now = Date.now(),
): Verdict {
  const price = r.price / 100
  if (!(price >= MIN_PRICE)) return C
  const was = r.list_price ? r.list_price / 100 : null
  const hist = parseHist(r.hist)
  // Linha parada só é "tocada" a cada `touchDays`: o preço vale até o próximo toque (o coletor viu igual nas execuções
  // entre um toque e outro). Sem coletor, a linha envelhece e o publicador a deixa de fora.
  const end = isoOf(Math.min(dayNum(today), dayNum(r.seen_day) + limits.touchDays))
  const series = expandHist(hist, end, today, limits.histDays)
  const pub = publicSeries({ s: 'own', d: series.d, p: series.p }, price, today)
  const anchor = anchorPct({ price, originalPrice: was })
  const jitter = fnv(r.product_key) % 400
  const bonus = Math.min(600, Math.round(Math.sqrt(price) * 10))

  if (pub && pub.kind === 'series') {
    // Série própria curta (14 a 29 dias) já inclui o preço de hoje, então `historyChip` não dispara; se o preço de agora
    // é o menor que vimos, dizemos exatamente isso.
    if (!pub.chip && cents(price) <= cents(pub.min)) pub.chip = { text: `Menor preço em ${pub.days} dias`, tone: 'good' }
    const maxSeen = pub.max
    if (anchor !== null && was !== null && was <= maxSeen * 1.1) {
      return { tier: 'A', score: A_BASE + anchor * 100 + bonus + jitter, pct: anchor, was, ph: pub }
    }
    const drop = Math.round((1 - price / maxSeen) * 100)
    if (maxSeen <= 3 * price && drop >= 5 && drop <= 85) {
      return { tier: 'A', score: A_BASE + drop * 100 + bonus + jitter, pct: drop, was: maxSeen, ph: pub }
    }
    return C
  }

  if (anchor === null || anchor > B_MAX_PCT || was === null) return C
  const prior = hist.slice(0, -1).map((e) => e[1] / 100)
  const ownDrop = prior.length > 0 && Math.max(...prior) >= price * 1.05
  const risen = prior.length > 0 && price >= Math.min(...prior) * 1.1
  if (risen) return C
  const campaign = r.ends_at !== null && r.ends_at > now
  if (!(r.sig > 0 || ownDrop || campaign)) return C
  return { tier: 'B', score: bRank(anchor) * 100 + bonus + jitter, pct: anchor, was, ph: null }
}
