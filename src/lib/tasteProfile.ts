import { useMemo, useSyncExternalStore } from 'react'
import { CATEGORY_IDS, classifyCategory, LEGACY_CATEGORY_IDS } from '../../shared/categories'
import { CHIPS, type Chip } from '../../shared/chips'
import { heroEligible, pickHero } from '../../shared/anchor'
import { discountOf } from '../../shared/discount'
import type { PublicDeal } from '../../shared/types'
import { hand, useHand } from './hand'
import { applyEvent, emptyVector, featuresOf, tokensOf, type DealLike, type TasteEvent, type TasteVector } from './ranker'

/**
 * Gosto do usuário SEM login: aprende no aparelho (localStorage) com o que a pessoa busca, abre, segura e passa.
 * Núcleo puro (testável sem DOM) + adaptador fino de armazenamento. Nada daqui vai para o servidor.
 *
 * Estágios: Frio (0 sinais) → Aquecendo (1–2) → Personalizado (3+). “Sinal” = busca, categoria aberta ou carta segurada.
 * Passes só diminuem o peso de uma categoria depois de 2 na mesma (um passe não é veredito) e não contam como sinal.
 */

export type Taste = {
  /** Peso por categoria vindo de buscas (+2) e categorias abertas (+1). Segurar (+3) vem da mão, na hora de ler. */
  chips: Record<string, number>
  passes: Record<string, number>
  /** Quantas buscas/categorias já foram registradas (as buscas guardadas são só as 5 últimas). */
  events: number
}
export type TasteState = { taste: Taste; searches: string[]; /** Vetor de gosto v2 (ranker): categoria, marca, loja, faixa de preço, palavras. */ vec: TasteVector }
export type Stage = 'cold' | 'warm' | 'personalized'

export const PERSONALIZED_AT = 3
const MAX_SEARCHES = 5
const MAX_QUERY = 60
const W_SEARCH = 2
const W_PICK = 1
const W_HOLD = 3
const PASSES_BEFORE_VERDICT = 2

export const emptyState = (): TasteState => ({ taste: { chips: {}, passes: {}, events: 0 }, searches: [], vec: emptyVector() })

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
/** Id de categoria atual; aceita ids de chips antigos (tech200, notebooks, perfumes…). Nunca “hot”. */
const realChip = (id: string) => {
  const mapped = LEGACY_CATEGORY_IDS[id] ?? id
  return CATEGORY_IDS.includes(mapped) ? mapped : null
}

/** Categoria (id da taxonomia) de um texto livre, pelas palavras-chave. Nunca devolve “hot”. */
export function categoryOf(text: string): string | null {
  return classifyCategory(text)
}

const bump = (rec: Record<string, number>, id: string, by: number) => ({ ...rec, [id]: (rec[id] ?? 0) + by })

export function recordSearch(s: TasteState, raw: string): TasteState {
  const q = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY)
  if (!q) return s
  const cat = categoryOf(q)
  const searches = [q, ...s.searches.filter((x) => norm(x) !== norm(q))].slice(0, MAX_SEARCHES)
  const vec = applyEvent(s.vec, 'search', { category: cat, tokens: tokensOf(q) })
  return { searches, vec, taste: { ...s.taste, chips: cat ? bump(s.taste.chips, cat, W_SEARCH) : s.taste.chips, events: s.taste.events + 1 } }
}

export function recordChip(s: TasteState, id: string): TasteState {
  const cat = realChip(id)
  if (!cat) return s
  return { ...s, vec: applyEvent(s.vec, 'open', { category: cat }), taste: { ...s.taste, chips: bump(s.taste.chips, cat, W_PICK), events: s.taste.events + 1 } }
}

/** Passar: negativo fraco no vetor (log-odds perdoador); o legado só pesa depois de 2 passes na mesma categoria. */
export function recordPass(s: TasteState, deal: Pick<PublicDeal, 'title'> & Partial<DealLike>): TasteState {
  const cat = deal.category ?? categoryOf(deal.title)
  const vec = hasFeatures(deal) ? applyEvent(s.vec, 'pass', { features: featuresOf(deal) }) : applyEvent(s.vec, 'pass', { category: cat })
  return { ...s, vec, taste: cat ? { ...s.taste, passes: bump(s.taste.passes, cat, 1) } : s.taste }
}

const hasFeatures = (d: Partial<DealLike>): d is DealLike => !!d.id && !!d.title && typeof d.price === 'number' && !!d.store

