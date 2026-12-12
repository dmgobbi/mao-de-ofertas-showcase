import { anchorPct } from '../../shared/anchor'
import { brandOfTitle, classifyCategory } from '../../shared/categories'
import { norm } from '../../shared/text'
import type { PublicDeal } from '../../shared/types'

/**
 * Ranker no aparelho: puro, sem rede, < 5 ms para 20 cartas. Aprende a cada gesto e reordena as próximas cartas.
 *
 *   g(i) = 0,30·calor(percentil) + 0,20·recência(meia-vida 36 h) + 0,20·segurar(Beta) + 0,15·ir à loja(Beta) + 0,15·desconto verificado
 *   u(i) = 1,0·A_cat + 0,6·A_marca + 0,3·A_loja + 0,5·faixa de preço + 0,6·palavras + 0,8·coocorrência
 *   s(i) = (1 − λ)·z(g) + λ·z(u),  λ = min(0,7, n / (n + 5))
 *   ordem = MMR (0,7·s − 0,3·maxSim das últimas 5) + tetos duros (≤ 2 seguidas da mesma categoria; 0 da mesma loja/marca)
 *           + exploração (a cada 4ª carta, uma categoria ainda não tocada, por Thompson sampling; piso 25% ≥ 15%)
 *
 * O ranker nunca mexe nas cartas já visíveis: `rerankQueue` fixa o começo da fila.
 */

/* ------------------------------------------------------------------ features */

export type DealLike = Pick<PublicDeal, 'id' | 'title' | 'price' | 'store'> & Partial<Pick<PublicDeal, 'category' | 'originalPrice' | 'discountPercentage' | 'temperature' | 'postedAt' | 'signals' | 'origin' | 'q'>>

export type Features = {
  id: string
  category: string | null
  brand: string | null
  store: string | null
  /** ln(preço) */
  lp: number
  tokens: string[]
}

const STOP = new Set('para com uma uns dos das por que mais the and kit combo novo nova original oficial preto branco azul cinza rosa verde cor cores unidade unidades grupo cupom'.split(' '))

/** Palavras que dizem algo do produto (sem acento, ≥ 3 letras, sem ruído de loja/promoção). */
export function tokensOf(text: string): string[] {
  const out = new Set<string>()
  for (const w of norm(text).split(/[^a-z0-9]+/)) if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.add(w)
  return [...out]
}

const cache = new WeakMap<object, Features>()

export function featuresOf(d: DealLike): Features {
  const hit = cache.get(d)
  if (hit) return hit
  const f: Features = {
    id: d.id,
    category: d.category ?? classifyCategory(d.title, d.store?.brand),
    brand: brandOfTitle(d.title),
    store: d.store?.brand ?? d.store?.slug ?? null,
    lp: Math.log(Math.max(d.price, 1)),
    tokens: tokensOf(d.title),
  }
  cache.set(d, f)
  return f
}

/* ------------------------------------------------------------------ vetor de gosto */

type Family = { category: Record<string, number>; brand: Record<string, number>; store: Record<string, number> }

export type TasteVector = {
  v: 2
  /** massa positiva / negativa por categoria, marca e loja */
  pos: Family
  neg: Family
  /** faixa de preço: soma ponderada de ln(preço) dos positivos */
  price: { w: number; sum: number; sumSq: number }
  /** peso por palavra do título/busca */
  tokens: Record<string, number>
  /** quantos sinais POSITIVOS (clicar, segurar, buscar, parecidos) — dá o λ da personalização */
  n: number
  /** últimos positivos (ids de oferta), para a coocorrência “quem segurou X também segurou Y” */
  recent: string[]
}

export type TasteEvent = 'click' | 'hold' | 'search' | 'similar' | 'dwell' | 'pass' | 'open'

/** Δ positivo / negativo de cada gesto. Passar é fraco de propósito: um passe não é veredito. */
export const EVENT_WEIGHTS: Record<TasteEvent, { pos?: number; neg?: number; counts?: boolean }> = {
  click: { pos: 3.0, counts: true },
  hold: { pos: 2.0, counts: true },
  search: { pos: 2.0, counts: true },
  similar: { pos: 1.5, counts: true },
  dwell: { pos: 0.3 },
  open: { pos: 1.0, counts: true },
  pass: { neg: 0.6 },
}

export const DWELL_MS = 4_000
const MAX_TOKENS = 80
const MAX_RECENT = 20

