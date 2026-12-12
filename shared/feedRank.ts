import { anchorPct, heroEligible } from './anchor'
import { discountOf } from './discount'
import type { PublicDeal } from './types'

/**
 * Ordem do deck "Em alta" (Home e Mesa), pura e sem rede.
 *
 * Nota de qualidade `q` (0–100) por oferta:
 *  - desconto de verdade, medido contra o histórico de preço quando existe (série ≥ 14 dias): o "De R$ X" que a loja nunca
 *    praticou (acima de 30% do maior preço visto) ou um preço acima do normal da série tira a carta do deck;
 *  - sem série, o desconto declarado vale menos (descontos acima de ~40% pesam cada vez menos, porque o "de" fica suspeito);
 *  - frescor: campanha que já acabou sai, a que acaba logo ganha um pouco, e a postagem recente também;
 *  - sinais da comunidade (segurar, ir à loja, calor) entram de leve.
 * Depois, a seleção respeita a variedade de lojas: nenhuma loja passa de ~35% das primeiras 20 cartas.
 * O servidor entrega a ordem e o `q`; o aparelho sorteia a ordem DENTRO de cada faixa de `q` (ver {@link varyWithinBands}).
 */

export const STORE_SHARE_MAX = 0.35
export const FIRST_WINDOW = 20
/** Menos que isto de ofertas boas e as descartadas voltam ao fim do deck, em vez de esvaziá-lo. */
export const MIN_KEEP = 12
export const BAND_WIDTH = 10

export type Verdict = 'verified' | 'claimed' | 'none' | 'inflated' | 'expired'
export type Quality = { q: number; verdict: Verdict; /** desconto real contra a série, em %, quando houve série */ real?: number }

type RankDeal = Pick<PublicDeal, 'id' | 'title' | 'price' | 'store' | 'imageUrl'> &
  Partial<Pick<PublicDeal, 'originalPrice' | 'discountPercentage' | 'couponCode' | 'couponDiscountAmount' | 'priceHistory' | 'catalog' | 'postedAt' | 'signals' | 'temperature' | 'digital' | 'q'>>

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const medianOf = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Desconto declarado que ainda é crível: sobe até 40%; acima disso o "de" é cada vez mais suspeito e a nota cai. */
export const plausiblePct = (pct: number) => (pct <= 40 ? pct : Math.max(0, 40 - (pct - 40) * 1.2))

export function qualityOf(d: RankDeal, now: number): Quality {
  const endsAt = d.catalog?.endsAt
  if (endsAt && endsAt < now) return { q: 0, verdict: 'expired' }

  const claimed = discountOf({ ...d, discountPercentage: d.discountPercentage ?? null } as Parameters<typeof discountOf>[0])
  const ph = d.priceHistory
  const series = ph && ph.kind === 'series' && ph.points.length >= 2 ? ph : null
  let effective = 0
  let verdict: Verdict = claimed > 0 ? 'claimed' : 'none'
  let real: number | undefined
  let bonus = 0

  if (series) {
    const typical = medianOf(series.points)
    real = Math.round((1 - d.price / typical) * 100)
    const was = d.originalPrice ?? 0
    const fakeFrom = was > 0 && was > series.max * 1.3
    if (d.price > typical * 1.03 || (fakeFrom && real < 10)) return { q: 4, verdict: 'inflated', real }
    verdict = real >= 5 ? 'verified' : verdict
    // Série que confirma a queda vale o que ela mostra (limitado ao declarado); o selo "menor preço" pesa a mais.
    effective = real >= 5 ? Math.min(real, claimed > 0 ? claimed : real) : plausiblePct(claimed) * 0.7
    if (series.chip?.tone === 'good') bonus += 6
  } else if (d.priceHistory?.kind === 'keepa') {
    effective = plausiblePct(claimed) * 0.95
    bonus += 3
  } else if (d.catalog?.tier === 'A') {
    effective = plausiblePct(claimed) * 0.95
    bonus += 5
  } else {
    effective = plausiblePct(claimed) * 0.8
  }

  let q = (clamp(effective, 0, 60) / 60) * 70 + bonus

  // Frescor.
  if (endsAt) {
    const left = endsAt - now
    if (left < 36 * 3_600_000) q += 6
  }
  const posted = d.postedAt ? Date.parse(d.postedAt) : NaN
  if (Number.isFinite(posted)) q += 8 * Math.pow(2, -Math.max(0, now - posted) / 3_600_000 / 36)

  // Sinais da comunidade, de leve.
  q += clamp(((d.signals?.h ?? 0) + (d.signals?.c ?? 0)) * 20, 0, 6)
  if (d.temperature && d.temperature > 0) q += clamp(Math.log1p(d.temperature) / Math.log1p(2000), 0, 1) * 6

  // Digital (assinatura/vale) nunca lidera.
  if (d.digital) q = Math.max(0, q * 0.55 - 15)
  return { q: Math.round(clamp(q, 0, 100) * 10) / 10, verdict, real }
}

const storeKey = (d: Pick<RankDeal, 'store'>) => d.store.brand ?? d.store.slug

/** Teto por loja na posição p (0-based): ~35% do que já foi entregue, e nunca menos de 2. */
const cap = (p: number) => Math.max(2, Math.ceil(STORE_SHARE_MAX * (p + 1)))