/** Gestos que não mexem no legado: ir à loja, parecidos, dwell e segurar (a mão já conta o segurar). */
export function recordEventOn(s: TasteState, kind: TasteEvent, deal: DealLike): TasteState {
  const vec = applyEvent(s.vec, kind, { features: featuresOf(deal) })
  // Ir à loja e Parecidos viram “sinal” do estágio (Frio → Aquecendo → Personalizado), como busca e categoria aberta.
  const counts = kind === 'click' || kind === 'similar'
  return { ...s, vec, taste: counts ? { ...s.taste, events: s.taste.events + 1 } : s.taste }
}

export const stageOf = (signals: number): Stage => (signals >= PERSONALIZED_AT ? 'personalized' : signals > 0 ? 'warm' : 'cold')

export type Profile = {
  stage: Stage
  signals: number
  scores: Record<string, number>
  /** Categorias com peso positivo, da mais forte para a mais fraca. */
  preferred: string[]
  lastSearch: string | null
  searches: string[]
  /** Palavras das buscas recentes: puxam ofertas pelo título quando a busca não é uma categoria. */
  words: string[]
  label: 'Em alta agora' | 'Pra você'
  reason: string | null
}

const STOP = new Set(['para', 'com', 'uma', 'uns', 'dos', 'das', 'por', 'que', 'mais'])
const wordsOf = (qs: string[]) => [...new Set(qs.flatMap((q) => norm(q).split(/[^a-z0-9]+/)).filter((w) => w.length >= 3 && !STOP.has(w)))]

/** Cita só o começo da busca para o motivo caber em uma linha de 360px. */
export function shortQuery(q: string, max = 15): string {
  if (q.length <= max) return q
  let cut = q.slice(0, max - 1)
  if (q[max - 1] !== ' ') {
    const sp = cut.lastIndexOf(' ')
    if (sp >= 5) cut = cut.slice(0, sp) // não corta palavra no meio quando dá
  }
  return `${cut.trimEnd()}…`
}

export function profileOf(s: TasteState, held: Pick<PublicDeal, 'title'>[]): Profile {
  const scores: Record<string, number> = { ...s.taste.chips }
  for (const d of held) {
    const c = categoryOf(d.title)
    if (c) scores[c] = (scores[c] ?? 0) + W_HOLD
  }
  for (const [id, n] of Object.entries(s.taste.passes)) {
    if (n >= PASSES_BEFORE_VERDICT && id in scores) scores[id] = Math.max(0, scores[id] - n)
  }
  const preferred = CHIPS.map((c) => c.id)
    .filter((id) => (scores[id] ?? 0) > 0)
    .sort((a, b) => scores[b] - scores[a])
  const signals = s.taste.events + held.length
  const stage = stageOf(signals)
  const lastSearch = s.searches[0] ?? null
  // “Pra você” só quando há DO QUE se inclinar (categoria ou palavra de busca): três cartas sem categoria não personalizam nada.
  const words = wordsOf(s.searches)
  const leans = stage === 'personalized' && (preferred.length > 0 || words.length > 0)
  const heldKnown = held.some((d) => categoryOf(d.title))
  const reason = !leans ? null
    : heldKnown ? 'Baseado no que você segurou'
    : lastSearch ? `Porque você buscou “${shortQuery(lastSearch)}”`
    : 'Baseado nas categorias que você abriu'
  return { stage, signals, scores, preferred, lastSearch, searches: s.searches, words, label: leans ? 'Pra você' : 'Em alta agora', reason }
}

export type Tab = { kind: 'foryou' } | { kind: 'search'; q: string } | { kind: 'chip'; chip: Chip }

/** PRNG pequeno e determinístico (mulberry32), para a serendipidade ser testável. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Desconto de verdade (preço original ou % do feed): entre 10% e 90% — acima disso costuma ser erro de cadastro. */
export const strongDiscount = (d: PublicDeal): boolean => {
  const pct = discountOf(d)
  return pct >= 10 && pct <= 90
}
/** Estável: as ofertas com desconto forte vêm primeiro, cada grupo mantém a ordem original (calor do feed). */
const discountedFirst = (ds: PublicDeal[]) => [...ds.filter(strongDiscount), ...ds.filter((d) => !strongDiscount(d))]

const likes = (p: Profile, d: PublicDeal) => {
  const c = categoryOf(d.title)
  if (c && p.preferred.includes(c)) return true
  const t = norm(d.title)
  return p.words.some((w) => t.includes(w))
}