const emptyFamily = (): Family => ({ category: {}, brand: {}, store: {} })
export const emptyVector = (): TasteVector => ({ v: 2, pos: emptyFamily(), neg: emptyFamily(), price: { w: 0, sum: 0, sumSq: 0 }, tokens: {}, n: 0, recent: [] })

const bump = (rec: Record<string, number>, key: string | null, by: number) => (key ? { ...rec, [key]: (rec[key] ?? 0) + by } : rec)

/** Evento sobre uma carta (ou sobre uma busca, passando só `category`/`tokens`). Devolve um vetor novo. */
export function applyEvent(
  v: TasteVector,
  kind: TasteEvent,
  target: { features?: Features; category?: string | null; tokens?: string[]; dealId?: string },
): TasteVector {
  const w = EVENT_WEIGHTS[kind]
  const f = target.features
  const category = f?.category ?? target.category ?? null
  const next: TasteVector = { ...v, pos: { ...v.pos }, neg: { ...v.neg } }
  if (w.pos) {
    next.pos = { category: bump(v.pos.category, category, w.pos), brand: bump(v.pos.brand, f?.brand ?? null, w.pos), store: bump(v.pos.store, f?.store ?? null, w.pos) }
    const toks = f?.tokens ?? target.tokens ?? []
    if (toks.length) {
      const t = { ...v.tokens }
      for (const tok of toks) t[tok] = (t[tok] ?? 0) + w.pos
      // Mantém só as palavras mais fortes: o vetor cabe sempre em ~2 KB no localStorage.
      const keys = Object.keys(t)
      if (keys.length > MAX_TOKENS) for (const k of keys.sort((a, b) => t[b] - t[a]).slice(MAX_TOKENS)) delete t[k]
      next.tokens = t
    }
    if (f && kind !== 'dwell') {
      next.price = { w: v.price.w + w.pos, sum: v.price.sum + w.pos * f.lp, sumSq: v.price.sumSq + w.pos * f.lp * f.lp }
    }
  }
  if (w.neg) {
    next.neg = { category: bump(v.neg.category, category, w.neg), brand: bump(v.neg.brand, f?.brand ?? null, w.neg), store: bump(v.neg.store, f?.store ?? null, w.neg) }
  }
  if (w.counts) next.n = v.n + 1
  const id = target.dealId ?? f?.id
  if (id && (kind === 'hold' || kind === 'click' || kind === 'similar')) next.recent = [id, ...v.recent.filter((x) => x !== id)].slice(0, MAX_RECENT)
  return next
}

/**
 * Afinidade log-odds, “perdoadora”: ln((P+1)/(N+2)) − ln(1/2).
 * Zero sem dados; 1 passe ≈ −0,26; 3 passes ≈ −0,64; 1 segurar ≈ +1,10 — um passe acidental nunca mata uma categoria.
 */
export const affinity = (P: number, N: number): number => Math.log((P + 1) / (N + 2)) - Math.log(1 / 2)

export const personalWeight = (n: number): number => Math.min(0.7, n / (n + 5))

const A = (fam: 'category' | 'brand' | 'store', v: TasteVector, key: string | null) => (key ? affinity(v.pos[fam][key] ?? 0, v.neg[fam][key] ?? 0) : 0)

/** Afinidade do usuário por uma categoria (para ordenar abas). */
export const categoryAffinity = (v: TasteVector, id: string): number => A('category', v, id)

/* ------------------------------------------------------------------ pontuação global g */

export const HALF_LIFE_H = 36
/** Taxas a priori (iguais às do servidor quando ainda não há dados). */
export const PRIOR_HOLD = 0.18
export const PRIOR_CLICK = 0.03

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))

/** Percentil (0–1) de ln(1 + calor) dentro do lote. Ofertas de loja (sem calor) ficam na mediana: nem premiadas, nem punidas. */
export function heatPercentiles(deals: readonly DealLike[]): Map<string, number> {
  const out = new Map<string, number>()
  const hot = deals.map((d) => ({ id: d.id, t: d.temperature == null ? null : Math.log1p(Math.max(0, d.temperature)) }))
  const sorted = hot.filter((h) => h.t !== null).map((h) => h.t as number).sort((a, b) => a - b)
  for (const h of hot) {
    if (h.t === null || sorted.length < 2) {
      out.set(h.id, 0.5)
      continue
    }
    let lo = 0
    let hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid] < h.t) lo = mid + 1
      else hi = mid
    }
    out.set(h.id, lo / (sorted.length - 1))
  }
  return out
}

