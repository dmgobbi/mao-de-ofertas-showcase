import { CHIPS, chipById } from '../../../shared/chips'
import { discountOf, hasDiscount, hasVerifiableDiscount, preferVerifiableDiscounts, SOFT_FILTER_MIN } from '../../../shared/discount'
import { norm } from '../../../shared/text'
import { imageUrlUsable } from '../../../shared/imageHosts'
import type { Deal, DealFilter, DealSource, DealsResponse, PublicDeal, SearchSources } from '../../../shared/types'
import { getSnapshot, KV_FRESH_MS, peekSnapshot, readWarmDeals } from '../../cache'
import { curateHottestDeck, dedupeDeals, dropEmitted, emittedTokens } from '../../curate'
import { STORE_MAX_PAGES, decodeCursor, encodeCursor, withCatalogCursor, type StoreRetry } from '../../cursor'
import type { Ctx, Env } from '../../env'
import { enrichCoupons } from '../../coupons'
import { monetize } from '../../monetize'
import { pageOf } from '../../pelando'
import { productSearch } from './classify'
import { fetchChip, fetchGatry, fetchHottest, fetchSearch, type Snapshot } from '../../upstream'
import { searchLiveStores, type LiveStoreStatus } from './stores'
import { shopeeCredentials } from './shopee'
import { STORE_SEARCH_MIN_EXACT, storeSearchLinks } from './storeSearch'
import { createShortlinkResolver } from '../../shortlinks'
import { isBlockedUrl } from '../../../shared/merchants'
import { shopeeProductKey } from '../../../shared/shopeeUrls'
import { canonicalQuery } from '../../../shared/ptSynonyms'
import { isConsoleOffer } from '../../../shared/text'
import { isStoreDeal } from '../../../shared/relevance'
import { stripLeadingTags, stripStoreSuffix } from '../../../shared/title'
import { classifyCategory } from '../../../shared/categories'
import { looksLikePart } from '../../../shared/anchor'
import { blendVerified } from '../../blend'
import { isDigitalDeal } from '../../curate'
import { verifiedPool } from '../../verifiedPool'
import { signalsFor } from '../../recsysStats'
import { priceHistoryFor } from '../../priceHistory/serve'
import { toPublicHistory } from '../../../shared/priceHistory'
import { rankHottest } from '../../../shared/feedRank'
import { catalogDeckOn } from '../../catalog/limits'
import { neverFor, pickSimilar, similarCheck, similarFamily, SIMILAR_MIN, SIMILAR_TOTAL, titleHasAllWords } from './similar'
import { catalogByCategory, catalogWindow, interleaveCatalog } from '../../catalog/serve'

type Family = { kind: 'hottest' } | { kind: 'chip'; id: string } | { kind: 'search'; q: string }
type Observation = { fetchedAt: number; stale: boolean }
const hasAllowedSource = (deal: Deal) => !isBlockedUrl(deal.sourceUrl)

function familyOf(f: DealFilter): Family {
  const chip = chipById(f.chip)
  if (chip && chip.terms.length) return { kind: 'chip', id: chip.id }
  if (f.q && norm(f.q)) return { kind: 'search', q: f.q.trim() }
  return { kind: 'hottest' }
}

const keyOf = (fam: Family, cursor?: string | null) => {
  const base = fam.kind === 'hottest' ? 'hottest' : fam.kind === 'chip' ? `chip:${fam.id}` : `search:${norm(fam.q)}`
  return cursor ? `${base}@${cursor}` : base
}

/** Expansão de links curtos no caminho do usuário: KV primeiro; rede só dentro de um orçamento curto (o cron faz o grosso). */
export const REQUEST_SHORTLINK_BUDGET_MS = 1_000
export const REQUEST_SHORTLINK_MAX_FETCHES = 4

/** Envolve um fetcher do upstream: o snapshot que entra em cache já sai com o sourceUrl canônico (a.co → /dp/{ASIN}). */
function withShortlinks(env: Env, fetcher: () => Promise<Snapshot>): () => Promise<Snapshot> {
  return async () => {
    const snap = await fetcher()
    try {
      const resolver = createShortlinkResolver({ kv: env.KV, budgetMs: REQUEST_SHORTLINK_BUDGET_MS, maxFetches: REQUEST_SHORTLINK_MAX_FETCHES })
      return { ...snap, deals: await resolver.resolveDeals(snap.deals) }
    } catch {
      return snap
    }
  }
}

