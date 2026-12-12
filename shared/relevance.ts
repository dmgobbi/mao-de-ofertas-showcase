import { hyponymsOf, queryWordMatchesTitle, synonymGroup } from './ptSynonyms'
import { FRAGRANCE_CONTAINER, PARTICLES, norm, productAccessory, productSubject } from './text'
import { stripLeadingTags } from './title'

/**
 * Relevância de busca (pura, sem rede): separa o que casa com TODAS as palavras da busca (`exact`)
 * do que é só da mesma família de produto (`related`). Nunca completa com ofertas de outra categoria.
 */

/** Uma família agrupa alternativas. Sinônimos exatos são definidos separadamente. */
const FRAGRANCE = new Set('perfume perfumes colonia colonias eau edt edp parfum parfums fragrancia deocolonia'.split(' '))
const FRAGRANCE_FORMAT = /\b(amostras?|decants?|refis|refil)\b/
const FORMAT_COMPLEMENT = /^(?:amostras?|decants?|refis|refil) para /
const PACKAGE = /^(?:kit|combo|conjunto)\b/
/** Limpeza da casa “com perfume” (ex.: “Sabão Líquido Brilhante Perfume 3L”) não é perfume: nunca entra na família. */
const HOUSEHOLD = /^(?:sabao|sabaos|lava roupas?|amaciantes?|detergentes?|desinfetantes?|limpadores?|alvejantes?|multiusos?|aromatizadore?s?|odorizadore?s?|tira manchas)\b/
const WINE = new Set(['vinho', 'vinhos', 'wine'])
const BEER = new Set(['cerveja', 'cervejas', 'beer'])
const SPARKLING = new Set(['espumante', 'espumantes'])
const PUFF = /\b(?:puffs?|pufe?s?)\b/
const SEATING = String.raw`(?:poltronas?|rec(?:l)?amier?s?|sofas?|cadeiras?|chaises?)\b`
const OTHER_SEATING = new RegExp(String.raw`\b${SEATING}`)
const SEATING_BUNDLE = new RegExp(String.raw`(?:\b(?:com|acompanha|inclui|e|mais)\s+|\+\s*)(?:(?:\d+|uma?|puffs?|pufe?s?)\s+)*${SEATING}`)
const MAKEUP_PUFF = /\b(?:powder[ -]+puffs?\b|(?:puffs?|pufe?s?)\s+(?:de|para|pra)\s+(?:(?:aplicar|espalhar)\s+)?(?:po|maquiagem|base|make)\b|esponjas?\b.*\bpuffs?\b)/
const PUFF_PART = /\b(?:capas?|enchimento|moldes?|espumas?|tecidos?|pes?)\b/
const PACKAGE_TOKEN = /^(?:kits?|combos?|conjuntos?|pacotes?|\d+)$/
const SYNONYM_GROUP = new Map([FRAGRANCE, WINE, BEER, SPARKLING].flatMap((group) => [...group].map((word) => [word, group] as const)))
const FAMILIES = {
  perfume: FRAGRANCE,
  bebida: new Set([...WINE, ...BEER, ...SPARKLING, ...'bebida bebidas tinto tintos cabernet merlot chardonnay tannat prosecco champagne whisky vodka gin'.split(' ')]),
  cuidado: new Set('hidratante hidratantes locao locoes lotion lotions shampoo shampoos sabonete sabonetes'.split(' ')),
} as const
type Family = keyof typeof FAMILIES
const families = Object.entries(FAMILIES) as [Family, ReadonlySet<string>][]

const wordsOf = (normalized: string) => normalized.match(/[a-z0-9]+/g) ?? []

export function isFurniturePuff(text: string): boolean {
  const title = norm(stripLeadingTags(text)).replace(/^(?:kits?|combos?|conjuntos?)\s+(?:com|de)\s+/, '')
  const subject = productSubject(title)
  const puff = PUFF.exec(subject)
  return !!puff && !OTHER_SEATING.test(subject) && !SEATING_BUNDLE.test(title) && !MAKEUP_PUFF.test(title) && !/\bchaveiros?\b/.test(subject)
    && !PUFF_PART.test(subject.slice(0, puff.index))
}

/** Remove partículas e preserva letras e dígitos de modelos como Xbox Series X e iPhone 7. */
export function queryTokens(q: string): string[] {
  return [...new Set(wordsOf(norm(q)).filter((w) => !PARTICLES.has(w)))]
}

const stem = (w: string) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)

function fragranceFormat(title: string) {
  const subject = productSubject(title.split(/\+|\bsem\b/, 1)[0])
  const format = FRAGRANCE_FORMAT.exec(subject)?.[1]
  return format === 'refis' ? 'refil' : format && stem(format)
}