export function recency(d: Pick<DealLike, 'postedAt'>, now: number): number {
  const t = d.postedAt ? Date.parse(d.postedAt) : NaN
  if (!Number.isFinite(t)) return 0.6
  const ageH = Math.max(0, (now - t) / 3_600_000)
  return Math.pow(2, -ageH / HALF_LIFE_H)
}

/** Desconto só vale quando a âncora é de verdade (≤ 3×, 5–85%): nunca premia o que não dá para verificar. */
export function verifiedDiscount(d: Pick<DealLike, 'price' | 'originalPrice'>): number {
  const pct = anchorPct({ price: d.price, originalPrice: d.originalPrice })
  return pct === null ? 0 : Math.min(pct, 60) / 60
}

export function globalScore(d: DealLike, heat: number, now: number): number {
  const h = d.signals?.h ?? PRIOR_HOLD
  const c = d.signals?.c ?? PRIOR_CLICK
  // O servidor já mediu o desconto contra o histórico de preço (shared/feedRank.ts): com `q`, ele manda no lugar do “de” declarado.
  if (typeof d.q === 'number') return 0.15 * heat + 0.15 * recency(d, now) + 0.15 * clamp01(h / 0.4) + 0.1 * clamp01(c / 0.1) + 0.45 * clamp01(d.q / 70)
  return 0.3 * heat + 0.2 * recency(d, now) + 0.2 * clamp01(h / 0.4) + 0.15 * clamp01(c / 0.1) + 0.15 * verifiedDiscount(d)
}

/* ------------------------------------------------------------------ pontuação pessoal u */

function priceAffinity(v: TasteVector, lp: number): number {
  if (v.price.w <= 0) return 0.5
  const mu = v.price.sum / v.price.w
  const variance = Math.max(0, v.price.sumSq / v.price.w - mu * mu)
  const sigma = Math.max(Math.sqrt(variance), 0.7)
  return Math.exp(-((lp - mu) ** 2) / (2 * sigma * sigma))
}

type Idf = Map<string, number>
function idfOf(feats: readonly Features[]): Idf {
  const df = new Map<string, number>()
  for (const f of feats) for (const t of f.tokens) df.set(t, (df.get(t) ?? 0) + 1)
  const out: Idf = new Map()
  for (const [t, n] of df) out.set(t, Math.log(1 + feats.length / n))
  return out
}

function tokenSimilarity(v: TasteVector, f: Features, idf: Idf): number {
  if (!f.tokens.length) return 0
  let dot = 0
  for (const t of f.tokens) dot += (v.tokens[t] ?? 0) * (idf.get(t) ?? 1)
  let norm2 = 0
  for (const [t, w] of Object.entries(v.tokens)) norm2 += (w * (idf.get(t) ?? 1)) ** 2
  return norm2 > 0 ? dot / (Math.sqrt(norm2) * Math.sqrt(f.tokens.length)) : 0
}

export function personalScore(v: TasteVector, d: DealLike, f: Features, idf: Idf): number {
  const nb = d.signals?.nb
  const cf = (nb && nb.some((id) => v.recent.includes(id)) ? 1 : 0) + 0.5 * (d.signals?.co ?? 0)
  return 1.0 * A('category', v, f.category) + 0.6 * A('brand', v, f.brand) + 0.3 * A('store', v, f.store) + 0.5 * priceAffinity(v, f.lp) + 0.6 * tokenSimilarity(v, f, idf) + 0.8 * cf
}

/* ------------------------------------------------------------------ diversidade */

export const MMR_LAMBDA = 0.7
export const MAX_SAME_CATEGORY_RUN = 2
export const EXPLORE_EVERY = 4
/** Piso de exploração (nunca decai a zero, nem para quem já tem muito gosto): 1 a cada 4 cartas = 25%. */
export const EXPLORATION_FLOOR = 0.15

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  const sb = new Set(b)
  let inter = 0
  for (const t of a) if (sb.has(t)) inter++
  return inter / (a.length + b.length - inter)
}

export function similarity(a: Features, b: Features): number {
  return (
    0.5 * Number(!!a.category && a.category === b.category) +
    0.2 * Number(!!a.brand && a.brand === b.brand) +
    0.15 * Number(!!a.store && a.store === b.store) +
    0.15 * jaccard(a.tokens, b.tokens)
  )
}

const zscores = (xs: number[]): number[] => {
  const n = xs.length || 1
  const mean = xs.reduce((s, x) => s + x, 0) / n
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / n)
  return xs.map((x) => (sd < 1e-9 ? 0 : (x - mean) / sd))
}