/**
 * Escolhe a ordem final a partir da lista já ordenada por `q`: a melhor que cabe no teto da loja e não repete a loja da carta anterior;
 * se nada cabe, relaxa primeiro a vizinhança, depois o teto. Estável: nunca inventa ordem fora da nota.
 */
export const ADJACENT_TOLERANCE = 8

export function spreadByQuality<T extends RankDeal>(sorted: readonly T[]): T[] {
  const left = [...sorted]
  const out: T[] = []
  const count = new Map<string, number>()
  while (left.length) {
    const p = out.length
    const prev = p ? storeKey(out[p - 1]) : null
    const fits = (d: T) => (count.get(storeKey(d)) ?? 0) < cap(p)
    const first = left.findIndex(fits)
    let i = first
    if (first !== -1 && storeKey(left[first]) === prev) {
      // Loja vizinha só é trocada por outra de nota parecida: a variedade não rebaixa o topo.
      const alt = left.findIndex((d) => fits(d) && storeKey(d) !== prev && (!d.digital || left[first].digital))
      const gap = alt === -1 ? Infinity : (left[first].q ?? 0) - (left[alt].q ?? 0)
      if (alt !== -1 && (!Number.isFinite(gap) || gap <= ADJACENT_TOLERANCE)) i = alt
    }
    if (i === -1) i = 0
    const [next] = left.splice(i, 1)
    out.push(next)
    count.set(storeKey(next), (count.get(storeKey(next)) ?? 0) + 1)
  }
  return out
}

export type Ranked<T> = { deals: Array<T & { q: number }>; dropped: Array<{ id: string; verdict: Verdict; real?: number }> }

/** Ordena o deck "Em alta": descarta fake/expirada (se sobrar o bastante), ordena por `q`, espalha as lojas e abre com um destaque de verdade. */
export function rankHottest<T extends RankDeal>(deals: readonly T[], now = Date.now()): Ranked<T> {
  const scored = deals.map((d, i) => ({ d, i, ...qualityOf(d, now) }))
  const good = scored.filter((s) => s.verdict !== 'inflated' && s.verdict !== 'expired')
  const bad = scored.filter((s) => s.verdict === 'inflated' || s.verdict === 'expired')
  const keepBad = good.length < MIN_KEEP ? bad.filter((s) => s.verdict === 'inflated') : []
  const dropped = bad.filter((s) => !keepBad.includes(s)).map((s) => ({ id: s.d.id, verdict: s.verdict, real: s.real }))
  const byQ = [...good, ...keepBad].sort((a, b) => b.q - a.q || a.i - b.i)
  const withQ = byQ.map((s) => ({ ...s.d, q: s.q }))
  const spread = spreadByQuality(withQ)
  // 1ª carta: o primeiro destaque de verdade entre as 8 melhores (produto físico, foto nítida, âncora real).
  const head = spread.slice(0, 8)
  const hero = head.find((d) => heroEligible({ ...d, originalPrice: d.originalPrice ?? null }) && anchorPct({ price: d.price, originalPrice: d.originalPrice }) !== null)
  const out = hero && spread[0] !== hero ? [hero, ...spread.filter((d) => d !== hero)] : spread
  return { deals: out, dropped }
}

/* ---------------------------------------------------------------- variedade por visitante */

/** PRNG pequeno e determinístico (mulberry32). */
export function rngOf(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Sorteia a ordem DENTRO de cada faixa de qualidade (faixas de {@link BAND_WIDTH} pontos de `q`), com `pin` cartas fixas no começo (padrão 0: o destaque é escolhido depois da variedade). As cartas
 * do topo continuam boas (só trocam de lugar com as de nota quase igual) e cada sessão vê uma mão diferente. Depois, desfaz repetição
 * de loja vizinha trocando só dentro da mesma faixa. Sem `q` (resposta antiga) devolve a lista como veio.
 */
export function varyWithinBands<T extends Pick<PublicDeal, 'store'> & { q?: number }>(deals: readonly T[], seed: number, pin = 0): T[] {
  if (deals.length <= pin + 1 || deals.some((d) => typeof d.q !== 'number')) return [...deals]
  const rand = rngOf(seed)
  const head = deals.slice(0, pin)
  const body = deals.slice(pin)
  const band = (d: T) => Math.floor((d.q as number) / BAND_WIDTH)
  const out: T[] = []
  for (let i = 0; i < body.length; ) {
    let j = i
    while (j < body.length && band(body[j]) === band(body[i])) j++
    const run = body.slice(i, j)
    for (let k = run.length - 1; k > 0; k--) {
      const m = Math.floor(rand() * (k + 1))
      ;[run[k], run[m]] = [run[m], run[k]]
    }
    out.push(...run)
    i = j
  }
  const all = [...head, ...out]
  for (let k = Math.max(pin, 1); k < all.length; k++) {
    const prev = storeKey(all[k - 1])
    if (storeKey(all[k]) !== prev) continue
    const swap = all.findIndex((d, m) => m > k && band(d) === band(all[k]) && storeKey(d) !== prev && (m + 1 >= all.length || storeKey(all[m + 1]) !== storeKey(all[k])))
    if (swap > k) [all[k], all[swap]] = [all[swap], all[k]]
  }
  return all
}
