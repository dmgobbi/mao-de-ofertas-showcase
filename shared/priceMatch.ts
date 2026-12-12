import { norm } from './text'

/**
 * Casamento oferta → produto de um comparador (Zoom) só pelo título, com guardas.
 * Sem guarda, o melhor candidato por título errou 5 de 13 numa amostra real (PS4 × PS5, kit × avulso, MX Master × Lift).
 * Regra de ouro: na dúvida, NÃO casa — sem casamento não existe selo de histórico.
 */

const STOP = new Set(
  'de da do das dos para por com sem em no na nos nas um uma e ou a o as os ao aos pra the of and cor preto preta branco branca cinza grafite azul rosa novo nova original oficial lacrado envio imediato frete gratis midia fisica'.split(' '),
)
/** Usado/recondicionado só casa com usado/recondicionado. */
const USED = /\b(usad[oa]s?|recondicionad[oa]s?|seminov[oa]s?|vitrine|refurbished)\b/
/** Voltagem não muda o produto para fins de preço; só conflita se os dois lados disserem e forem diferentes. */
const VOLT = /^(110v|127v|220v|bivolt)$/
const CAP = /^\d+(gb|tb)$/

/**
 * Variantes que mudam o produto sem número no nome. `strict`: o candidato dizer e a oferta não já recusa
 * (“iPhone 16 Pro” não é “iPhone 16”); senão só recusa quando os dois dizem e diferem (“Intenso” × “Clássico”).
 */
const VARIANTS: { words: Set<string>; strict: boolean }[] = [
  { words: new Set(['pro', 'max', 'plus', 'mini', 'ultra', 'lite', 'slim', 'fe', 'se', 'ti', 'super', 'xl']), strict: true },
  { words: new Set(['intenso', 'classico', 'tradicional', 'suave', 'forte', 'extraforte', 'descafeinado', 'gourmet', 'zero', 'light', 'diet']), strict: false },
  { words: new Set(['masculino', 'feminino', 'infantil', 'unissex', 'juvenil']), strict: false },
  { words: new Set(['edt', 'toilette', 'edp', 'parfum', 'elixir', 'intense', 'intensely', 'absolutely', 'cologne', 'colonia']), strict: false },
]
/** Palavras de categoria que o Zoom põe no nome e a oferta muitas vezes omite (“Jogo”, “Celular”, “Tênis … Corrida”). */
const GENERIC = new Set(
  'jogo celular smartphone cafeteira expresso aparador pelos bombom caixa tenis perfume eau toilette controle fio kit smart tv processador console notebook corrida po robo aspirador panela fone ouvido mouse teclado monitor gamer capsulas maquina eletrica eletrico portatil sem'.split(' '),
)
/** Código de modelo forte (letras + dígitos, ex.: 9800x3d, qp1424, 65p7l, erg26) — não especificação (5g, 4k, 128gb, 220v, 100ml). */
const isStrongModel = (t: string) =>
  t.length >= 3 && /[a-z]/.test(t) && /\d/.test(t) && !CAP.test(t) && !VOLT.test(t) && !/^\d+(g|k|mah|w|v|hz|ml|l|kg|mm|cm|pol|x|p|a)$/.test(t)
const capValue = (t: string) => (t.endsWith('tb') ? parseInt(t) * 1024 : parseInt(t))
const PLATFORM = new Set(['ps4', 'ps5', 'switch', 'switch2', 'xone', 'xsx'])

