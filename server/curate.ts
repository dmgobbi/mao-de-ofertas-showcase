import { hostMatches, hostOf } from '../shared/brands'
import { preferVerifiableDiscounts } from '../shared/discount'
import { isTrackingParam, offerUrlKey } from '../shared/offerUrl'
import { shopeeProductKey } from '../shared/shopeeUrls'
import { norm, similarTerm } from '../shared/text'
import type { Deal } from '../shared/types'

/**
 * Curadoria do deck "Em alta".
 * O feed `hottest` é ordenado por temperatura pura e, nesta Black Friday, o topo é dominado por
 * assinaturas/streaming/estudante. O primeiro contato do visitante deve ser produto físico real.
 */

/** Quantas cartas de abertura tentamos preencher só com produtos físicos. */
export const OPENING_SLOTS = 5
/** Depois da abertura: a cada N físicos entra 1 promo digital popular. */
const PHYSICAL_PER_DIGITAL = 3
/** Cartas vindas dos chips aquecidos só entram se tiverem um mínimo de tração na comunidade. */
export const MIN_POOL_TEMPERATURE = 50

/** Palavras que denunciam assinatura/serviço/vale — normalizadas (sem acento, minúsculas). */
const DIGITAL_TITLE = new RegExp(
  [
    String.raw`\bassinatura\b`, String.raw`\bplano\b`, String.raw`\banual\b`, String.raw`\bmidia digital\b`, String.raw`\bmembro\b`, String.raw`\bmensal\b`, String.raw`\bmensalidade\b`,
    String.raw`\/\s?mes\b`, String.raw`\bpor \d+ (?:meses|mes)\b`, String.raw`\bdurante \d+ (?:anos?|meses)\b`,
    String.raw`\bgift ?card\b`, String.raw`\bcartao (?:presente|pre-?pago)\b`, String.raw`\bvale[- ]presente\b`, String.raw`\bcodigo digital\b`, String.raw`\blicenca\b`,
    String.raw`\[estudantes?\]`, String.raw`\bgoogle (?:ai|one|student|gemini)\b`, String.raw`\bgemini\b`, String.raw`\bnotebooklm\b`,
    String.raw`\bhbo ?max\b`, String.raw`\bdisney ?(?:\+|plus)`, String.raw`\bnetflix\b`, String.raw`\bprime video\b`, String.raw`\bprime gaming\b`, String.raw`\bamazon prime\b`,
    String.raw`\bparamount\b`, String.raw`\bapple tv ?\+`, String.raw`\bcrunchyroll\b`, String.raw`\bspotify\b`, String.raw`\bdeezer\b`, String.raw`\byoutube premium\b`,
    String.raw`\bgloboplay\b`, String.raw`\bplay ?plus\b`, String.raw`\bgame ?pass\b`, String.raw`\bps ?plus\b`, String.raw`\bnintendo switch online\b`, String.raw`\bkindle unlimited\b`,
    String.raw`\bcdb\b`, String.raw`\bcdi\b`, String.raw`\brendimento\b`, String.raw`\bcashback\b`,
  ].join('|'),
  'i',
)

/** Hosts de serviços digitais (streaming, nuvem, fintech, lojas de jogo digital). */
const DIGITAL_HOSTS = [
  'one.google.com', 'gemini.google', 'hbomax.com', 'max.com', 'netflix.com', 'disneyplus.com', 'primevideo.com', 'paramountplus.com',
  'tv.apple.com', 'crunchyroll.com', 'spotify.com', 'deezer.com', 'youtube.com', 'globoplay.globo.com', 'nubank.com.br',
  'mercadopago.com.br', 'store.steampowered.com', 'steampowered.com', 'nuuvem.com', 'ea.com', 'xbox.com', 'playstation.com',
  'play.google.com', 'apps.apple.com',
]

export function isDigitalDeal(d: Pick<Deal, 'title' | 'sourceUrl' | 'store'>): boolean {
  if (DIGITAL_TITLE.test(norm(d.title))) return true
  const host = hostOf(d.sourceUrl)
  if (host && DIGITAL_HOSTS.some((h) => hostMatches(host, h))) return true
  return false
}

export const sourceKey = (d: Pick<Deal, 'sourceUrl'>): string => offerUrlKey(d.sourceUrl)

const titleKey = (d: Deal) => norm(d.title) + '|' + (d.store.brand ?? d.store.slug)
const SHOPEE_TRACKING = /^(?:d_id|__mobile__|exp_group|gads_t_sig|affiliate_id|sub_id|mmp_pid|uls_trackid)$/i
const RTX_GDDR7 = /^rtx (?:50[6-9]0|50[67]0 ti)$/
const GPU_TECH_SUFFIX = / (?:gddr7(?: dlss ?\d+(?:[.,]\d+)?)?|dlss ?\d+(?:[.,]\d+)?)$/
type IdentityScope = 'feed' | 'search' | 'search-candidates' | 'search-page'

function shopeeTitleKey(title: string): string {
  const name = norm(title)
  // Nesta família de GPUs, a memória é GDDR7 de fábrica. A capacidade e as demais variantes ficam no título.
  const product = GPU_TECH_SUFFIX.test(name) && RTX_GDDR7.test(similarTerm(name)) ? name.replace(GPU_TECH_SUFFIX, '') : name
  return product.replace(/ de /g, ' ')
}