function withoutPackageMeasures(text: string) {
  return text.replace(/\b(?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:ml|l|g|kg|unidades?|un|pecas?|frascos?)\b/g, '').trim()
}

function fragranceIdentity(title: string) {
  return queryTokens(withoutPackageMeasures(productSubject(title)))
    .filter((word) => !FRAGRANCE.has(word) && !/^(?:linha|desodorante|masculino|feminino|unissex)$/.test(word))
}

function isFragranceKitAccessory(component: string) {
  if (/\b(?:com|acompanha|inclui)\b/.test(component) || productFamily(component)) return false
  if (/^necessaires?\b/.test(component)) return true
  const accessory = productAccessory(component, true)
  return accessory?.role === 'item' && /^(?:bolsas?|estojos?)\b/.test(component)
}

function fragranceProducts(title: string, format: ReturnType<typeof fragranceFormat>): string[] {
  const packageType = PACKAGE.exec(title)?.[0]
  if (!packageType || !title.includes('+')) {
    return productFamily(title) === 'perfume' && fragranceFormat(title) === format ? [title] : []
  }

  const description = title.slice(packageType.length).trim()
  const heading = /^[^:+]+:\s*/.exec(description)?.[0] ?? ''
  const line = withoutPackageMeasures(heading.replace(/:\s*$/, ''))
  const components = description.slice(heading.length).split(/\s*\+\s*/)
  return components.flatMap((component, index) => {
    if (fragranceFormat(component) !== format || (format && /\b(?:de brinde|como brinde|(?<!frete )gratis)\b/.test(component))) return []
    const family = productFamily(component)
    const genericComponent = /^(?:desodorante colonia|colonia|perfume|refil)\s+\d+\s*ml$/.test(component)
    const name = [packageType, genericComponent ? line : '', component].filter(Boolean).join(' ')
    if (family === 'perfume') return [name]
    if (!family && format === 'refil' && /\b\d+\s*ml\b/.test(component)) {
      const otherProducts = components.filter((other, otherIndex) =>
        otherIndex !== index && (!line || !isFragranceKitAccessory(other)))
      const [pairedProduct] = otherProducts
      if (otherProducts.length === 1 && productFamily(pairedProduct) === 'perfume' && !fragranceFormat(pairedProduct)) {
        if (!genericComponent) return [name + ' perfume']
        const headingIdentity = fragranceIdentity(line)
        const bottleIdentity = fragranceIdentity(pairedProduct)
        if (!headingIdentity.length) return [name + ' ' + withoutPackageMeasures(productSubject(pairedProduct))]
        if (!bottleIdentity.length || headingIdentity.every((word) => bottleIdentity.includes(word))) return [name + ' perfume']
        const confirmed = bottleIdentity.every((word) => headingIdentity.includes(word)) ? bottleIdentity : []
        return [[packageType, component, ...confirmed, 'perfume'].join(' ')]
      }
    }
    return []
  })
}

function productFamily(normalized: string): Family | 'recipiente' | undefined {
  if (FRAGRANCE_CONTAINER.test(normalized)) {
    const accessory = productAccessory(normalized, true)
    if (accessory?.role === 'item' && FRAGRANCE_CONTAINER.test(accessory.term)) return 'recipiente'
  }
  if (HOUSEHOLD.test(productSubject(normalized))) return undefined
  const target = normalized.replace(FORMAT_COMPLEMENT, '')
  if (target !== normalized && wordsOf(productSubject(target)).some((word) => FRAGRANCE.has(word))) return 'perfume'
  for (const word of wordsOf(productSubject(normalized))) {
    const family = families.find(([, terms]) => terms.has(word))
    if (family) return family[0]
  }
}

export function isSearchSynonym(token: string, other: string): boolean {
  const group = SYNONYM_GROUP.get(token) ?? SYNONYM_GROUP.get(stem(token))
  if (group && (group.has(other) || group.has(stem(other)))) return true
  // Grafias e sinônimos do varejo BR (corino ≈ courino, puff ≈ puf…): mesma fonte do filtro das lojas.
  return queryWordMatchesTitle(token, other)
}

function tokenHits(qt: string, words: string[]): boolean {
  const q = stem(qt)
  return words.some((w) => {
    const s = stem(w)
    return s === q || (q.length >= 4 && s.startsWith(q)) || isSearchSynonym(qt, w)
  })
}

/** Termo mais amplo para “Buscar só …”: a palavra da família (ex.: perfume) se houver; senão a primeira. `null` com 1 palavra. */
export function broaderTerm(q: string): string | null {
  const tokens = queryTokens(q)
  if (tokens.length < 2) return null
  // Embalagem não é produto: “kit puff de courino” alarga para “puff”, nunca para “kit”.
  return tokens.find((t) => FAMILIES.perfume.has(t) || FAMILIES.bebida.has(t)) ?? tokens.find((t) => !PACKAGE_TOKEN.test(t)) ?? tokens[0]
}

