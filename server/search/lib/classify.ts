import { relevanceScore, relevanceTier } from '../../../shared/searchRank'
import { analyzeValue, limitPuffValue } from '../../../shared/valueRank'
import { brandByKey, hostMatches, hostOf, resolveBrand } from '../../../shared/brands'
import { isProtectedSearchWord, searchWords, stressedIlSpellings, suggestSearchWord, wordEquivalence } from '../../../shared/searchTerms'
import { MAX_RELATED, isFurniturePuff, isSearchSynonym, rankByRelevance } from '../../../shared/relevance'
import { ACCESSORY, isConsoleOffer, norm, normalizeProductName, productAccessory, productSubject } from '../../../shared/text'
import { hasDiscount, SOFT_FILTER_MIN } from '../../../shared/discount'
import type { Deal, DealFilter, DealsResponse } from '../../../shared/types'
import { dedupeDeals, dropEmitted, emittedTokens } from '../../curate'

const STOP = new Set('a o as os de da do das dos em no na nos nas e com para por'.split(' '))
const VARIANTS = new Set('ti super pro max plus mini ultra lite fe xt xtx'.split(' '))
const UNIT_NAMES = new Map(Object.entries({
  litro: 'l', mililitro: 'ml', metro: 'm', centimetro: 'cm', milimetro: 'mm', polegada: 'pol',
  quilograma: 'kg', quilo: 'kg', grama: 'g', miligrama: 'mg', volt: 'v', watt: 'w', hertz: 'hz',
}))
const UNIT_WORDS = new RegExp('\\b(?:' + [...UNIT_NAMES.keys()].join('|') + ')s?\\b', 'g')
const UNITS = new Set('gb tb mb ml l hz khz mhz ghz w kw v mm cm m pol kg g mg mah percentual'.split(' '))
const SIZE_VALUE = String.raw`\b(\d{1,3}|pp|p|m|g|gg|xg|xgg|xs|s|l|xl|xxl)\b`
const LABELED_SIZE = new RegExp(String.raw`\b(?:tamanhos?|tam\.?|numerac(?:ao|oes))\s*[:=]?\s*${SIZE_VALUE}`, 'g')
const NEXT_LABELED_SIZE = new RegExp(String.raw`^\s*(?:/\s*|,\s+|(?:e|ou)\s+)${SIZE_VALUE}`)
const BARE_SIZE = new RegExp(SIZE_VALUE, 'g')
const SIZE_SUFFIX = new RegExp(String.raw`^\s*(?:%|[x×](?:\s*\d|\s+de\b)|[-/.][a-z0-9]|,\d|(?:por\s+cento|cento|percentual|reais|unidades?|un|(?:${[...UNIT_NAMES.keys()].join('|')})s?|${[...UNITS].join('|')})\b)`)
const SIZE_PREFIX = /(?:\b(?:sku|codigo|cod\.?|referencia|ref\.?|modelo|cupom|desconto)\s*[:#-]?\s*(?:n[º°o]\.?\s*)?|\br\$\s*|[a-z0-9][-/.]|\d,|\d\s*[x×]\s*)$/
const PACKAGE_PREFIX = /^(?:kit|combo|conjunto|pacote)\s+(?:(?:de|com)\s+)?/
const ACTIVITIES = /^(?:corridas?|caminhadas?|treinos?|trilhas?|ciclismo|natacao)$/
const DIMENSION_AXIS = String.raw`\d+(?:\.\d+)? (?:mm|cm|m|pol)\b`
const DIMENSIONS = new RegExp(String.raw`\b${DIMENSION_AXIS}(?: x ${DIMENSION_AXIS})+`, 'g')
const FITS = /\b(?:para|compativel com|compativeis com|reposicao (?:de|do|da))\b/
const COMPATIBILITY = /\b(?:compativel com|compativeis com|para uso (?:com|em))\b/

const VARIANT_PATTERN = [...VARIANTS].join('|')
const OMITTED = new RegExp(`\\bsem\\s+(?:((?:${VARIANT_PATTERN})\\b(?:\\s+(?:${VARIANT_PATTERN})\\b)*)|(${ACCESSORY.source})(?:\\s+protetor(?:a|es|as)?\\b)?)`, 'g')
const COMPUTER = /\b(?:notebook|laptop|desktop|computador|pc)\b/
const GPU = /\b(?:rtx|gtx|rx) \d{3,4}(?: (?:ti|super|xtx|xt))*\b/
const MODEL = /\b((?:iphone|pixel|ps|galaxy (?:s|a|m|note)) (\d+))((?: (?:pro|max|plus|mini|ultra|lite|fe))*)\b/g
const USED = /\b(?:usad[oa]|seminov[oa]|recondicionad[oa]|open box|reembalad[oa])\b/
const CONSOLE_REQUEST = /^(?:(?:console|sony) )*ps ?[1-5](?: (?:pro|slim|digital|standard|branco|preto|edicao|sony|\d+|tb|gb))*$/
const NOTEBOOK = /\b(?:notebooks?|laptops?)\b/
const PERIPHERAL = /\b(?:mouses?|teclados?|controles?|joysticks?|mochilas?|pastas?|bases?|webcams?|baterias?|telas?|memorias?|coolers?|carregador(?:es)?|suportes?)\b/
function notebookRole(text: string) {
  const name = text.replace(/\[[^\]]*\]/g, ' ')
  const device = NOTEBOOK.exec(name)
  if (!device) return undefined
  const prefix = name.slice(0, device.index)
  if (PERIPHERAL.test(prefix)) return 'accessory'
  const subject = prefix + productSubject(name.slice(device.index))
  // Um aposto pode dar o tipo depois da descrição do notebook: “Notebook com 50 atividades, brinquedo infantil”.
  const appositions = name.slice(device.index).split(/[,;–—]/).slice(1)
  if (/\b(?:brinquedo|infantil|educativo)\b/.test(subject) || appositions.some((part) => /^\s*brinquedo\b/.test(part))) return 'toy'
  if (/\b(?:caderneta|caderno|papelaria|notebook collection)\b/.test(subject)) return 'stationery'
  return 'computer'
}

function words(value: string, normalized = false): string[] {
  let text = normalized ? value : normalizeProductName(value)
  if (/\bcafeteiras?\b/.test(text)) text = text.replace(/\bexpresso\b/g, 'espresso')
  text = text.replace(/×/g, ' x ').replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*(?:%|(?:por\s+)?cento\b)/g, '$1 percentual')
    .replace(UNIT_WORDS, (word) => UNIT_NAMES.get(word) ?? UNIT_NAMES.get(word.slice(0, -1)) ?? word)
    .replace(LABELED_SIZE, '$1')
    .replace(/\b(\d+(?:\.\d+)?(?:\s*[x×]\s*\d+(?:\.\d+)?)+)\s*(mm|cm|m|pol)\b/g,
      (_all, axes: string, unit: string) => axes.split(/\s*[x×]\s*/).map((axis) => axis + ' ' + unit).join(' x '))
    .replace(/\b(?:acompanha|inclui|ganhe|inclus[oa]s?|incluid[oa]s?)\b/g, 'com')
    .replace(/\bfones?(?: de)? ouvido\b/g, 'fone')
    .replace(/air[ -]?fryer/g, 'airfryer')
    .replace(/\b(?:placa (?:de )?video|placa grafica)\b/g, 'gpu')
    .replace(/\b(?:nvidia(?: geforce)?|geforce) (?=(?:rtx|gtx)[ -]?\d)|\b(?:amd(?: radeon)?|radeon) (?=rx[ -]?\d)|\bapple (?=iphone)|\bsamsung (?=galaxy)/g, '')
    .replace(/\b([a-z]?\d+)\+(?![a-z0-9])/g, '$1 plus')
    .replace(/\blaptops?\b/g, 'notebook')
    .replace(/\bcapinhas?\b/g, 'capa')
    .replace(/\bporta[ -]?perfumes?\b/g, 'porta perfume')
    .replace(/\b(atomizador|borrifador)es\b/g, '$1')
    .replace(/\b(?:fones|notebooks|capas|peliculas|suportes|cabos|carregadores)\b/g, (w) => w.slice(0, -1))
  return (text.match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []).filter((w, i, tokens) =>
    !STOP.has(w) || (w.length === 1 && /^\d/.test(tokens[i + 1] ?? '')))
}