function fetcherOf(env: Env, fam: Family, cursor?: string | null): () => Promise<Snapshot> {
  if (fam.kind === 'hottest') return withShortlinks(env, () => fetchHottest(cursor))
  if (fam.kind === 'chip') return withShortlinks(env, () => fetchChip(fam.id))
  return withShortlinks(env, () => fetchSearch(fam.q, cursor))
}


/** max e loja são filtros duros; frete grátis e desconto são “soft” (os feeds raramente trazem esses campos). */
export function applyFilters(deals: Deal[], f: DealFilter): { deals: Deal[]; relaxed: 'free' | 'disc' | null } {
  let out = deals
  let relaxed: 'free' | 'disc' | null = null
  if (f.max && f.max > 0) out = out.filter((d) => d.price <= f.max!)
  if (f.store) out = out.filter((d) => d.store.brand === f.store || norm(d.store.name) === norm(f.store!))
  if (f.free) {
    const yes = out.filter((d) => d.freeShipping)
    if (yes.length >= SOFT_FILTER_MIN) out = yes
    else {
      out = [...yes, ...out.filter((d) => !d.freeShipping)]
      relaxed = 'free'
    }
  }
  if (f.disc) {
    const yes = out.filter(hasDiscount).sort((a, b) => discountOf(b) - discountOf(a))
    if (yes.length >= SOFT_FILTER_MIN) out = yes
    else {
      const rest = out.filter((d) => !hasDiscount(d)).sort((a, b) => (b.temperature ?? 0) - (a.temperature ?? 0))
      out = [...yes, ...rest]
      relaxed = 'disc'
    }
  }
  return { deals: out, relaxed }
}

/** Filtros duros (preço máximo e loja) aplicados às cartas do catálogo antes de entrarem na mão. */
const passesHard = (d: Deal, f: DealFilter) =>
  (!f.max || f.max <= 0 || d.price <= f.max) && (!f.store || d.store.brand === f.store || norm(d.store.name) === norm(f.store))

/** Deck "Em alta": ordem por qualidade real (histórico de preço, frescor), sem "de" inflado e com variedade de lojas. */
function hottestRanked(deals: PublicDeal[], on: boolean, now = Date.now()): PublicDeal[] {
  return on ? rankHottest(deals, now).deals : deals
}

export function toPublic(d: Deal, env: Env): PublicDeal {
  const { sourceUrl, affiliateUrl, catalog, ...rest } = d
  const store = isStoreDeal(d)
  // Vitrine ao vivo: o selo já diz a loja; o sufixo “Insider Store” no título é só repetição.
  // Comunidade: some o prefixo “[Loja]”/“[Cupom]”; o título cru segue em `titleRaw` (a condição de preço lê dele).
  const title = store ? stripStoreSuffix(d.title, d.store) : stripLeadingTags(d.title)
  const digital = isDigitalDeal(d)
  const signals = signalsFor(d.id)
  // Carta do catálogo: o histórico já veio montado na publicação (só vale com selo); as demais leem o resumo.
  // Sem série própria/Keepa BR, o resumo do histórico de preço (Zoom, coleta antiga) ainda pode confirmar a queda.
  const ownSeries = catalog?.ph?.kind === 'series' && catalog.ph.chip ? catalog.ph : undefined
  const fallback = catalog && !ownSeries ? priceHistoryFor(d, env) : undefined
  const fromSummary = fallback?.kind === 'series' && fallback.chip ? fallback : undefined
  const priceHistory = catalog ? ownSeries ?? fromSummary : priceHistoryFor(d, env)
  const shopeeKey = d.source === 'shopee' ? shopeeProductKey(sourceUrl) : null
  return {
    ...rest,
    title,
    ...(title !== d.title && !store ? { titleRaw: d.title } : {}),
    category: classifyCategory(d.title, d.store.brand) ?? undefined,
    ...(digital ? { digital: true } : {}),
    ...(signals ? { signals } : {}),
    ...(priceHistory ? { priceHistory: toPublicHistory(priceHistory) } : {}),
    ...(catalog ? { catalog: { tier: fromSummary ? ('A' as const) : catalog.tier, ...(catalog.endsAt ? { endsAt: catalog.endsAt } : {}) } } : {}),
    ...(shopeeKey ? { shopeeProductKey: shopeeKey } : {}),
    url: monetize(sourceUrl, d.store, env, { source: d.source, shopeeOfferUrl: affiliateUrl }),
    proofUrl: d.source === 'pelando' && d.slug ? `https://www.pelando.com.br/d/${d.slug}` : undefined,
  }
}

