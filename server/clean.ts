import { hostMatches, hostOf } from '../shared/brands'
import { isBlockedHost } from '../shared/merchants'
import { isTrackingParam } from '../shared/offerUrl'

export { isTrackingParam }

/**
 * Parâmetros de afiliado de terceiros (quem postou a oferta, a Pelando, o Gatry, redes como Awin). Sempre removidos antes
 * de aplicar os nossos. Nomes específicos o bastante para valer em qualquer domínio (#52: vistos vazando no /api/deals):
 * AliExpress `invitationCode`/`spreadCode`/`spreadType`, Awin `aw_affid`/`awc`, Epic `epic_affiliate`, ML `forceInApp`.
 */
const THIRD_PARTY_AFFILIATE = /^(matt_tool|matt_word|partner_id|promoter_id|aff_[\w-]+|afsmartredirect|linkcode|invitationcode|spreadcode|spreadtype|aw_affid|awc|epic_affiliate|forceinapp)$/i
/** Genéricos demais para valer em qualquer domínio: `sk` (AliExpress), `ref`/`ref_` (Amazon, ML), `tag` etc. Só nos hosts certos. */
const HOST_SCOPED_AFFILIATE: { hosts: string[]; param: RegExp }[] = [
  { hosts: ['aliexpress.com', 'aliexpress.us', 's.click.aliexpress.com'], param: /^(sk|afsmartredirect|tmlog\w*|bizcode\w*)$/i },
  // Amazon: afiliado (tag/ascsubtag/linkId…) + ruído do redirect do a.co e da busca (lv, plpRedirect, social_share, qid…).
  // Seleção de variante/vendedor (th, psc, smid, m) identifica a oferta e fica.
  {
    hosts: ['amazon.com.br', 'amazon.com', 'a.co'],
    param: /^(tag|ascsubtag|linkid|ref|ref_|camp|creative|creativeasin|hv\w+|social_share|lv|plpredirect|pd_rd_\w+|pf_rd_\w+|content-id|dib|dib_tag|qid|sr|sprefix|crid|keywords|_encoding|sp_csd|spia|starsleft|skiptwisterog|ufe|channelid)$/i,
  },
  { hosts: ['mercadolivre.com.br', 'mercadolivre.com', 'meli.la'], param: /^(forceinapp|tracking_id|matt_\w+)$/i },
  { hosts: ['shopee.com.br', 's.shopee.com.br'], param: /^(affiliate_id|sub_id|mmp_pid|uls_trackid)$/i },
  { hosts: ['magazineluiza.com.br', 'magalu.com', 'magazinevoce.com.br'], param: /^(partner_id|promoter_id)$/i },
  { hosts: ['kabum.com.br'], param: /^(awc|ref)$/i },
]
/** Atribuição de afiliado da Amazon — só faz sentido remover em hosts da Amazon (`tag` é genérico demais). */
const AMAZON_AFFILIATE = /^(tag|ascsubtag|linkid)$/i

const ML_HOSTS = ['mercadolivre.com.br', 'mercadolivre.com', 'meli.la']

/**
 * True para rastreio genérico ou afiliado de terceiros; `amazon` inclui tag/ascsubtag/linkId.
 * Mercado Livre: `ref` é rastreio de origem, EXCETO em `/social/…` (página de vitrine de afiliado vinda de um `meli.la`),
 * onde o `ref` cifrado é o que diz qual produto mostrar — sem ele o comprador cai numa vitrine genérica.
 */
export function isThirdPartyParam(name: string, opts: { amazon?: boolean; host?: string; path?: string } = {}): boolean {
  if (isTrackingParam(name) || THIRD_PARTY_AFFILIATE.test(name) || (!!opts.amazon && AMAZON_AFFILIATE.test(name))) return true
  const host = opts.host
  if (host && /^ref$/i.test(name) && ML_HOSTS.some((h) => hostMatches(host, h))) return !/^\/social\//i.test(opts.path ?? '')
  return !!host && HOST_SCOPED_AFFILIATE.some((r) => r.hosts.some((h) => hostMatches(host, h)) && r.param.test(name))
}

const AMAZON_ASIN_PATH = /(?:^|\/)(?:dp|gp\/product|gp\/aw\/d)\/([a-z0-9]{10})(?=[/?#]|$)/i

/**
 * PDP da Amazon BR no formato canônico `https://www.amazon.com.br/dp/{ASIN}` (descarta título e `/ref=…` do caminho).
 * Muda só host e caminho, e só quando o caminho tem um ASIN; a query fica para quem chama decidir. Outros links: intactos.
 */
export function canonicalAmazonUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host !== 'amazon.com.br') return false
  const m = AMAZON_ASIN_PATH.exec(url.pathname)
  if (!m) return false
  const path = `/dp/${m[1].toUpperCase()}`
  if (url.hostname === 'www.amazon.com.br' && url.pathname === path) return false
  url.hostname = 'www.amazon.com.br'
  url.pathname = path
  return true
}

/** Normaliza o link do lojista: só http(s), sem lixo de rastreio e sem parâmetros `amp;`. Pelando/dpl/Gatry nunca (#52). */
export function cleanSourceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let u: URL
  try {
    u = new URL(raw.trim().replace(/&amp;/g, '&'))
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (isBlockedHost(u.hostname)) return null
  for (const k of [...u.searchParams.keys()]) {
    if (isTrackingParam(k) || /^amp(;|%3b)/i.test(k)) u.searchParams.delete(k)
  }
  return u.toString()
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Título limpo: sem HTML, entidades, blocos de CSS vazados ou espaços sobrando. */
export function cleanTitle(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/\{[^{}]*:[^{}]*\}/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
        return Number.isFinite(n) ? String.fromCodePoint(n) : m
      }
      return ENTITIES[e.toLowerCase()] ?? m
    })
    .replace(/\s+/g, ' ')
    .trim()
}

export function displayDomain(url: string): string | undefined {
  return hostOf(url)
}