function sizeKey(value: string, suffix: string): string {
  return value + (/^\s*(us|eu|uk)\b/.exec(suffix)?.[1] ?? '')
}

function offerHasSizes(title: string, requested: string[]): boolean {
  const labeled = [...title.matchAll(LABELED_SIZE)]
  const available = new Set<string>()
  for (const match of labeled.length ? labeled : title.matchAll(BARE_SIZE)) {
    const prefix = title.slice(0, match.index)
    if (SIZE_PREFIX.test(prefix)) continue
    let suffix = title.slice(match.index + match[0].length)
    if (!labeled.length && /^[a-z]$/.test(match[1]) && /\d\s+$/.test(prefix)) continue

    const sizes = [match[1]]
    if (labeled.length) {
      // Uma lista rotulada enumera tamanhos; um intervalo não autoriza inferir os intermediários.
      for (let next = NEXT_LABELED_SIZE.exec(suffix); next; next = NEXT_LABELED_SIZE.exec(suffix)) {
        const rest = suffix.slice(next[0].length)
        // Uma medida após vírgula ou conjunção começa outra descrição; uma barra liga os valores.
        if (!next[0].trimStart().startsWith('/') && SIZE_SUFFIX.test(rest)) break
        sizes.push(next[1])
        suffix = rest
      }
    }
    if (SIZE_SUFFIX.test(suffix)) continue
    for (const size of sizes) available.add(sizeKey(size, suffix))
  }
  return requested.every((size) => available.has(size))
}

