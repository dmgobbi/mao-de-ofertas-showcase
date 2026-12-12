import { BRANDS, hostMatches } from './brands'
import { magaluProductPath } from './magalu'

/**
 * Quem pode receber um clique de compra (#52). Compartilhado entre servidor (ingest, /api/go) e cliente (href).
 *
 * - **Proibidos**: Pelando (inclui `dpl.pelando.com.br`, o salto que credita a Pelando) e Gatry. Nunca são link de compra.
 * - **Links curtos**: hosts de redirect dos próprios lojistas/redes. Só estes podem ser SEGUIDOS na expansão.
 * - **Lojistas**: os hosts de `shared/brands.ts` (lojas com selo, vitrines VTEX/Shopify). Só estes podem ser DESTINO.
 */
export const BLOCKED_HOSTS = ['pelando.com.br', 'gatry.com'] as const

/** Hosts de link curto que sabemos expandir com GET + redirect manual. */
export const SHORTLINK_HOSTS = ['a.co', 'amzn.to', 'meli.la', 's.shopee.com.br', 'shope.ee', 'tidd.ly', 'divulgador.magalu.com'] as const

/** Caminhos que, nesses hosts, NÃO são link curto (ex.: `an_redir` é o deep link de afiliado da Shopee). */
const NOT_SHORT_PATH = /^\/an_redir\b/i
/** `mercadolivre.com/sec/…` é link curto do ML; o resto de mercadolivre.com é loja. */
const ML_SEC = /^\/sec\//i

const SHORT = new Set<string>(SHORTLINK_HOSTS)
export const MERCHANT_HOSTS: readonly string[] = [...new Set(BRANDS.flatMap((b) => b.hosts).filter((h) => !SHORT.has(h)))]

function parse(url: string): { u: URL; host: string } | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return { u, host: u.hostname.toLowerCase().replace(/^www\./, '') }
  } catch {
    return null
  }
}

export const isBlockedHost = (host: string) => BLOCKED_HOSTS.some((h) => hostMatches(host.toLowerCase().replace(/^www\./, ''), h))

/** Pelando / dpl / Gatry: nunca podem ser href de compra nem Location de redirect. */
export function isBlockedUrl(url: string): boolean {
  const p = parse(url)
  return !!p && isBlockedHost(p.host)
}

export function isShortlinkUrl(url: string): boolean {
  const p = parse(url)
  if (!p || isBlockedHost(p.host)) return false
  if (p.host === 'mercadolivre.com' && ML_SEC.test(p.u.pathname)) return true
  if (hostMatches(p.host, 'divulgador.magalu.com') && magaluProductPath(p.u.pathname)) return false
  return SHORTLINK_HOSTS.some((h) => hostMatches(p.host, h)) && !NOT_SHORT_PATH.test(p.u.pathname)
}

export const isMerchantHost = (host: string) => {
  const h = host.toLowerCase().replace(/^www\./, '')
  return !isBlockedHost(h) && MERCHANT_HOSTS.some((m) => hostMatches(h, m))
}

/** Página de um lojista conhecido (http/https), que não é link curto. */
export function isMerchantUrl(url: string): boolean {
  const p = parse(url)
  return !!p && isMerchantHost(p.host) && !isShortlinkUrl(url)
}

/** Deep links de afiliado que embrulham a URL do lojista (o nosso ou o de quem postou). */
const WRAPPERS: { host: string; path: RegExp; param: string }[] = [
  { host: 'awin1.com', path: /^\/cread\.php$/i, param: 'ued' },
  { host: 's.shopee.com.br', path: /^\/an_redir\b/i, param: 'origin_link' },
  { host: 'lmdee.link', path: /^\/deep\//i, param: 'url' },
  { host: 'compre.vc', path: /^\/deep\//i, param: 'url' },
  { host: 'oferta.vc', path: /^\/deep\//i, param: 'url' },
]

/**
 * Tira a URL do lojista de dentro de um deep link de afiliado (Awin `ued`, Shopee `origin_link`, Lomadee `url`), para ser
 * re-monetizada com o NOSSO ID. URL que não é embrulho volta igual; embrulho com destino fora da lista de lojistas → null.
 */
export function unwrapAffiliateUrl(url: string): string | null {
  const p = parse(url)
  if (!p) return null
  const w = WRAPPERS.find((x) => hostMatches(p.host, x.host) && x.path.test(p.u.pathname))
  if (!w) return url
  const inner = p.u.searchParams.get(w.param)
  return inner && isMerchantUrl(inner) && /^https?:\/\//i.test(inner) ? new URL(inner).toString() : null
}

/** Pode passar pelo `/api/go`: lojista conhecido ou link curto deles, mesmo dentro de um embrulho de afiliado. */
export function isGoTarget(url: string): boolean {
  const inner = unwrapAffiliateUrl(url)
  return !!inner && (isMerchantUrl(inner) || isShortlinkUrl(inner))
}

export const GO_PATH = '/api/go/'