/** Amostra Gamma(k) (Marsaglia–Tsang) com o `rng` injetado, para o Thompson sampling ser reproduzível. */
function gamma(k: number, rng: () => number): number {
  if (k < 1) return gamma(k + 1, rng) * Math.pow(Math.max(rng(), 1e-12), 1 / k)
  const d = k - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  for (;;) {
    const x = Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng())
    const v = (1 + c * x) ** 3
    if (v <= 0) continue
    if (Math.log(Math.max(rng(), 1e-12)) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v
  }
}
export const sampleBeta = (a: number, b: number, rng: () => number): number => {
  const x = gamma(a, rng)
  return x / (x + gamma(b, rng))
}

export type RerankOpts = {
  /** Últimas cartas já mostradas (a mais recente por último): contexto do MMR e dos tetos. */
  recent?: readonly DealLike[]
  now?: number
  rng?: () => number
  /** Quantas posições reordenar (padrão 20). */
  limit?: number
  /** Teto de candidatos pontuados em detalhe (o resto segue na ordem original). */
  poolMax?: number
  /**
   * Posição ABSOLUTA da 1ª carta reordenada na mão (cartas já decididas + cartas fixas). A cada swipe a janela recomeça, então é
   * ele que mantém a exploração na cadência “a cada 4ª carta” em vez de adiá-la para sempre.
   */
  slotOffset?: number
}

/**
 * Escolhe e ordena as próximas `limit` cartas entre `candidates` (ainda não vistas). O que sobra segue depois, na ordem original.
 * Determinística dado o `rng`. Não muta a entrada.
 */