function variantAfter(tokens: string[], index: number): string {
  let end = index + 1
  while (VARIANTS.has(tokens[end])) end++
  return tokens.slice(index + 1, end).join(' ')
}

type Exclusions = { accessories: Set<string>; variants: Set<string> }

function withoutExclusions(value: string, excluded?: Exclusions): string {
  return value.replace(OMITTED, (_whole, variant: string | undefined, accessory: string | undefined) => {
    if (variant) excluded?.variants.add(variant)
    if (accessory) excluded?.accessories.add(words(accessory).join(' '))
    return ' '
  }).trim()
}

function isIncludedProduct(name: string, noun: string, firstToken: string | undefined, matchesWord: (wanted: string, offered: string) => boolean): boolean {
  if (!noun || /^\d/.test(noun) || UNITS.has(noun) || VARIANTS.has(noun)) return false
  if (firstToken === noun && name.startsWith(noun + ' ')) return false
  for (const marker of name.matchAll(/\b(?:com|acompanha|inclui|ganhe)\s+(?:(?:um|uma|o|a)\s+)?|\+\s*/g)) {
    const after = name.slice(marker.index + marker[0].length)
    const included = words(after)[0]
    if (included && matchesWord(noun, included) && !words(name.slice(0, marker.index)).some((w) => matchesWord(noun, w))) return true
  }
  return false
}

function requestedProduct(positive: string, original: string, excluded: Exclusions) {
  const query = words(positive)
  // Singular/plural conservam o começo da palavra. Palavras criadas pelas normalizações
  // ou sinônimos podem não aparecer no título e passam sempre pelo matcher completo.
  const anchors = query.filter((w) => /^[a-z]{5,}$/.test(w) && !isSearchSynonym(w, w)
    && !/^(?:console|espresso|notebook|percentu|airfryer)/.test(w))
    .map((w) => w.slice(0, Math.min(4, w.length - 3)))
  const text = query.join(' ')
  const spellings = query.some((word) => word.endsWith('il')) ? stressedIlSpellings(original) : undefined
  const equivalences = new Map(query.map((word) => [word, new Map<string, boolean>()]))
  function matchesWord(wanted: string, offered: string) {
    if (wanted === offered) return true
    const cache = equivalences.get(wanted)
    const hit = cache?.get(offered)
    if (hit !== undefined) return hit
    const match = !!wordEquivalence(spellings?.get(wanted) ?? wanted, offered) || isSearchSynonym(wanted, offered)
      || (wanted === 'fone' && /^(?:headphones?|headsets?|earbuds?)$/.test(offered))
    cache?.set(offered, match)
    return match
  }
  return {
    query, anchors, matchesWord, excluded, sizes: [...positive.matchAll(LABELED_SIZE)].map((match) => sizeKey(match[1], positive.slice(match.index + match[0].length))), dimensions: text.match(DIMENSIONS) ?? [], accessory: productAccessory(positive)?.role, notebook: notebookRole(positive),
    console: CONSOLE_REQUEST.test(text), gpu: GPU.exec(text)?.[0], computer: COMPUTER.test(text),
    models: [...text.matchAll(MODEL)], used: USED.test(text), puff: isFurniturePuff(positive),
  }
}