export type Rankable = { title: string }
export type Ranked<T> = { exact: T[]; related: T[]; quality: 'exact' | 'related' | 'none' }

export const MAX_RELATED = 30

type ProductMatch = 'exact' | 'candidate' | 'incompatible'

export function rankByRelevance<T extends Rankable>(q: string, deals: T[], productMatch?: (deal: T, couldBeRelated: boolean, product: string) => ProductMatch, normalizedTitle = norm, relatedLimit = MAX_RELATED): Ranked<T> {
  const tokens = queryTokens(q)
  if (!tokens.length) return { exact: [], related: [], quality: 'none' }
  const query = norm(q)
  const puff = isFurniturePuff(query)
  const qFamily = productFamily(query)
  const requestedFragranceFormat = qFamily === 'perfume' ? fragranceFormat(query) : undefined
  const exact: { d: T; score: number }[] = []
  const related: { d: T; score: number }[] = []

  for (const d of deals) {
    const title = normalizedTitle(d.title)
    if (puff && !isFurniturePuff(title)) continue
    if (qFamily && qFamily !== 'perfume' && productFamily(title) !== qFamily) continue
    const products = qFamily === 'perfume' ? fragranceProducts(title, requestedFragranceFormat) : [title]
    let exactScore = -1
    let relatedScore = -1
    for (const product of products) {
      const titleWords = wordsOf(product)
      const hits = tokens.filter((t) => tokenHits(t, titleWords)).length
      const couldBeRelated = !!qFamily || (puff
        ? tokens.some((token) => !PUFF.test(token) && !PACKAGE_TOKEN.test(token) && tokenHits(token, titleWords))
        : hits >= 2)
      const match = productMatch?.(d, couldBeRelated, product)
      if (match === 'incompatible') continue
      if (match === 'exact' || (!match && hits === tokens.length)) exactScore = Math.max(exactScore, hits)
      else if (couldBeRelated) relatedScore = Math.max(relatedScore, hits)
    }
    if (exactScore >= 0) exact.push({ d, score: exactScore })
    else if (relatedScore >= 0) related.push({ d, score: relatedScore })
  }

  // Estável: dentro do mesmo score mantém a ordem do feed (já vem por relevância/temperatura).
  const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score
  const ex = exact.sort(byScore).map((x) => x.d)
  const re = related.sort(byScore).map((x) => x.d).slice(0, relatedLimit)
  return { exact: ex, related: re, quality: ex.length ? 'exact' : re.length ? 'related' : 'none' }
}

/* ----------------------------------------------------------------------------
 * Origem da carta e filtro rígido do fallback VTEX (antes em vtexRelevance.ts).
 * A família de perfume da busca da comunidade NÃO inclui "desodorante";
 * o filtro de loja sim — unificar os conjuntos mudaria o ranking.
 * -------------------------------------------------------------------------- */

/** Origem honesta da carta: loja ao vivo (VTEX) vs oferta da comunidade. */
export function dealOrigin(deal: { origin?: 'community' | 'store'; source?: string }): 'community' | 'store' {
  if (deal.origin === 'store' || deal.origin === 'community') return deal.origin
  return deal.source === 'vtex' || deal.source === 'shopify' || deal.source === 'shopee' ? 'store' : 'community'
}

export const isStoreDeal = (deal: { origin?: 'community' | 'store'; source?: string }) => dealOrigin(deal) === 'store'

/**
 * Rótulo de origem da carta (#101): `catalog` = catálogo público das lojas; `store` = vitrine ao vivo; `community` = Pelando/Gatry.
 * O pacote compartilhado não guarda `catalog` nem a fonte 'catalog' (vira 'pelando'), mas o id `cat:` sobrevive: sem ele,
 * uma carta do catálogo diria “Comunidade” no pacote.
 */
export type DealOriginKind = 'catalog' | 'store' | 'community'
export function dealOriginKind(deal: { id?: string; catalog?: unknown; origin?: 'community' | 'store'; source?: string }): DealOriginKind {
  if (deal.catalog || deal.source === 'catalog' || deal.id?.startsWith('cat:')) return 'catalog'
  return dealOrigin(deal)
}

const STORE_STOP = new Set('a o as os de da do das dos em no na nos nas e com para por um uma uns umas'.split(' '))
const STORE_FRAGRANCE = new Set([...FRAGRANCE, 'desodorante', 'desodorantes'])
const AIRFRYER = new Set(['airfryer', 'airfryers', 'fritadeira', 'fritadeiras'])

