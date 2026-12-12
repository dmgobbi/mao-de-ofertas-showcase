import { hostMatches } from '../shared/brands'
import { isShopeeAffiliateUrl, shopeeProductKey } from '../shared/shopeeUrls'
import type { DealSource } from '../shared/types'
import { MAGALU_HOSTS, magaluProductPath } from '../shared/magalu'
import { canonicalAmazonUrl, isThirdPartyParam } from './clean'
import type { Env } from './env'

type StoreHint = { name?: string; slug?: string; domain?: string }
type MonetizeEnv = Pick<
  Env,
  | 'AMAZON_BR_TAG'
  | 'AFFILIATE_AMAZON_TAG'
  | 'ML_MATT_TOOL'
  | 'ML_MATT_WORD'
  | 'MAGALU_STORE'
  | 'MAGALU_PARTNER_ID'
  | 'AFFILIATE_MAGALU_TAG'
  | 'AFFILIATE_KABUM_TAG'
  | 'AFFILIATE_SHOPEE_TAG'
  | 'LOMADEE_DEEPLINK_BASE'
  | 'OUTBOUND_UTM'
>
type MonetizeOpts = { source?: DealSource; shopeeOfferUrl?: string }

const AMAZON_HOSTS = ['amazon.com.br', 'a.co']
const ML_HOSTS = ['mercadolivre.com.br', 'mercadolivre.com', 'meli.la']
const MAGALU_PARTNER_HOSTS = ['magazineluiza.com.br', 'magalu.com']
const MAGALU_PRODUCT_PARAMS = new Set([
  'seller_id', 'sku', 'sku_id', 'skuid', 'variant', 'variant_id', 'variation', 'variation_id', 'variante',
  'voltage', 'voltagem', 'color', 'cor', 'model', 'modelo',
])
const KABUM_HOSTS = ['kabum.com.br']
const SHOPEE_HOSTS = ['shopee.com.br']