function prepareOffer(normalized: string, original: string) {
  const name = withoutExclusions(normalizeProductName(normalized))
  const tokens = words(name, true)
  const spellings = tokens.some((word) => word.endsWith('il')) ? stressedIlSpellings(original) : undefined
  return { name, tokens, spellings }
}

function matchProduct(request: ReturnType<typeof requestedProduct>, offer: ReturnType<typeof prepareOffer>, couldBeRelated: boolean) {
  const { query, gpu, models } = request
  const { name, tokens, spellings } = offer
  const matchesWord = spellings?.size
    ? (word: string, token: string) => request.matchesWord(word, spellings.get(token) ?? token)
    : request.matchesWord
  const head = query[0]
  const exact = query.length > 0 && query.every((word) =>
    (word === 'gpu' && gpu) || (word === 'console' && request.console) ||
    tokens.some((token) => matchesWord(word, token)))
  if (!exact && !couldBeRelated) return 'candidate'
  if (request.sizes.length && !offerHasSizes(name, request.sizes)) return 'incompatible'
  const t = tokens.join(' ')
  if (head !== 'porta' && Array.from(name.matchAll(/\bporta-([a-z]+)/g)).some((part) =>
    matchesWord(head, part[1]) && !words(name.slice(0, part.index)).some((w) => matchesWord(head, w)))) return 'incompatible'
  const fits = FITS.exec(name)
  if (fits && head) {
    const subject = words(name.slice(0, fits.index).replace(PACKAGE_PREFIX, ''), true)
    const subjectHead = subject[0]
    // A busca pode começar pela marca; a palavra de produto ainda deve identificar o sujeito do anúncio.
    if (subjectHead && !query.some((word) => matchesWord(word, subjectHead))) {
      const complement = words(name.slice(fits.index + fits[0].length), true)
      const mentionsQueryHead = (terms: string[]) => terms.some((word) => matchesWord(head, word))
      const queryProductInComplement = mentionsQueryHead(subject) && query.slice(1).some((word) =>
        /^[a-z]{3,}$/.test(word) && !UNITS.has(word) && !VARIANTS.has(word)
        && !ACTIVITIES.test(word) && complement.some((offered) => matchesWord(word, offered)))
      if (mentionsQueryHead(complement) || queryProductInComplement) return 'incompatible'
    }
  }
  if (request.dimensions.length) {
    const offeredDimensions: readonly string[] = t.match(DIMENSIONS) ?? []
    if (!request.dimensions.every((dimensions) => offeredDimensions.includes(dimensions))) return 'incompatible'
  }
  if (query.some((word, i) => word !== 'sem' && query[i - 1] !== 'sem' &&
    tokens.some((w, j) => w === 'sem' && matchesWord(word, tokens[j + 1] ?? '')) &&
    !tokens.some((w, j) => matchesWord(word, w) && tokens[j - 1] !== 'sem'))) return 'incompatible'
  if (isIncludedProduct(name.replace(PACKAGE_PREFIX, ''), head, tokens[0], matchesWord)) return 'incompatible'
  if (request.notebook && request.notebook !== notebookRole(name)) return 'incompatible'
  for (const phrase of request.excluded.accessories) if ((' ' + t + ' ').includes(' ' + phrase + ' ')) return 'incompatible'
  if (request.console && !isConsoleOffer(name)) return 'incompatible'
  if (models.length) {
    const offeredModels = [...t.matchAll(MODEL)]
    const excludedVariants = [...request.excluded.variants]
    const matchesModel = ([, model, , variant]: RegExpMatchArray) =>
      offeredModels.some(([, offeredModel, , offeredVariant]) =>
        offeredModel === model &&
        (variant === offeredVariant || (!variant && excludedVariants.length > 0)) &&
        !excludedVariants.some((excluded) => (offeredVariant + ' ').includes(' ' + excluded + ' ')))
    if (!models.every(matchesModel)) return 'incompatible'
  }
  if (gpu) {
    const subject = name.replace(/\bpara\s+(?:o\s+)?(?:pc|desktop|computador)\b/g, '')
    if (GPU.exec(t)?.[0] !== gpu || (COMPUTER.test(subject) && !request.computer)) return 'incompatible'
  }
  const accessory = productAccessory(name, true)
  let offeredAccessory = accessory?.role
  if (accessory && offeredAccessory === 'item' && head) {
    const prefix = name.slice(0, name.indexOf(accessory.term))
    // Alguns títulos listam o estojo ou cabo da caixa depois do aparelho, sem escrever “com”.
    if (!COMPATIBILITY.test(prefix) && head === 'fone' && words(prefix).some((w) => matchesWord(head, w))) offeredAccessory = 'included'
  }
  if (request.accessory ? offeredAccessory !== request.accessory : offeredAccessory === 'item') return 'incompatible'

  for (let i = 0; i < query.length; i++) {
    const word = query[i]
    if (word === 'gpu' && gpu) continue
    if (word === 'console' && request.console) continue
    if (!/^\d/.test(word)) continue
    const suffix = query[i + 1]
    if (UNITS.has(suffix) && !tokens.some((w, j) => w === word && tokens[j + 1] === suffix)) return 'incompatible'
    // "5060 Ti" ou "iPhone 15 Pro Max" identifica uma variante diferente do modelo base.
    const expected = variantAfter(query, i)
    const variantBoundToModel = request.excluded.variants.size && models.some(([, , number]) => number === word)
    if (!variantBoundToModel && !tokens.some((w, j) => w === word && variantAfter(tokens, j) === expected)) return 'incompatible'
  }
  return exact ? 'exact' : 'candidate'
}