function shopeeSaleKey(deal: Deal): string | undefined {
  const product = shopeeProductKey(deal.sourceUrl, { includeAdLanding: true })
  if (!product) return undefined
  const url = new URL(deal.sourceUrl)
  const options = [...url.searchParams]
    .filter(([name]) => !isTrackingParam(name) && !SHOPEE_TRACKING.test(name))
    .map((pair) => JSON.stringify(pair)).sort()
  return JSON.stringify([product, options, url.hash, deal.price, deal.couponCode, !!deal.freeShipping, shopeeTitleKey(deal.title)])
}

function identityKeys(deal: Deal, scope: IdentityScope): string[] {
  const sale = scope === 'feed' ? undefined : shopeeSaleKey(deal)
  if (sale) return scope === 'search-candidates' ? ['i' + deal.id] : ['i' + deal.id, 's' + sale]
  if (scope === 'search-page') return []
  return scope === 'feed'
    ? ['i' + deal.id, 'u' + sourceKey(deal), 't' + titleKey(deal)]
    : ['i' + deal.id, 'v' + sourceKey(deal), 'n' + titleKey(deal)]
}

/** Na busca, a identidade Shopee exige a mesma loja, item e condições de compra. */
export function dedupeDeals(deals: Deal[], scope: IdentityScope = 'feed'): Deal[] {
  const seen = new Set<string>()
  const out: Deal[] = []
  for (const d of deals) {
    const keys = identityKeys(d, scope)
    if (keys.some((key) => seen.has(key))) continue
    for (const key of keys) seen.add(key)
    out.push(d)
  }
  return out
}

/** Hash FNV-1a de 32 bits em 5 caracteres base36 — identidade compacta para caber no cursor de paginação. */
const short = (s: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return ((h >>> 0) % 60_466_176).toString(36).padStart(5, '0')
}

/** Identidades compactas da oferta, com os mesmos critérios de {@link dedupeDeals}. */
export const dealTokens = (d: Deal, scope: IdentityScope = 'feed'): string[] =>
  identityKeys(d, scope).map((key) => key[0] + short(key.slice(1)))

/** Identidades das ofertas efetivamente ENTREGUES (e só elas). */
export const emittedTokens = (delivered: Deal[], scope: IdentityScope = 'feed'): Set<string> =>
  new Set(delivered.flatMap((deal) => dealTokens(deal, scope)))

/** Descarta de `deals` o que já foi entregue (por qualquer uma das identidades). */
export function dropEmitted(deals: Deal[], emitted: ReadonlySet<string>, scope: IdentityScope = 'feed'): Deal[] {
  if (!emitted.size) return deals
  // u/t só podem vir de um cursor de busca legado: os novos usam s/v/n para os critérios atuais.
  const hasLegacy = scope === 'search' && [...emitted].some((token) => /^[ut]/.test(token))
  return deals.filter((d) => {
    const tokens = dealTokens(d, scope)
    if (tokens.some((token) => emitted.has(token))) return false
    if (!hasLegacy) return true
    const saleToken = tokens.find((token) => token.startsWith('s'))
    return !(saleToken && emitted.has('u' + saleToken.slice(1)))
      && !dealTokens(d, 'feed').some((token) => emitted.has(token))
  })
}

const heat = (d: Deal) => d.temperature ?? 0
const storeOf = (d: Deal) => d.store.brand ?? d.store.slug

/**
 * Ordena por temperatura, mas evita 3 cartas seguidas da mesma loja enquanto houver alternativa —
 * a abertura deve parecer variada (Amazon, Mercado Livre, Magalu, KaBuM…) e não uma fila de uma loja só.
 */
function spreadByStore(sorted: Deal[]): Deal[] {
  const left = [...sorted]
  const out: Deal[] = []
  while (left.length) {
    const a = out[out.length - 1] && storeOf(out[out.length - 1])
    const b = out[out.length - 2] && storeOf(out[out.length - 2])
    const run = a && a === b ? a : null
    const i = run ? left.findIndex((d) => storeOf(d) !== run) : 0
    out.push(...left.splice(i === -1 ? 0 : i, 1))
  }
  return out
}

/**
 * Monta o deck "Em alta":
 *  1. `hottest` + `pool` (chips aquecidos), deduplicados;
 *  2. produtos físicos mais quentes abrem o deck (variando a loja);
 *  3. assinaturas/streaming/vale-presente vêm depois, 1 a cada {@link PHYSICAL_PER_DIGITAL} físicos;
 *  4. se só houver digitais, devolve todos na ordem original — nunca esvazia o deck.
 */
export function curateHottestDeck(hottest: Deal[], pool: Deal[] = []): Deal[] {
  const seenPool = pool.filter((d) => heat(d) >= MIN_POOL_TEMPERATURE)
  const all = dedupeDeals([...hottest, ...seenPool])
  const physical: Deal[] = []
  const digital: Deal[] = []
  for (const d of all) (isDigitalDeal(d) ? digital : physical).push(d)
  if (!physical.length) return preferVerifiableDiscounts(all)

  // Digitais mantêm a ordem do feed; físicos com desconto comprovado abrem a Mesa; os demais saem ou vão para o fim.
  const ranked = spreadByStore(preferVerifiableDiscounts([...physical].sort((a, b) => heat(b) - heat(a))))
  const out = ranked.slice(0, OPENING_SLOTS)
  const restPhysical = ranked.slice(OPENING_SLOTS)
  const restDigital = [...digital]
  while (restPhysical.length || restDigital.length) {
    for (let i = 0; i < PHYSICAL_PER_DIGITAL && restPhysical.length; i++) out.push(restPhysical.shift()!)
    const d = restDigital.shift()
    if (d) out.push(d)
    else if (!restPhysical.length) break
  }
  return out
}