const STORE_WINE = /\b(?:vinho|vinhos|wine|tinto|tintos|cabernet|merlot|tannat|espumante|champanhe|champagne|safra)\b/
const STORE_FURNITURE = /\b(?:guarda[- ]?roupas?|rack|poltrona|poltronas|cama|camas|comoda|comodas|mesa|mesas|sofa|sofas|estante|estantes|cabeceira|painel|aparador|movel|moveis)\b/
const STORE_HAIR = /\b(?:tintura|tinturas|coloracao|coloracoes|maxton|henna)\b/
const STORE_PET = /\b(?:areia higienica|areia sanitaria|racao|racoes|petisco|petiscos|coleira|coleiras)\b/

const SYNONYMS = new Map<string, ReadonlySet<string>>()
function addSynonyms(words: Iterable<string>) {
  const group = new Set([...words].map(norm))
  for (const word of group) SYNONYMS.set(word, group)
}
addSynonyms(STORE_FRAGRANCE)
addSynonyms(AIRFRYER)

const storeTokens = (text: string) => norm(text)
  .replace(/\bplay\s?station[ -]?([1-5])\b/g, 'ps$1')
  .replace(/\bps[ -]([1-5])\b/g, 'ps$1')
  .replace(/\bair[ -]fryer\b/g, 'airfryer')
  .match(/[a-z0-9]+/g)?.filter((w) => w.length > 1 && !STORE_STOP.has(w)) ?? []

function hasStoreToken(haystack: Set<string>, token: string): boolean {
  const group = SYNONYMS.get(token)
  if (group) return [...group].some((word) => haystack.has(word))
  if (haystack.has(token)) return true
  // Singular/plural e grafias do varejo BR (“puffs courino” ≈ “Puff Corino”).
  const pt = synonymGroup(token)
  if (pt && pt.some((word) => haystack.has(word) || haystack.has(word + 's'))) return true
  const narrower = hyponymsOf(token)
  if (narrower.some((word) => haystack.has(word) || haystack.has(word + 's'))) return true
  if (haystack.has(stem(token)) || haystack.has(token + 's')) return true
  if (token === 'air' || token === 'fryer') return haystack.has('airfryer') || haystack.has('fritadeira')
  return false
}

/**
 * Filtro rígido de título/marca para o fallback VTEX.
 * Ex.: "perfume malbec" mantém colônias Malbec e recusa vinho, móvel e Antonio Banderas.
 */
export function isRelevantStoreProduct(query: string, title: string, brand = ''): boolean {
  const qTokens = storeTokens(query)
  if (!qTokens.length) return false
  const hay = new Set(storeTokens(`${title} ${brand}`))
  const text = norm(`${title} ${brand}`)

  const distinctive = qTokens.filter((w) => !STORE_FRAGRANCE.has(w) && !AIRFRYER.has(w) && w.length >= 4)
  const required = distinctive.length ? distinctive : qTokens
  // “airfryer” (junto) casa com o título “Air Fryer” (separado): é a grafia mais comum da busca e do produto.
  const airFryerSplit = hay.has('air') && hay.has('fryer')
  if (!required.every((token) => hasStoreToken(hay, token) || (AIRFRYER.has(token) && airFryerSplit))) return false

  if (qTokens.some((w) => STORE_FRAGRANCE.has(w))) {
    if (STORE_WINE.test(text) || STORE_FURNITURE.test(text) || STORE_HAIR.test(text) || STORE_PET.test(text)) return false
  }
  if (qTokens.some((w) => AIRFRYER.has(w) || w === 'air' || w === 'fryer')) {
    const hasFryer = [...AIRFRYER].some((w) => hay.has(w)) || hay.has('air') && hay.has('fryer')
    if (!hasFryer) return false
  }
  return true
}

const SIMILAR_STOP = new Set('de da do das dos para por com sem em no na nos nas um uma e ou a o as os kit combo novo nova original oficial'.split(' '))
const simTokens = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 2 && !SIMILAR_STOP.has(w))
const sameToken = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))

/**
 * Guarda do “Parecidos”: uma carta só entra se dividir com o termo de origem pelo menos 2 palavras de produto
 * (ou a única, quando o termo tem uma só). Impede deriva de categoria — ex.: Switch OLED → Pop It, ou console
 * retrô genérico — mesmo quando o servidor cai em correção/recuperação ou nas mais quentes.
 */
export function similarEnough(anchor: string, candidateTitle: string): boolean {
  const want = [...new Set(simTokens(anchor))]
  if (!want.length) return true
  const have = simTokens(candidateTitle)
  const hits = want.filter((w) => have.some((h) => sameToken(w, h))).length
  return hits >= Math.min(2, want.length)
}