const byPrice = (a: Deal, b: Deal) => a.price - b.price || (b.temperature ?? 0) - (a.temperature ?? 0)

function sortOffers(items: Deal[], request: ReturnType<typeof requestedProduct>, filter: DealFilter) {
  let candidates = items
  let relaxed: DealsResponse['relaxed'] = null
  for (const key of ['free', 'disc'] as const) {
    if (!filter[key]) continue
    const preferred = candidates.filter((d) => key === 'free' ? d.freeShipping : hasDiscount(d))
    if (preferred.length >= SOFT_FILTER_MIN) candidates = preferred
    else relaxed = key
  }
  const value = request.puff ? undefined : analyzeValue(candidates, request.query)
  const ranked = candidates.map((d) => {
    const offered = request.puff ? words(d.title) : []
    return {
      deal: d,
      used: Number(!request.used && USED.test(norm(d.title))),
      preferred: Number(!!filter.free && !!d.freeShipping) + Number(!!filter.disc && hasDiscount(d)),
      demoted: Number(value?.demoted.has(d.id) ?? false),
      known: Number(!request.puff && !!resolveBrand({ host: hostOf(d.sourceUrl) })),
      tier: value
        ? relevanceTier(relevanceScore(d, request.query, value.reference))
        : request.query.filter((word) => offered.some((token) => request.matchesWord(word, token))).length,
    }
  })
  ranked.sort((a, b) => a.used - b.used || b.preferred - a.preferred || b.tier - a.tier || a.demoted - b.demoted || b.known - a.known ||
    byPrice(a.deal, b.deal))
  return { deals: ranked.map((r) => r.deal), relaxed }
}