/** Ofertas físicas do feed “Em alta” já em cache (nunca bloqueia: sem snapshot, vazio) que pertencem à categoria. */
async function hottestOfCategory(env: Env, ctx: Ctx, category: string): Promise<Deal[]> {
  try {
    const { snap } = await getSnapshot(env, ctx, 'hottest', withShortlinks(env, () => fetchHottest(null)))
    return snap.deals.filter((d) => !isDigitalDeal(d) && classifyCategory(d.title, d.store.brand) === category)
  } catch {
    return []
  }
}

/** Posição além do fim do catálogo: a Comunidade ainda tem páginas, o catálogo já entregou tudo. */
const CATALOG_END = 999_999
const POOL_MAX_AGE_MS = 30 * 60_000
const WARM_CHIP_KEYS = CHIPS.filter((c) => c.terms.length).map((c) => `chip:${c.id}`)
const SEARCH_POOL_MAX_DEALS = 400
/** Quantas posições do catálogo publicado a busca fina olha atrás de parecidas (as 10 primeiras fatias do KV, memoizadas por isolate). */
const SIMILAR_CATALOG_SCAN = 2_000
const SEARCH_RECOVERY_MAX_DEALS = 60
/** Abaixo disto, a busca também olha o feed do Gatry. */
const MIN_EXACT_BEFORE_GATRY = 3
const isPs5ConsoleOrBundle = (title: string) => {
  const canonical = canonicalQuery(title)
  return /\bps5\b/.test(canonical) && (
    isConsoleOffer(title) || /\b(?:kit|bundle|combo)\b.*\bconsole\b.*\bps5\b/.test(canonical)
  )
}

/** Feed do Gatry (cache curto, igual ao da busca): falha de rede não atrapalha a busca principal. */
async function gatryCandidates(env: Env, ctx: Ctx, collected: Deal[], delivered: ReadonlySet<string>): Promise<(Observation & { deals: Deal[] }) | null> {
  try {
    const { snap, stale } = await getSnapshot(env, ctx, 'search:~gatry-feed', withShortlinks(env, () => fetchGatry()))
    const candidates = dropEmitted(snap.deals, emittedTokens(collected, 'search-candidates'), 'search-candidates')
    return { deals: dropEmitted(candidates, delivered, 'search'), fetchedAt: snap.fetchedAt, stale }
  } catch {
    return null
  }
}

/** Cartas dos chips já aquecidos (cron/KV/cache) — nunca dispara busca no upstream. */
async function warmedPool(env: Env): Promise<Deal[]> {
  const snaps = await Promise.all(WARM_CHIP_KEYS.map((key) => peekSnapshot(env, key, POOL_MAX_AGE_MS)))
  return snaps.flatMap((s) => s?.deals ?? [])
}

/**
 * Busca fina com desconto obrigatório: ofertas PARECIDAS (mesma família de produto) já em cache/catálogo, todas com desconto
 * comprovado. Nunca dispara busca no upstream: Em alta + chips aquecidos + pool de lojas + catálogo publicado.
 */
async function similarDiscounted(env: Env, ctx: Ctx, query: string, shown: readonly Deal[]): Promise<Deal[]> {
  const family = similarFamily(query)
  if (!family) return []
  const check = similarCheck(query, isDigitalDeal)
  const inFamily = (d: Deal) => family.categories.includes(classifyCategory(d.title, d.store.brand) ?? '')
  const [hot, warm, pool, catalog] = await Promise.all([
    Promise.all(family.categories.map((c) => hottestOfCategory(env, ctx, c))).then((lists) => lists.flat()),
    warmedPool(env),
    verifiedPool(env, ctx),
    catalogDeckOn(env) ? catalogByCategory(env, (d) => !!check?.(d), 60, SIMILAR_CATALOG_SCAN) : Promise.resolve([] as Deal[]),
  ])
  const candidates = dedupeDeals([...catalog, ...pool, ...hot, ...warm.filter(inFamily)]).filter(hasAllowedSource)
  return pickSimilar(query, candidates, new Set(shown.map((d) => d.id)), SIMILAR_TOTAL - shown.length, isDigitalDeal)
}