/** minúsculas, sem acento, sinônimos de plataforma/capacidade colados (“playstation 5” → ps5, “128 gb” → 128gb). */
export function matchText(raw: string): string {
  return norm(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^\s*\([^)]*\)/, ' ')
    .replace(/[()]/g, ' ')
    .replace(/play\s*station\s*([45])\b/g, 'ps$1')
    .replace(/\bps\s+([45])\b/g, 'ps$1')
    .replace(/\bnintendo\s+switch\s*2\b/g, 'switch2')
    .replace(/\bxbox\s+series\s+[xs]\b/g, 'xsx')
    .replace(/\bxbox\s+one\b/g, 'xone')
    .replace(/(\d+)\s*(gb|tb|mb|ml|mg|kg|g|l|w|v|mah|hz|pol|polegadas|")(?![a-z0-9])/g, (_m, n: string, u: string) => `${n}${u === '"' || u === 'polegadas' ? 'pol' : u}`)
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokens(raw: string): string[] {
  return matchText(raw)
    .split(' ')
    .filter((t) => t && t !== '+' && !STOP.has(t) && (t.length > 1 || /\d/.test(t)))
}

/** Token que identifica modelo/variante: tem dígito (9800x3d, 3s, 128gb, 2) ou é plataforma. */
export const isModelToken = (t: string): boolean => /\d/.test(t) || PLATFORM.has(t)

/** Quantidade do pacote: “24 unidades”, “kit 3”, “c/ 2”, “x2”, “120 caps”. 1 quando não diz. */
export function packCount(raw: string): number {
  const t = norm(raw)
  const m =
    /(\d+)\s*(?:un\b|und\b|unid|unidades|pcs\b|pecas|pares|capsulas|caps\b|sachês|saches|comprimidos|latas|garrafas|rolos)/.exec(t) ??
    /\b(?:kit|pack|combo|c\/|com)\s*(\d+)\b(?!\s*(?:gb|tb|mb|ml|g|kg|l|w|v|mah|hz|pol|lugares|portas|velocidades|bocas|tomadas|nucleos|threads|anos|meses))/.exec(t) ??
    /\b(\d+)\s*x\b(?!\s*\d)|\bx\s*(\d+)\b/.exec(t)
  const n = m ? Number(m[1] ?? m[2]) : 1
  return Number.isFinite(n) && n > 0 && n < 1000 ? n : 1
}

/** “Kit”, “combo” ou “+” (dois produtos num anúncio). */
export const isBundle = (raw: string): boolean => /\b(kit|combo)\b|\s\+\s|\+\s*\d/.test(norm(raw))

export type MatchCandidate = { id: string; name: string; path: string; price?: number | null }
export type MatchVerdict =
  | { ok: true; candidate: MatchCandidate; score: number }
  | { ok: false; reason: 'no-candidate' | 'low-coverage' | 'model-conflict' | 'pack-conflict' | 'ambiguous'; best?: MatchCandidate; score?: number }

export const MIN_COVERAGE = 0.75
export const AMBIGUITY_GAP = 0.15

/**
 * Guardas por candidato:
 *  1. modelo: todo token de modelo do candidato está no título da oferta; plataforma igual; a maior capacidade (gb/tb) do
 *     candidato é a da oferta; voltagem só conflita se os dois disserem; usado só com usado; variantes sem número
 *     (Pro/Max/Plus…, Intenso/Clássico, masculino/feminino, EDT/EDP) não podem divergir;
 *  2. pacote: quantidade e “kit/combo/+” iguais dos dois lados;
 *  3. cobertura: ≥ 75% dos tokens do candidato (sem o sufixo “ - Marca”) aparecem na oferta, e nenhuma palavra própria
 *     do candidato falta (só uma, se um código de modelo forte casou).
 */
type Rejection = 'low-coverage' | 'model-conflict' | 'pack-conflict'

export function judge(offerTitle: string, cand: MatchCandidate): { pass: boolean; score: number; reason?: Rejection } {
  const offer = new Set(tokens(offerTitle))
  const c = tokens(cand.name)
  if (!c.length) return { pass: false, score: 0, reason: 'low-coverage' }
  // Cobertura sobre o nome sem o ÚLTIMO trecho “ - …” (o Zoom costuma terminar com “ - Marca/Estúdio”, que a oferta raramente repete).
  // Os tokens de modelo continuam checados no nome inteiro (abaixo).
  const parts = cand.name.split(/\s+[-–]\s+/)
  const core = tokens(parts.length > 1 ? parts.slice(0, -1).join(' ') : cand.name)
  const base = core.length >= 2 ? core : c
  const score = base.filter((t) => offer.has(t)).length / base.length
  if (USED.test(norm(cand.name)) !== USED.test(norm(offerTitle))) return { pass: false, score, reason: 'model-conflict' }
  for (const t of c) if (isModelToken(t) && !CAP.test(t) && !VOLT.test(t) && !offer.has(t)) return { pass: false, score, reason: 'model-conflict' }
  const offerPlat = [...offer].filter((t) => PLATFORM.has(t)).sort().join()
  const candPlat = c.filter((t) => PLATFORM.has(t)).sort().join()
  if (offerPlat && candPlat && offerPlat !== candPlat) return { pass: false, score, reason: 'model-conflict' }
  if (offerPlat && !candPlat) return { pass: false, score, reason: 'model-conflict' }
  // Capacidade: a MAIOR (armazenamento) precisa bater; menores no nome do Zoom costumam ser RAM (“128GB 8 GB”).
  const maxCap = (xs: Iterable<string>) => Math.max(0, ...[...xs].filter((t) => CAP.test(t)).map(capValue))
  const offerCap = maxCap(offer)
  const candCap = maxCap(c)
  if (candCap && offerCap !== candCap) return { pass: false, score, reason: 'model-conflict' }
  const offerVolt = [...offer].find((t) => VOLT.test(t))
  const candVolt = c.find((t) => VOLT.test(t))
  if (offerVolt && candVolt && offerVolt !== candVolt) return { pass: false, score, reason: 'model-conflict' }
  for (const g of VARIANTS) {
    const o = [...offer].filter((t) => g.words.has(t)).sort().join()
    const k = [...new Set(c.filter((t) => g.words.has(t)))].sort().join()
    if (k && o !== k && (g.strict || o)) return { pass: false, score, reason: 'model-conflict' }
  }
  if (packCount(offerTitle) !== packCount(cand.name) || isBundle(offerTitle) !== isBundle(cand.name)) return { pass: false, score, reason: 'pack-conflict' }
  if (score < MIN_COVERAGE) return { pass: false, score, reason: 'low-coverage' }
  // Palavra própria do candidato que a oferta não diz (“Metcon”, “VII”, “Básica”) = provável outro produto.
  // Tolerância de UMA só quando um código de modelo forte casou (a marca costuma faltar: “Ergorapido … ERG26”).
  const missing = base.filter((t) => !offer.has(t) && !GENERIC.has(t) && !CAP.test(t) && !VOLT.test(t))
  const strong = c.some((t) => offer.has(t) && isStrongModel(t))
  if (missing.length > (strong ? 1 : 0)) return { pass: false, score, reason: 'low-coverage' }
  return { pass: true, score }
}

/** Escolhe UM candidato. Dois aprovados com notas próximas e ids diferentes = ambíguo = sem casamento. */
export function pickCandidate(offerTitle: string, candidates: MatchCandidate[]): MatchVerdict {
  if (!candidates.length) return { ok: false, reason: 'no-candidate' }
  const judged = candidates.map((candidate) => ({ candidate, ...judge(offerTitle, candidate) })).sort((a, b) => b.score - a.score)
  const passed = judged.filter((j) => j.pass)
  if (!passed.length) {
    const best = judged[0]
    return { ok: false, reason: best.reason ?? 'low-coverage', best: best.candidate, score: best.score }
  }
  const [first, second] = passed
  if (second && second.candidate.id !== first.candidate.id && first.score - second.score < AMBIGUITY_GAP) {
    return { ok: false, reason: 'ambiguous', best: first.candidate, score: first.score }
  }
  return { ok: true, candidate: first.candidate, score: first.score }
}

/** Janela de preço: promo funda é normal, mas abaixo de 25% do mínimo ou acima de 115% do máximo é outro produto. */
export function priceWindowOk(offerPrice: number, series: readonly { price: number }[]): boolean {
  if (!(offerPrice > 0) || !series.length) return false
  const prices = series.map((p) => p.price).filter((p) => p > 0)
  if (!prices.length) return false
  return offerPrice >= 0.25 * Math.min(...prices) && offerPrice <= 1.15 * Math.max(...prices)
}