export function productSearch(q: string, filter: DealFilter, { deferRelatedSelection = false } = {}) {
  const excluded: Exclusions = { accessories: new Set(), variants: new Set() }
  const positive = withoutExclusions(norm(q), excluded)
  const term = positive
    .replace(/\bps[ -]+([1-5])\b/g, 'ps$1')
    .replace(/\b(rtx|gtx|rx)[ -]?(\d{3,4})(ti|super|xtx?)?\b/gi, (_, family: string, model: string, variant?: string) =>
      variant ? `${family} ${model} ${variant}` : `${family} ${model}`)
    .trim().slice(0, 80)
  const request = requestedProduct(positive, q, excluded)
  const titles = new Map<string, {
    normalized: string
    offer?: ReturnType<typeof prepareOffer>
  }>()
  function titleEntry(title: string) {
    let entry = titles.get(title)
    if (!entry) {
      entry = { normalized: norm(title) }
      titles.set(title, entry)
    }
    return entry
  }
  const normalizedTitle = (title: string) => titleEntry(title).normalized
  function plausible(intent: typeof request, title: string) {
    const { normalized } = titleEntry(title)
    return intent.anchors.every((prefix) => normalized.includes(prefix))
  }
  function classifyTitle(intent: typeof request, title: string, related: boolean, product: string) {
    if (!related && !plausible(intent, title)) return 'candidate'
    const entry = titleEntry(title)
    const offer = product === entry.normalized
      ? (entry.offer ??= prepareOffer(entry.normalized, title))
      : prepareOffer(product, product)
    return matchProduct(intent, offer, related)
  }
  const spellingWords = new Set<string>()
  for (const part of q.normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z0-9]+(?:[-_.][a-z0-9]+)*/gi) ?? []) {
    if (/\d/.test(part)) continue
    for (const word of searchWords(part)) {
      if (!isProtectedSearchWord(word) && request.query.includes(norm(word))) spellingWords.add(word)
    }
  }
  const store = brandByKey(filter.store)
  const max = filter.max ?? 0
  const matchesStore = (d: Deal) => {
    if (store) return store.hosts.some((host) => hostMatches(hostOf(d.sourceUrl) ?? '', host))
    return !filter.store || d.store.brand === filter.store || norm(d.store.name) === norm(filter.store)
  }
  const orderOffers = (items: Deal[]) => sortOffers(items, request, filter)
  const selectRelated = (items: Deal[], exact: Deal[]) => {
    const exactIds = new Set(exact.map((deal) => deal.id))
    const candidates = items.filter((deal) => !exactIds.has(deal.id))
    const available = dropEmitted(candidates, emittedTokens(exact, 'search-page'), 'search-page')
    return orderOffers(dedupeDeals(available, 'search-page').slice(0, MAX_RELATED))
  }
  return {
    term,
    selectRelated,
    sortOffers(items: Deal[]) {
      const ranked = orderOffers(items)
      return { ...ranked, deals: dedupeDeals(ranked.deals, 'search-page') }
    },
    mergeOffers: (items: Deal[]) => dedupeDeals(request.puff ? [...items].sort(byPrice) : items, 'search-candidates'),
    limitOffers: (items: Deal[]) => request.puff ? limitPuffValue(items, request.query) : items,
    classify(items: Deal[], { allowCorrection = true } = {}) {
      const eligible = items.filter((d) => (max <= 0 || d.price <= max) && matchesStore(d))
      let ranked = rankByRelevance(positive, eligible, (d, related, product) => classifyTitle(request, d.title, related, product), normalizedTitle, eligible.length)
      let usedCorrection = false
      if (allowCorrection && !ranked.exact.length && eligible.length && spellingWords.size) {
        const vocabulary = new Set(eligible.flatMap((deal) => searchWords(deal.title)))
        const replacements = new Map<string, string>()
        for (const word of spellingWords) {
          const key = norm(word)
          if (replacements.has(key)) continue
          const suggestion = suggestSearchWord(word, vocabulary)
          if (suggestion) replacements.set(key, suggestion)
        }
        if (replacements.size === 1) {
          const corrected = positive.replace(/[a-z0-9]+(?:[-_.][a-z0-9]+)*/g, (part) =>
            /\d/.test(part) ? part : part.replace(/[a-z]+/g, (word) => replacements.get(word) ?? word))
          const intent = requestedProduct(corrected, q, excluded)
          const candidates = eligible.filter((d) => plausible(intent, d.title))
          const retry = rankByRelevance(corrected, candidates, (d, _related, product) => classifyTitle(intent, d.title, false, product), normalizedTitle)
          if (retry.exact.length) {
            usedCorrection = true
            ranked = { ...retry, related: ranked.related }
          }
        }
      }
      const exact = orderOffers(dedupeDeals(ranked.exact, 'search-page'))
      const related = deferRelatedSelection
        ? { deals: ranked.related, relaxed: null }
        : selectRelated(ranked.related, exact.deals)
      return {
        ...(filter.related ? related : exact),
        /** As parecidas, sempre disponíveis: quem entrega a resposta decide se as mostra (sem exata, mostra). */
        relatedOffers: related,
        usedCorrection,
        exactMatches: exact.deals.length,
        relatedMatches: related.deals.length,
        matchQuality: exact.deals.length ? 'exact' as const : related.deals.length ? 'related' as const : 'none' as const,
      }
    },
  }
}