/** A oferta casa com o gosto (categoria preferida ou palavra de busca recente)? */
export const showcaseLeans = (d: PublicDeal, p: Profile): boolean => p.stage !== 'cold' && likes(p, d)

export type ShowcaseOpts = { seed: number; limit: number; /** fração de “Em alta” misturada (padrão 25%; 40% enquanto aquece). */ serendipity?: number }

/**
 * Vitrine da Home: ofertas “Em alta” reordenadas pelo gosto, sempre com as de desconto forte à frente (a cor do selo −XX%
 * é o único acento da vitrine). Sem desconto no feed, cai para a ordem original — nunca inventa selo. A 1ª carta é sempre da preferência (o rótulo “Pra você”
 * precisa ser verdade); o resto mantém uma fatia fixa de “Em alta” em posições sorteadas pela seed.
 */
export function pickShowcase(deals: PublicDeal[], p: Profile, opts: ShowcaseOpts, exclude: ReadonlySet<string> = new Set()): PublicDeal[] {
  const seen = new Set<string>()
  const pool = deals.filter((d) => d.imageUrl && !exclude.has(d.id) && !seen.has(d.id) && !!seen.add(d.id))
  const mine = p.stage === 'cold' ? [] : discountedFirst(pool.filter((d) => likes(p, d)))
  const withHero = (list: PublicDeal[]): PublicDeal[] => {
    // A 1ª carta da Home é SEMPRE um produto físico de destaque com “De R$ X” de verdade (nunca assinatura/digital sem âncora).
    // Quem já tem gosto vê primeiro um destaque dentro do que gosta; sem isso, o melhor destaque geral.
    // Sem gosto aprendido, abre com o 1º destaque da própria ordem do feed (que já traz variedade por sessão); só falta destaque, o melhor geral.
    const hero = pickHero(mine) ?? list.slice(0, 8).find((d) => heroEligible(d)) ?? pickHero(pool)
    if (!hero || list[0] === hero) return list
    return [hero, ...list.filter((d) => d !== hero)].slice(0, opts.limit)
  }
  if (p.stage === 'cold') return withHero(discountedFirst(pool).slice(0, opts.limit))
  const others = discountedFirst(pool.filter((d) => !likes(p, d)))
  if (!mine.length) return withHero(discountedFirst(pool).slice(0, opts.limit))
  const share = opts.serendipity ?? (p.stage === 'warm' ? 0.4 : 0.25)
  const total = Math.min(opts.limit, pool.length)
  const rand = rng(opts.seed)
  const slots = Array.from({ length: Math.max(0, total - 1) }, (_, i) => i + 1)
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[slots[i], slots[j]] = [slots[j], slots[i]]
  }
  const explore = new Set(slots.slice(0, Math.round(total * share)))
  const mineQ = [...mine]
  const othersQ = [...others]
  const out: PublicDeal[] = []
  for (let i = 0; i < total; i++) {
    const wantOther = explore.has(i)
    const next = wantOther ? (othersQ.shift() ?? mineQ.shift()) : (mineQ.shift() ?? othersQ.shift())
    if (next) out.push(next)
  }
  return withHero(out)
}

/* ---- armazenamento (frágil de propósito: dado corrompido vira estado vazio, nunca erro) ---- */
export const TASTE_KEY = 'mdo:taste:v1'
export const SEARCHES_KEY = 'mdo:searches:v1'
export const VECTOR_KEY = 'mdo:taste:v2'

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
function cleanRecord(v: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, n] of Object.entries(v)) {
      const id = realChip(k)
      if (id && num(n) !== null) out[id] = (out[id] ?? 0) + (n as number)
    }
  }
  return out
}
const json = (raw: string | null): unknown => {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function parseTaste(raw: string | null): Taste {
  const v = json(raw)
  if (!v || typeof v !== 'object' || Array.isArray(v)) return emptyState().taste
  const o = v as Record<string, unknown>
  return { chips: cleanRecord(o.chips), passes: cleanRecord(o.passes), events: Math.floor(num(o.events) ?? 0) }
}

export function parseSearches(raw: string | null): string[] {
  const v = json(raw)
  if (!Array.isArray(v)) return []
  return v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.slice(0, MAX_QUERY)).slice(0, MAX_SEARCHES)
}

const rec = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {}
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k.slice(0, 60)] = n
  return out
}
const fam = (v: unknown) => {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  return { category: rec(o.category), brand: rec(o.brand), store: rec(o.store) }
}