export function rerank<T extends DealLike>(candidates: readonly T[], vec: TasteVector, opts: RerankOpts = {}): T[] {
  const { recent = [], now = Date.now(), rng = Math.random, limit = 20, poolMax = 80, slotOffset = 0 } = opts
  if (candidates.length < 2) return [...candidates]
  const feats = candidates.map(featuresOf)
  const heat = heatPercentiles(candidates)
  const lambda = personalWeight(vec.n)
  const idf = idfOf(feats)
  const g = candidates.map((d) => globalScore(d, heat.get(d.id) ?? 0.5, now))
  const u = candidates.map((d, i) => personalScore(vec, d, feats[i], idf))
  const zg = zscores(g)
  const zu = zscores(u)
  const score = candidates.map((_, i) => (1 - lambda) * zg[i] + lambda * zu[i])

  type Item = { d: T; f: Features; s: number; g: number; i: number }
  let items: Item[] = candidates.map((d, i) => ({ d, f: feats[i], s: score[i], g: g[i], i }))
  const rest: Item[] = []
  if (items.length > poolMax) {
    const keep = new Set([...items].sort((a, b) => b.s - a.s).slice(0, poolMax).map((x) => x.i))
    // A exploração precisa enxergar categorias que ainda não tocamos, mesmo com nota baixa: guarda a melhor de cada uma.
    const bestByCat = new Map<string, Item>()
    for (const it of items) if (it.f.category && !bestByCat.has(it.f.category) && (vec.pos.category[it.f.category] ?? 0) + (vec.neg.category[it.f.category] ?? 0) === 0) bestByCat.set(it.f.category, it)
    for (const it of bestByCat.values()) keep.add(it.i)
    rest.push(...items.filter((x) => !keep.has(x.i)))
    items = items.filter((x) => keep.has(x.i))
  }

  const touched = new Set([...Object.keys(vec.pos.category), ...Object.keys(vec.neg.category)])
  const seenCats = new Set<string>(recent.map((d) => featuresOf(d).category).filter((c): c is string => !!c))
  const history: Features[] = recent.map(featuresOf)
  const picked: Item[] = []
  const left = [...items]

  // Pseudo-contagens da multidão por categoria (a partir das taxas suavizadas do servidor), para o Thompson sampling.
  const crowd = new Map<string, { a: number; b: number }>()
  for (const it of items) {
    const h = it.d.signals?.h
    if (!it.f.category || h === undefined) continue
    const c = crowd.get(it.f.category) ?? { a: 0, b: 0 }
    c.a += 5 * h
    c.b += 5 * (1 - h)
    crowd.set(it.f.category, c)
  }

  const seq = () => [...history, ...picked.map((p) => p.f)]
  const allowed = (it: Item, strict: 0 | 1 | 2): boolean => {
    const s = seq()
    const last = s[s.length - 1]
    if (strict < 2 && last) {
      if (it.f.brand && it.f.brand === last.brand) return false
      if (it.f.store && it.f.store === last.store) return false
    }
    if (strict < 1 && it.f.category) {
      const a = s[s.length - 1]
      const b = s[s.length - 2]
      if (a?.category === it.f.category && b?.category === it.f.category) return false
    }
    return true
  }
  const pickBest = (pool: Item[], mmr: boolean): Item | undefined => {
    for (const strict of [0, 1, 2] as const) {
      let best: Item | undefined
      let bestVal = -Infinity
      const tail = seq().slice(-5)
      for (const it of pool) {
        if (!allowed(it, strict)) continue
        const maxSim = mmr && tail.length ? Math.max(...tail.map((t) => similarity(it.f, t))) : 0
        const val = MMR_LAMBDA * it.s - (1 - MMR_LAMBDA) * maxSim
        if (val > bestVal) {
          bestVal = val
          best = it
        }
      }
      if (best) return best
    }
    return pool[0]
  }

  while (picked.length < limit && left.length) {
    const slot = slotOffset + picked.length
    let choice: Item | undefined
    if (slot % EXPLORE_EVERY === EXPLORE_EVERY - 1) {
      // Exploração: uma categoria que a pessoa ainda não tocou (nem viu nas últimas cartas), sorteada por Thompson sampling.
      const untouched = new Map<string, Item[]>()
      for (const it of left) {
        const c = it.f.category
        if (c && !touched.has(c)) untouched.set(c, [...(untouched.get(c) ?? []), it])
      }
      // Prefere uma categoria que nem apareceu ainda nesta mão; se todas já apareceram, vale qualquer uma que a pessoa nunca tocou.
      const unseen = new Map([...untouched].filter(([c]) => !seenCats.has(c)))
      let fresh = unseen.size ? unseen : untouched
      if (!fresh.size) {
        // Depois de muitos gestos todas as categorias já foram tocadas: explora as MENOS expostas (o piso nunca zera).
        const mass = (c: string) => (vec.pos.category[c] ?? 0) + (vec.neg.category[c] ?? 0)
        const byCat = new Map<string, Item[]>()
        for (const it of left) if (it.f.category) byCat.set(it.f.category, [...(byCat.get(it.f.category) ?? []), it])
        const least = Math.min(...[...byCat.keys()].map(mass))
        fresh = new Map([...byCat].filter(([c]) => mass(c) <= least * 1.5 + 0.01))
      }
      if (fresh.size) {
        let bestCat: string | null = null
        let bestTheta = -1
        for (const c of [...fresh.keys()].sort()) {
          const k = crowd.get(c)
          const theta = sampleBeta(1 + (k?.a ?? 0), 1 + (k?.b ?? 0), rng)
          if (theta > bestTheta) {
            bestTheta = theta
            bestCat = c
          }
        }
        const pool = [...(fresh.get(bestCat as string) ?? [])].sort((a, b) => b.g - a.g)
        choice = pickBest(pool, false)
      }
    }
    choice ??= pickBest(left, true)
    if (!choice) break
    picked.push(choice)
    left.splice(left.indexOf(choice), 1)
    if (choice.f.category) seenCats.add(choice.f.category)
  }
  // O que não coube nas `limit` posições (e o que ficou fora do pool) segue na ordem original, sem reordenar.
  const tail = [...left, ...rest].sort((a, b) => a.i - b.i)
  return [...picked, ...tail].map((x) => x.d)
}

/**
 * Reordena a fila SEM pular na tela: as primeiras `pin` cartas (a de cima e as que espiam atrás) ficam exatamente onde estão.
 * A reordenação enxerga essas cartas e as últimas decididas como contexto (nada de 3 seguidas da mesma categoria/loja).
 */
/** `opts.slotOffset` = quantas cartas já foram decididas (a posição absoluta da janela é esse número + `pin`). */
export function rerankQueue<T extends DealLike>(queue: readonly T[], vec: TasteVector, opts: RerankOpts & { pin?: number } = {}): T[] {
  const { pin = 3, recent = [], slotOffset = 0, ...rest } = opts
  if (queue.length <= pin + 1) return [...queue]
  const head = queue.slice(0, pin)
  const body = queue.slice(pin)
  return [...head, ...rerank(body, vec, { ...rest, recent: [...recent, ...head], slotOffset: slotOffset + pin })]
}
