import { canonicalQuery, synonymGroup } from './ptSynonyms'
import { median } from './searchRank'
import { norm } from './text'
import { stripLeadingTags } from './title'

/**
 * Valor na busca (pura e determinística): impede que o mesmo produto em onze cores, ou um kit de luxo, enterre as ofertas acessíveis.
 *  1. Colorway: ofertas da MESMA loja cujo título só difere em cor/material são o mesmo modelo; só as 2 mais baratas ficam na frente.
 *     (Lojas diferentes com o mesmo título continuam lado a lado: é comparação de preço, não duplicata.)
 *  2. Faixa: o preço de referência vem dos MODELOS (um preço por modelo, não por carta, e sem a loja: o mesmo kit revendido
 *     no Le Biscuit e no Carrefour conta uma vez), então onze cores em duas lojas não puxam a mediana.
 *  3. Outlier: modelo muito acima da mediana dos modelos é rebaixado (não apagado).
 * Quem pediu uma cor/material (“courino”) não o perde na chave: a palavra pedida continua distinguindo modelos.
 */

export type ValueDeal = { id: string; title: string; price: number; store: { slug?: string; name?: string } }

const COLOR_WORDS = new Set((
  'preto preta branco branca bege cinza chumbo grafite azul marinho petroleo turquesa verde musgo oliva vermelho vinho bordo amarelo mostarda laranja ' +
  'terracota rosa salmao roxo lilas marrom cafe caramelo chocolate mel creme off nude areia fendi dourado dourada prata cobre rose gelo perola ' +
  'cru crua menta escuro escura claro clara camel whisky natural champagne avela fume black white gray grey'
).split(' '))
const MATERIAL_WORDS = new Set('linho linen suede veludo boucle chenille jacquard camurca tecido sintetico couro napa pu courino corino courinho corinho courissimo corissimo'.split(' '))
const FINISH_WORDS = new Set([...COLOR_WORDS, ...MATERIAL_WORDS, 'cor'])

const stem = (w: string) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
const wordsOf = (s: string) => norm(s).match(/[a-z0-9]+/g) ?? []

/** Palavras da busca (e seus sinônimos/plurais) que NÃO podem ser descartadas da chave do modelo. */
function keptWords(query: readonly string[]): Set<string> {
  const keep = new Set<string>()
  for (const raw of query) {
    for (const w of wordsOf(raw)) {
      keep.add(w)
      keep.add(stem(w))
      for (const s of synonymGroup(w) ?? []) keep.add(s)
    }
  }
  return keep
}

/** Chave do produto: título sem cor/material (exceto os pedidos na busca). */
export function productKey(deal: Pick<ValueDeal, 'title'>, query: readonly string[] = []): string {
  const keep = keptWords(query)
  const stemmedKeep = new Set([...keep].map(stem))
  return wordsOf(deal.title).filter((w) => keep.has(w) || stemmedKeep.has(stem(w)) || !(FINISH_WORDS.has(w) || FINISH_WORDS.has(stem(w)))).join(' ')
}

/** Chave do modelo: loja + {@link productKey}. */
export function modelKey(deal: Pick<ValueDeal, 'title' | 'store'>, query: readonly string[] = []): string {
  return `${norm(deal.store.slug || deal.store.name || '')}|${productKey(deal, query)}`
}

export const MAX_PER_MODEL = 2
/** Menos de 3 modelos não formam faixa: nada é outlier. */
export const MIN_MODELS_FOR_CAP = 3
export const OUTLIER_FACTOR = 2.5

export type ValueAnalysis = {
  /** Mediana da metade mais barata dos modelos: o “normal” acessível da busca (base da regra de peça/consumível). */
  reference: number
  /** Mediana de todos os modelos: base do teto de outlier. */
  modelMedian: number
  /** Teto de outlier (0 = sem teto). */
  cap: number
  dupes: Set<string>
  outliers: Set<string>
  /** dupes ∪ outliers: rebaixados na ordenação. */
  demoted: Set<string>
}