/** Kabum paga afiliados pela Awin (anunciante "Kabum BR", ID público 17729). Deep link documentado pela Awin. */
const KABUM_AWIN_MID = '17729'
/** Publisher ID da Awin e ID de afiliado da Shopee são numéricos; qualquer outra coisa é erro de configuração. */
const AWIN_PUBLISHER_ID = /^\d{3,12}$/
const SHOPEE_AFFILIATE_ID = /^\d{6,15}$/
const LOMADEE_LINK_HOSTS = new Set(['lmdee.link', 'compre.vc', 'oferta.vc'])
const LOMADEE_CHANNEL = /^\/deep\/(?:[a-z0-9][a-z0-9-]{1,59}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/** Base pública do deep link Lomadee (slug ou UUID do canal). Qualquer outro host/caminho é ignorado. */
function lomadeeDeepBase(raw?: string): string | null {
  const v = trim(raw)
  if (!v) return null
  try {
    const u = new URL(v)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    if (!LOMADEE_LINK_HOSTS.has(host)) return null
    const path = u.pathname.replace(/\/$/, '') || '/'
    if (!LOMADEE_CHANNEL.test(path)) return null
    return `${u.origin}${path}`
  } catch {
    return null
  }
}

/** Atribuição própria e estável nas vitrines ao vivo (VTEX / Shopify BR). Não é afiliado: só diz de onde veio o clique. */
export const OUR_UTM = { utm_source: 'maodeofertas', utm_medium: 'referral', utm_campaign: 'blackfriday' } as const

/** URL assinada/temporária: qualquer parâmetro a mais pode invalidar a assinatura, então não tocamos. */
const SIGNED_PARAM = /^(signature|sig|hmac|token|expires|x-amz-[\w-]+|_hash|hash|checksum)$/i

const trim = (v?: string) => (typeof v === 'string' ? v.trim() : '')

/**
 * Prepara a URL de checkout em duas etapas:
 *  1. SEMPRE remove rastreio/afiliado de terceiros (utm_*, fbclid, gclid, linkCode, matt_*, partner_id, promoter_id,
 *     aff_*, invitationCode/spreadCode/spreadType, aw_affid/awc, epic_affiliate, forceInApp; e `tag`/ascsubtag/linkId
 *     em hosts da Amazon). PDP da Amazon vira `https://www.amazon.com.br/dp/{ASIN}` (ver `canonicalAmazonUrl`);
 *  2. só então injeta o nosso ID, se (e só se) a variável de ambiente da loja existir.
 *     MAGALU_STORE usa a vitrine Magazine Você antes do partner_id legado.
 *     Kabum (Awin) e Shopee (an_redir ou Lomadee) usam o deep link oficial do programa, com a URL limpa dentro.
 *  3. Vitrines ao vivo (VTEX / Shopify BR, `opts.source`) ganham a nossa UTM — desligável com OUTBOUND_UTM=off —
 *     sem sobrescrever parâmetro existente e nunca em URL assinada.
 * Sem variáveis: a URL sai limpa e, fora isso, intacta. URL inválida ou não-http(s) volta como veio.
 * Decisão por HOSTNAME (o slug da loja na API é inconsistente). NUNCA inventa ID de afiliado.
 * NUNCA use o redirectUrl do feed; este helper recebe o sourceUrl do lojista.
 */
export function monetize(sourceUrl: string, store?: StoreHint, env: MonetizeEnv = {}, opts: MonetizeOpts = {}): string {
  void store
  if (opts.source === 'shopee' && opts.shopeeOfferUrl) {
    const key = shopeeProductKey(sourceUrl)
    if (key && isShopeeAffiliateUrl(opts.shopeeOfferUrl, key)) return opts.shopeeOfferUrl
  }
  let url: URL
  try {
    url = new URL(sourceUrl)
  } catch {
    return sourceUrl
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return sourceUrl
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const has = (hosts: readonly string[]) => hosts.some((h) => hostMatches(host, h))
  const amazon = has(AMAZON_HOSTS)
  const magaluStore = trim(env.MAGALU_STORE)
  const hasMagaluStore = /^[a-z0-9][a-z0-9_-]*$/i.test(magaluStore)
  if (hasMagaluStore && has(MAGALU_HOSTS)) {
    const path = hostMatches(host, 'magazinevoce.com.br') ? url.pathname.replace(/^\/[^/]+/, '') : url.pathname
    const productPath = magaluProductPath(path)
    if (productPath) {
      const storefront = new URL(`https://www.magazinevoce.com.br/${magaluStore}${productPath}`)
      for (const [name, value] of url.searchParams) {
        if (MAGALU_PRODUCT_PARAMS.has(name.toLowerCase())) storefront.searchParams.append(name, value)
      }
      return storefront.toString()
    }
  }
  const signed = [...url.searchParams.keys()].some((k) => SIGNED_PARAM.test(k))

  let changed = false
  // a.co expandido / PDP com título: sempre /dp/{ASIN} (o link curto e o `ref` de quem compartilhou não chegam ao clique).
  if (amazon && !signed && canonicalAmazonUrl(url)) changed = true
  if (!signed) {
    for (const k of [...url.searchParams.keys()]) {
      if (isThirdPartyParam(k, { amazon, host, path: url.pathname })) {
        url.searchParams.delete(k)
        changed = true
      }
    }
  }

  const amazonTag = trim(env.AMAZON_BR_TAG) || trim(env.AFFILIATE_AMAZON_TAG)
  const magaluId = trim(env.MAGALU_PARTNER_ID) || trim(env.AFFILIATE_MAGALU_TAG)
  const kabumId = trim(env.AFFILIATE_KABUM_TAG)
  const shopeeId = trim(env.AFFILIATE_SHOPEE_TAG)

  if (amazonTag && amazon) {
    url.searchParams.set('tag', amazonTag)
    changed = true
  } else if (trim(env.ML_MATT_TOOL) && trim(env.ML_MATT_WORD) && has(ML_HOSTS)) {
    url.searchParams.set('matt_tool', trim(env.ML_MATT_TOOL))
    url.searchParams.set('matt_word', trim(env.ML_MATT_WORD))
    changed = true
  } else if (!hasMagaluStore && magaluId && has(MAGALU_PARTNER_HOSTS)) {
    url.searchParams.set('partner_id', magaluId)
    changed = true
  } else if (AWIN_PUBLISHER_ID.test(kabumId) && has(KABUM_HOSTS)) {
    const deep = new URL('https://www.awin1.com/cread.php')
    deep.searchParams.set('awinmid', KABUM_AWIN_MID)
    deep.searchParams.set('awinaffid', kabumId)
    deep.searchParams.set('ued', url.toString())
    return deep.toString()
  } else if (SHOPEE_AFFILIATE_ID.test(shopeeId) && has(SHOPEE_HOSTS)) {
    const deep = new URL('https://s.shopee.com.br/an_redir')
    deep.searchParams.set('origin_link', url.toString())
    deep.searchParams.set('affiliate_id', shopeeId)
    deep.searchParams.set('sub_id', 'maodeofertas')
    return deep.toString()
  } else if (has(SHOPEE_HOSTS)) {
    const lomadee = lomadeeDeepBase(env.LOMADEE_DEEPLINK_BASE)
    if (lomadee) {
      const deep = new URL(lomadee)
      deep.searchParams.set('url', url.toString())
      deep.searchParams.set('mdasc', 'maodeofertas')
      return deep.toString()
    }
  } else if (!signed && (opts.source === 'vtex' || opts.source === 'shopify') && trim(env.OUTBOUND_UTM).toLowerCase() !== 'off') {
    for (const [k, v] of Object.entries(OUR_UTM)) {
      if (!url.searchParams.has(k)) {
        url.searchParams.set(k, v)
        changed = true
      }
    }
  }
  return changed ? url.toString() : sourceUrl
}