/**
 * Vetor de gosto salvo (v2). Sem ele — primeira visita depois da atualização — nasce dos números do gosto antigo:
 * categorias abertas/buscadas viram massa positiva, passes viram massa negativa (0,6 cada), e os ids antigos são mapeados.
 */
export function parseVector(raw: string | null, legacy: Taste): TasteVector {
  const v = json(raw)
  if (v && typeof v === 'object' && !Array.isArray(v) && (v as { v?: unknown }).v === 2) {
    const o = v as Record<string, unknown>
    const p = (o.price && typeof o.price === 'object' ? o.price : {}) as Record<string, unknown>
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0)
    return {
      v: 2,
      pos: fam(o.pos),
      neg: fam(o.neg),
      price: { w: n(p.w), sum: n(p.sum), sumSq: n(p.sumSq) },
      tokens: rec(o.tokens),
      n: Math.floor(n(o.n)),
      recent: Array.isArray(o.recent) ? o.recent.filter((x): x is string => typeof x === 'string').slice(0, 20) : [],
    }
  }
  const out = emptyVector()
  for (const [id, w] of Object.entries(legacy.chips)) out.pos.category[id] = w
  for (const [id, c] of Object.entries(legacy.passes)) out.neg.category[id] = c * 0.6
  out.n = legacy.events
  return out
}

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

let state: TasteState | null = null
const subs = new Set<() => void>()

function load(): TasteState {
  const ls = store()
  if (!ls) return emptyState()
  try {
    const taste = parseTaste(ls.getItem(TASTE_KEY))
    return { taste, searches: parseSearches(ls.getItem(SEARCHES_KEY)), vec: parseVector(ls.getItem(VECTOR_KEY), taste) }
  } catch {
    return emptyState()
  }
}

function commit(next: TasteState) {
  if (next === state) return
  state = next
  const ls = store()
  try {
    ls?.setItem(TASTE_KEY, JSON.stringify(next.taste))
    ls?.setItem(SEARCHES_KEY, JSON.stringify(next.searches))
    ls?.setItem(VECTOR_KEY, JSON.stringify(next.vec))
  } catch {
    /* quota / modo privado: vale só nesta visita */
  }
  subs.forEach((f) => f())
}

export const tasteStore = {
  get: (): TasteState => (state ??= load()),
  recordSearch: (q: string) => commit(recordSearch(tasteStore.get(), q)),
  recordChip: (id: string) => commit(recordChip(tasteStore.get(), id)),
  recordPass: (d: Pick<PublicDeal, 'title'> & Partial<DealLike>) => commit(recordPass(tasteStore.get(), d)),
  /** Gesto sobre uma carta (segurar, ir à loja, parecidos, dwell). Segurar não mexe no legado (a mão já conta). */
  event: (kind: TasteEvent, d: DealLike) => commit(recordEventOn(tasteStore.get(), kind, d)),
  /** “Limpar meu gosto”: apaga gosto e buscas. NÃO mexe no carrinho. */
  reset() {
    state = null
    const ls = store()
    try {
      ls?.removeItem(TASTE_KEY)
      ls?.removeItem(SEARCHES_KEY)
      ls?.removeItem(VECTOR_KEY)
    } catch {
      /* ignore */
    }
    state = emptyState()
    subs.forEach((f) => f())
  },
  /** Só para testes: descarta o cache em memória para reler o localStorage. */
  reload() {
    state = null
    subs.forEach((f) => f())
  },
  subscribe(f: () => void) {
    subs.add(f)
    return () => subs.delete(f)
  },
}

/** Há algo aprendido para apagar? (a mão não conta: “Limpar meu gosto” não mexe no carrinho) */
export const hasLearned = (s: TasteState) =>
  s.taste.events > 0 || s.searches.length > 0 || Object.keys(s.taste.chips).length > 0 || Object.keys(s.taste.passes).length > 0

export const useTasteState = (): TasteState => useSyncExternalStore(tasteStore.subscribe, tasteStore.get, emptyState)

/** Perfil atual (gosto aprendido + cartas seguradas na mão). */
export function useTasteProfile(): Profile {
  const s = useTasteState()
  const items = useHand()
  return useMemo(() => profileOf(s, items.map((i) => ({ title: i.deal.title }))), [s, items])
}

/** Leitura imperativa (fora de componentes). */
export const currentProfile = (): Profile => profileOf(tasteStore.get(), hand.get().map((i) => ({ title: i.deal.title })))