export function analyzeValue(deals: readonly ValueDeal[], query: readonly string[] = []): ValueAnalysis {
  const groups = new Map<string, ValueDeal[]>()
  for (const d of deals) {
    const key = modelKey(d, query)
    const list = groups.get(key)
    if (list) list.push(d)
    else groups.set(key, [d])
  }
  const dupes = new Set<string>()
  const cheapestByProduct = new Map<string, number>()
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => a.price - b.price || (a.id < b.id ? -1 : 1))
    const product = productKey(sorted[0], query)
    const seen = cheapestByProduct.get(product)
    if (seen === undefined || sorted[0].price < seen) cheapestByProduct.set(product, sorted[0].price)
    for (const d of sorted.slice(MAX_PER_MODEL)) dupes.add(d.id)
  }
  const modelPrices = [...cheapestByProduct.values()]
  const ascending = [...modelPrices].sort((a, b) => a - b)
  const reference = median(ascending.slice(0, Math.ceil(ascending.length / 2)))
  const modelMedian = median(ascending)
  const cap = ascending.length >= MIN_MODELS_FOR_CAP && modelMedian > 0 ? modelMedian * OUTLIER_FACTOR : 0
  const outliers = new Set(cap ? deals.filter((d) => d.price > cap).map((d) => d.id) : [])
  return { reference, modelMedian, cap, dupes, outliers, demoted: new Set([...dupes, ...outliers]) }
}

/** Rebaixa (sem apagar) o que {@link analyzeValue} marcou: ordem relativa preservada dentro de cada metade. */
export function demoteValueNoise<T extends ValueDeal>(deals: readonly T[], query: readonly string[] = []): T[] {
  const { demoted } = analyzeValue(deals, query)
  return [...deals.filter((d) => !demoted.has(d.id)), ...deals.filter((d) => demoted.has(d.id))]
}

const KIT_COUNT = /\b(?:kits?|combos?|conjuntos?)\s+(?:(?:de|com)\s+)?(?:0*(\d+)\b|dois\b|duas\b)/
const FORM = /\b(?:redond[oa]s?|quadrad[oa]s?|oval|retangular|triangular|cilindric[oa]s?)\b/g
const DIMENSIONS = /\b\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)*\s*(?:cm|mm|m|kg|pol)\b/g
const FEATURES = /\b(?:bau|infantil|casal|gigante|gota|bola|dobravel|impermeavel|giratori[oa]|com encosto|com bracos)\b/g
const COLOR_PRICE_RATIO = 1.05
const PUFF_MATERIALS = new Set([...MATERIAL_WORDS, 'vinil', 'poliester', 'sarja', 'madeira', 'plastico'])

function puffSpecs(title: string, words: string[]): string {
  const kit = KIT_COUNT.exec(title)
  const quantity = kit ? Number(kit[1] ?? 2) : /\b(?:kits?|combos?|conjuntos?|puffs|pufes)\b/.test(title) ? 'kit' : 1
  const materials = [...new Set(words.filter((word) => PUFF_MATERIALS.has(word)))].sort()
  const form = (title.match(FORM) ?? []).map((part) => part.replace(/[oa]s?$/, '')).sort()
  const dimensions = (title.match(DIMENSIONS) ?? []).map((part) => part.replace(/\s/g, '').replaceAll('×', 'x').replaceAll(',', '.')).sort()
  return JSON.stringify([quantity, materials, form, dimensions, (title.match(FEATURES) ?? []).sort()])
}

export function limitPuffValue<T extends ValueDeal>(offers: T[], query: readonly string[]): T[] {
  if (offers.length < 3 || query.some((word) => COLOR_WORDS.has(stem(word)))) return offers

  const details = offers.map((deal) => {
    const title = norm(stripLeadingTags(deal.title))
    const words = wordsOf(title).map(canonicalQuery)
    const tokens = words.filter((word) => word !== 'cor' && !COLOR_WORDS.has(stem(word)))
    const product = tokens.join(' ')
    const model = JSON.stringify([deal.store.slug ?? deal.store.name, product])
    return { deal, model, product, specs: puffSpecs(title, words) }
  })
  const bySpecs = new Map<string, Map<string, number>>()
  for (const { deal, product, specs } of details) {
    const prices = bySpecs.get(specs) ?? new Map<string, number>()
    prices.set(product, Math.min(prices.get(product) ?? Infinity, deal.price))
    bySpecs.set(specs, prices)
  }
  const caps = new Map<string, number>()
  for (const [specs, modelPrices] of bySpecs) {
    const prices = [...modelPrices.values()].sort((a, b) => a - b)
    if (prices.length >= MIN_MODELS_FOR_CAP) {
      caps.set(specs, median(prices.slice(0, Math.ceil(prices.length / 2))) * OUTLIER_FACTOR)
    }
  }

  const selected = new Map<string, number[]>()
  return details.filter(({ deal, model, specs }) => {
    if (deal.price > (caps.get(specs) ?? Infinity)) return false
    const prices = selected.get(model) ?? []
    const near = prices.filter((price) => Math.max(price, deal.price) <= COLOR_PRICE_RATIO * Math.min(price, deal.price))
    if (near.length >= MAX_PER_MODEL) return false
    prices.push(deal.price)
    selected.set(model, prices)
    return true
  }).map(({ deal }) => deal)
}