/** Cartas do catálogo publicado que casam com TODAS as palavras da busca, com desconto comprovado (a busca de texto não lê o catálogo). */
async function catalogExact(env: Env, query: string, shown: readonly Deal[]): Promise<Deal[]> {
  if (!catalogDeckOn(env)) return []
  const seen = new Set(shown.map((d) => d.id))
  // Mesma família da consulta (“playstation” não traz camiseta de PlayStation): a categoria da carta tem de ser a esperada.
  const categories = similarFamily(query)?.categories
  const cards = await catalogByCategory(
    env,
    (d) => !seen.has(d.id) && (!categories || categories.includes(classifyCategory(d.title, d.store.brand) ?? ''))
      && (!/\bps5\b/i.test(canonicalQuery(query)) || isPs5ConsoleOrBundle(d.title))
      && !neverFor(query, d.title) && titleHasAllWords(query, d.title) && hasVerifiableDiscount(d) && hasAllowedSource(d) && !isDigitalDeal(d) && !looksLikePart(d.title),
    SIMILAR_TOTAL,
    SIMILAR_CATALOG_SCAN,
  )
  return dedupeDeals(cards)
}

export class NoDealsError extends Error {}

export async function listDeals(env: Env, ctx: Ctx, filter: DealFilter, cursor?: string | null): Promise<DealsResponse> {
  const family = familyOf(filter)
  const search = family.kind === 'search'
    ? productSearch(family.q, { ...filter, related: false }, { deferRelatedSelection: true })
    : null
  const fam = search ? { kind: 'search' as const, q: search.term } : family
  let collected: Deal[] = []
  const seen = new Set<string>()
  // O cursor também carrega as identidades entregues a partir do catálogo aquecido.
  const decoded = fam.kind === 'hottest' || search ? decodeCursor(cursor) : null
  const upstreamCursor = decoded ? decoded.upstream : (cursor ?? null)
  // Um cursor de loja com a comunidade já esgotada (upstream vazio) não reabre a Pelando do começo.
  const hasStoreCursor = decoded?.storePage !== undefined
  const storePage = decoded?.storePage ?? 1
  const catalogOffset = decoded?.catalog
  const communityDone = (!!search && hasStoreCursor && !decoded?.upstream) || (fam.kind === 'hottest' && catalogOffset !== undefined && !decoded?.upstream)
  let cur = upstreamCursor
  let delivered = decoded?.emitted ?? new Set<string>()
  let next: string | null = null
  let stale = false
  let sourcesUnavailable = false
  let savedAt: number | undefined
  let source: DealSource = 'pelando'
  let fetchedAt = Date.now()
  let filtered = { deals: [] as Deal[], relaxed: null as 'free' | 'disc' | null }

  let matches: ReturnType<NonNullable<typeof search>['classify']> | undefined
  let firstExactWindowMatches: number | undefined
  const observations = new Map<string, Observation>()
  const pageLimit = search ? 6 : 3
  try {
    for (let page = 1; page <= pageLimit && (!search || search.term) && !communityDone; page++) {
      matches = undefined
      const { snap, stale: st } = await getSnapshot(env, ctx, keyOf(fam, cur), fetcherOf(env, fam, cur))
      const incoming = search ? dropEmitted(snap.deals.filter(hasAllowedSource), delivered, 'search') : snap.deals
      for (const d of incoming) {
        if (seen.has(d.id)) continue
        seen.add(d.id)
        collected.push(d)
        if (search) observations.set(d.id, { fetchedAt: snap.fetchedAt, stale: st })
      }
      next = snap.next && (!search || pageOf(snap.next) > pageOf(cur)) ? snap.next : null
      fetchedAt = snap.fetchedAt
      if (st) {
        stale = true
        savedAt = snap.fetchedAt
      }
      if (!search) filtered = applyFilters(collected, filter)
      if (!next || stale || (!search && filtered.deals.length >= 12)) break
      // Antes de sugerir outra grafia, procura a pedida até o fim da janela de seis páginas.
      if (search && page >= 3 && page < pageLimit) {
        const available = search.classify(collected, { allowCorrection: !!filter.related })
        const exact = search.limitOffers(available.deals)
        // A continuação pode procurar parecidas por mais páginas. VTEX usa o ponto em que a busca exata teria parado.
        if (filter.related && !cursor && exact.length && !available.usedCorrection) {
          firstExactWindowMatches ??= exact.length
        }
        const found = filter.related
          ? (!!cursor || firstExactWindowMatches !== undefined)
            && search.limitOffers(search.selectRelated(available.relatedOffers.deals, exact).deals).length > 0
          : exact.length > 0
        if (found) {
          matches = available
          break
        }
      }
      cur = next
    }
    // Deck "Em alta" (sem busca/chip): produtos físicos na frente, chips aquecidos como reforço.
    if (fam.kind === 'hottest' && !communityDone) {
      // 1ª página mistura o pool; as seguintes só omitem o que a(s) anterior(es) realmente entregou.
      const curated = upstreamCursor ? dropEmitted(curateHottestDeck(collected), delivered) : curateHottestDeck(collected, await warmedPool(env))
      // 1ª página: mistura as ofertas verificadas das lojas (com “De R$ X”) e garante um produto físico de destaque na frente.
      const pool = upstreamCursor ? [] : await verifiedPool(env, ctx)
      const blended = upstreamCursor ? curated : blendVerified(curated, pool)
      filtered = applyFilters(blended, filter)
      if (!upstreamCursor) {
        // Só entra no cursor o que passou pelos filtros e foi para o cliente, e que não veio das páginas do próprio feed nem do pool de lojas.
        const feedIds = new Set(collected.map((d) => d.id))
        const poolIds = new Set(pool.map((d) => d.id))
        delivered = emittedTokens(filtered.deals.filter((d) => !feedIds.has(d.id) && !poolIds.has(d.id)))
      }
    }
    // Categoria: a aba promete o que o feed “Em alta” tem dessa categoria (é o que a conta de ≥ 8 ofertas viu), então esses
    // vêm primeiro; depois as da busca do chip e as ofertas verificadas das lojas, intercaladas (sem forçar a 1ª carta).
    if (fam.kind === 'chip' && !cursor) {
      const hot = await hottestOfCategory(env, ctx, fam.id)
      const pool = await verifiedPool(env, ctx)
      const fromCatalog = catalogDeckOn(env) ? await catalogByCategory(env, (d) => classifyCategory(d.title, d.store.brand) === fam.id && passesHard(d, filter), 6) : []
      if (hot.length || pool.length || fromCatalog.length) {
        const base = blendVerified(dedupeDeals([...hot, ...collected]), pool, { category: fam.id, hero: false })
        filtered = applyFilters(interleaveCatalog(base, fromCatalog, 1), filter)
      }
    }
  } catch {
    if (collected.length) {
      // Página 1 deu certo e uma página seguinte falhou: entrega o que já temos.
      next = null
      if (!search) filtered = applyFilters(collected, filter)
    } else {
      // Pelando indisponível e nenhum snapshot salvo → backup opcional (Gatry).
      const terms = fam.kind === 'search' ? [fam.q] : fam.kind === 'chip' ? (chipById(fam.id)?.terms ?? []) : []
      try {
        const g = await withShortlinks(env, () => fetchGatry(terms))()
        source = 'gatry'
        fetchedAt = g.fetchedAt
        next = null
        if (search) {
          collected = dropEmitted(g.deals, delivered, 'search')
          for (const deal of collected) observations.set(deal.id, { fetchedAt: g.fetchedAt, stale: false })
        } else filtered = applyFilters(g.deals, filter)
      } catch {
        sourcesUnavailable = true
        next = null
      }
    }
  }

  // Catálogo das lojas no deck "Em alta": intercalado 1:1 com a Comunidade (as 2 primeiras cartas continuam as de sempre).
  // Sem Comunidade (acabou ou caiu), o catálogo segue sozinho.
  let catalogNext: number | null = null
  if (fam.kind === 'hottest' && catalogDeckOn(env)) {
    const want = communityDone ? 24 : Math.min(24, Math.max(6, filtered.deals.length))
    const win = await catalogWindow(env, catalogOffset ?? 0, want, (d) => passesHard(d, filter))
    catalogNext = win.next
    filtered = { ...filtered, deals: communityDone ? win.cards : interleaveCatalog(filtered.deals, win.cards, upstreamCursor ? 0 : 2) }
    filtered = { ...filtered, deals: preferVerifiableDiscounts(filtered.deals) }
  } else if (fam.kind === 'hottest') {
    filtered = { ...filtered, deals: preferVerifiableDiscounts(filtered.deals) }
  }

  // Resultado vazio vindo do Pelando em feed “aberto” (hottest/chip): tenta Gatry para não deixar a mesa vazia.
  if (!sourcesUnavailable && !filtered.deals.length && source === 'pelando' && !collected.length && fam.kind !== 'search' && !communityDone) {
    try {
      const g = await withShortlinks(env, () => fetchGatry())()
      if (g.deals.length) {
        source = 'gatry'
        next = null
        filtered = applyFilters(g.deals, filter)
      }
    } catch {
      /* mantém vazio */
    }
  }

  matches ??= search?.classify(collected)
  // Poucas ofertas exatas: soma a grafia de loja da mesma busca na Pelando (“courino” → “corino”) e o feed público do Gatry
  // (sem query string, como o robots.txt exige), tudo filtrado aqui pelo mesmo classificador.
  const mergeExtra = (extra: Deal[], observation: Observation) => {
    if (!search || !matches || !extra.length) return
    const deals = dedupeDeals([...collected, ...extra], 'search-candidates')
    const merged = search.classify(deals, { allowCorrection: !matches.usedCorrection })
    if (merged.exactMatches > matches.exactMatches) {
      matches = merged
      for (const deal of extra) observations.set(deal.id, observation)
      collected = deals
    }
  }
  const lowExact = () => !!search?.term && !cursor && !filter.related && !!matches && matches.exactMatches < MIN_EXACT_BEFORE_GATRY && !sourcesUnavailable && source === 'pelando'
  const spelled = search?.term ? canonicalQuery(search.term) : ''
  if (lowExact() && spelled && spelled !== search!.term) {
    try {
      const variant = { kind: 'search' as const, q: spelled }
      const { snap, stale: variantStale } = await getSnapshot(env, ctx, keyOf(variant, null), fetcherOf(env, variant, null))
      const candidates = dropEmitted(snap.deals, emittedTokens(collected, 'search-candidates'), 'search-candidates')
      mergeExtra(dropEmitted(candidates, delivered, 'search'), { fetchedAt: snap.fetchedAt, stale: variantStale })
    } catch {
      /* a grafia alternativa é reforço */
    }
  }
  if (lowExact()) {
    const backup = await gatryCandidates(env, ctx, collected, delivered)
    if (backup) {
      const { deals, ...observation } = backup
      mergeExtra(deals, observation)
    }
  }
  let usedWarmRecovery = false
  if (search?.term && !cursor && !filter.related && matches && (!matches.exactMatches || matches.usedCorrection)) {
    const warm = readWarmDeals(['hottest', ...WARM_CHIP_KEYS], POOL_MAX_AGE_MS, SEARCH_POOL_MAX_DEALS)
    const candidates = dropEmitted(warm.map(({ deal }) => deal), emittedTokens(collected, 'search-candidates'), 'search-candidates')
    if (candidates.length) {
      const recovered = search.classify(dedupeDeals([...collected, ...candidates], 'search-candidates'), { allowCorrection: !matches.usedCorrection })
      if (recovered.exactMatches) {
        const deals = recovered.deals.slice(0, SEARCH_RECOVERY_MAX_DEALS)
        matches = { ...recovered, deals, exactMatches: deals.length }
        usedWarmRecovery = true
        const staleBefore = Date.now() - KV_FRESH_MS
        for (const entry of warm) {
          if (!observations.has(entry.deal.id)) {
            observations.set(entry.deal.id, { fetchedAt: entry.fetchedAt, stale: entry.fetchedAt <= staleBefore })
          }
        }
        source = deals[0].source
      }
    }
  }
  let hiddenNoDiscount = 0
  let storeFetchedAt: number | undefined
  let storeRelated: Deal[] | undefined
  let storeMore = decoded?.storeRetry?.more ?? false
  let storeRetry: StoreRetry | undefined
  // Diagnóstico `sources`: sem consulta às lojas nesta página, `skip`; a Shopee só é `off` quando faltam as credenciais.
  const shopeeOn = !!shopeeCredentials(env)
  let storeStatus: LiveStoreStatus = { vtex: 'skip', shopify: 'skip', shopee: shopeeOn ? 'skip' : 'off' }
  if (search?.term && (!cursor || hasStoreCursor) && matches) {
    try {
      const fetched = await searchLiveStores(search.term, env, ctx, storePage, decoded?.storeRetry?.source)
      if (fetched.status) storeStatus = fetched.status
      const extra = dropEmitted(fetched.deals, delivered, 'search')
      storeMore ||= fetched.more
      if (fetched.partial && !decoded?.storeRetry) storeRetry = { source: fetched.partial, more: storeMore }
      if (extra.length) {
        storeFetchedAt = fetched.at
        const live = search.classify(extra)
        const communityExact = matches.exactMatches ? matches.deals : []
        const storeExact = live.exactMatches ? live.deals : []
        const exact = search.mergeOffers([...communityExact, ...storeExact])
        const sortedExact = search.sortOffers(exact)
        storeRelated = live.relatedOffers.deals
        matches = { ...matches, ...sortedExact, exactMatches: sortedExact.deals.length }
      }
    } catch {
      /* vitrine das lojas (VTEX + Shopify BR) é reforço: falha não derruba a busca da comunidade */
      storeStatus = { vtex: 'error', shopify: 'error', shopee: shopeeOn ? 'error' : 'off' }
    }
  }
  if (search && matches) {
    // Mesma regra da Mesa: só entra na busca carta com desconto comprovado (âncora sã ou valor fixo de cupom). Quantas ficaram
    // de fora vai em `hiddenNoDiscount`, para o vazio dizer a verdade em vez de parecer que não achamos nada.
    const excludeRefrigeratorParts = /\b(?:geladeira|refrigerador)\b/.test(canonicalQuery(search.term))
    const verifiable = (items: Deal[]) => {
      const allowed = items.filter(hasAllowedSource).filter((d) => !excludeRefrigeratorParts || !looksLikePart(d.title))
      if (env.SEARCH_DISCOUNT_ONLY !== 'on') return allowed
      const shown = allowed.filter(hasVerifiableDiscount)
      hiddenNoDiscount += allowed.length - shown.length
      return shown
    }
    const exact = search.limitOffers(verifiable(matches.deals))
    const prepareRelated = (items: Deal[]) =>
      search.selectRelated(verifiable(items), exact)
    const communityRelated = prepareRelated(matches.relatedOffers.deals)
    const related = storeRelated
      ? { deals: search.sortOffers(search.mergeOffers([...communityRelated.deals, ...prepareRelated(storeRelated).deals])).deals, relaxed: null }
      : communityRelated
    const relatedDeals = search.limitOffers(related.deals)
    matches = {
      ...matches,
      deals: exact,
      relatedOffers: { ...related, deals: relatedDeals },
      exactMatches: exact.length,
      relatedMatches: relatedDeals.length,
      matchQuality: exact.length ? 'exact' : relatedDeals.length ? 'related' : 'none',
    }
    // Páginas seguintes das lojas só entregam o que a janela pediu: não despejam “parecidas” no meio das exatas.
    const showRelated = filter.related || (!matches.exactMatches && matches.relatedMatches > 0 && storePage === 1)
    filtered = showRelated ? matches.relatedOffers : matches
  }

  // Cupom verificado das primeiras cartas (as que aparecem sem esperar); o resto o cliente pede em /api/coupons.
  const withCoupons = await enrichCoupons(filtered.deals, ctx)
  // Defesa em profundidade (#52): snapshot antigo com link da Pelando/Gatry nunca vira carta.
  const returned = withCoupons.filter(hasAllowedSource)
  // Fina (< SIMILAR_MIN com desconto comprovado, 1ª página): 1º o catálogo publicado com as palavras da busca (são exatas),
  // 2º parecidas COM desconto; o cliente recebe quais cartas são parecidas para avisar na mesa.
  let catalogExtra: Deal[] = []
  let similar: Deal[] = []
  if (search && env.SEARCH_DISCOUNT_ONLY === 'on' && !cursor && !filter.related && family.kind === 'search' && returned.length < SIMILAR_MIN) {
    try {
      catalogExtra = await catalogExact(env, family.q, returned)
      const base = [...returned, ...catalogExtra]
      if (base.length < SIMILAR_MIN) similar = await similarDiscounted(env, ctx, family.q, base)
    } catch {
      catalogExtra = catalogExtra.slice(0, SIMILAR_TOTAL)
    }
  }
  // A busca de texto sem exata mas o catálogo achou: as exatas do catálogo vão na frente e o que já estava em `returned`
  // (parecidas da busca) passa a ser avisado como parecida.
  const hadExact = (matches?.exactMatches ?? 0) > 0
  const catalogLeads = !hadExact && catalogExtra.length > 0
  const body = catalogLeads ? catalogExtra : [...returned, ...catalogExtra]
  const similarOut = catalogLeads ? [...returned, ...similar] : similar
  const exactTotal = (matches?.exactMatches ?? 0) + catalogExtra.length
  if (search && returned.length) {
    if (storeFetchedAt !== undefined && returned.every(isStoreDeal)) {
      source = returned[0].source
      fetchedAt = storeFetchedAt
      stale = false
      savedAt = undefined
    } else {
      const deliveredObservations = returned.flatMap((deal) => observations.get(deal.id) ?? [])
      if (deliveredObservations.length) {
        fetchedAt = Math.min(...deliveredObservations.map((entry) => entry.fetchedAt))
        stale = sourcesUnavailable || deliveredObservations.some((entry) => entry.stale)
        savedAt = stale ? fetchedAt : undefined
      }
    }
  }

  // Uma página incompleta tem direito a uma tentativa antes de avançar.
  const nextStorePage = storeRetry ? storePage : search && storeMore && storePage < STORE_MAX_PAGES ? storePage + 1 : 0
  if (nextStorePage || ((hasStoreCursor || usedWarmRecovery) && next)) {
    for (const token of emittedTokens(returned, 'search')) delivered.add(token)
  }
  const communityUnavailable = !!(sourcesUnavailable || decoded?.communityUnavailable) && !returned.length && !delivered.size
  if (communityUnavailable && !nextStorePage && !next) throw new NoDealsError('sem fontes disponíveis')
  const searchNext = next || nextStorePage ? encodeCursor(next ?? '', delivered, nextStorePage || 1, storeRetry, communityUnavailable) : null
  // Busca vazia ou fina (1ª página, fora de “parecidas”): links de saída para a mesma busca nas lojas grandes. Não são cartas.
  const thinSearch = !!search && !cursor && !filter.related && (matches?.exactMatches ?? 0) < STORE_SEARCH_MIN_EXACT
  const storeSearch = thinSearch && family.kind === 'search' ? storeSearchLinks(family.q, env) : []
  const sources: SearchSources | undefined = search
    ? {
      pelando: collected.filter((d) => d.source === 'pelando').length,
      gatry: collected.filter((d) => d.source === 'gatry').length,
      ...storeStatus,
    }
    : undefined

  return {
    deals: hottestRanked([...body, ...similarOut].filter((d) => imageUrlUsable(d.imageUrl)).map((d) => toPublic(d, env)), fam.kind === 'hottest' && !search),
    ...(similarOut.length ? { similar: similarOut.map((d) => d.id) } : {}),
    next: search
      ? searchNext
      : fam.kind === 'hottest'
        ? withCatalogCursor(next && source === 'pelando' ? encodeCursor(next, delivered) : next, next ? (catalogNext ?? CATALOG_END) : catalogNext)
        : next,
    source,
    fetchedAt: new Date(fetchedAt).toISOString(),
    stale,
    savedAt: savedAt ? new Date(savedAt).toISOString() : undefined,
    relaxed: filtered.relaxed,
    ...(search && hiddenNoDiscount ? { hiddenNoDiscount } : {}),
    ...(search && env.SEARCH_DISCOUNT_ONLY === 'on' ? { discountOnly: true } : {}),
    ...(matches ? {
      exactMatches: exactTotal,
      relatedMatches: matches.relatedMatches,
      matchQuality: catalogExtra.length && !hadExact ? 'exact' as const : matches.matchQuality,
    } : {}),
    ...(storeSearch.length ? { storeSearch } : {}),
    ...(sources ? { sources } : {}),
    filter,
  }
}
