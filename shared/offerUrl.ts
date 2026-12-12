import { hostMatches } from './brands'
import { shopeeProductKey } from './shopeeUrls'

const TRACKERS = /^(fbclid|gclid|igshid|mc_cid|mc_eid|msclkid|yclid|_ga|gad_source|gbraid|wbraid)$/i

/** Rastreio genérico: toda a família `utm_*` (inclui `utm_creative_format`, `utm_source_platform`…) + IDs de clique. */
export const isTrackingParam = (name: string): boolean => /^utm_/i.test(name) || TRACKERS.test(name)

/** Ruído de URL que nunca identifica o produto (rastreio interno das lojas, posição em lista, etc.). */
const NOISE_PARAM = /^(ref_?|lv|social_share|channelid|plpredirect|th|psc|qid|sr|pd_rd_\w+|pf_rd_\w+|content-id|dib\w*|crid|sprefix|source|spm|scm|pvid|sku_?ref)$/i

/**
 * Rotas conhecidas em que o PRÓPRIO caminho identifica o produto (ASIN, MLB…) — só nelas a query é ignorada.
 * Em qualquer outro domínio a query é preservada: um segmento numérico longo pode ser categoria, não produto.
 */
const PRODUCT_PATH_BY_HOST: { host: string; path: RegExp }[] = [
  { host: 'amazon.com.br', path: /\/(?:dp|gp\/product|gp\/aw\/d)\/[a-z0-9]{8,}/i },
  { host: 'amazon.com', path: /\/(?:dp|gp\/product|gp\/aw\/d)\/[a-z0-9]{8,}/i },
  { host: 'a.co', path: /^\/d\/[^/]+/i },
  { host: 'mercadolivre.com.br', path: /\/(?:p\/)?MLB-?\d+/i },
  { host: 'mercadolivre.com', path: /\/(?:p\/)?MLB-?\d+/i },
  { host: 'magazineluiza.com.br', path: /\/p\/[a-z0-9]{5,}/i },
  { host: 'kabum.com.br', path: /^\/produto\/\d+/i },
  { host: 'americanas.com.br', path: /^\/produto\/\d+/i },
  { host: 'submarino.com.br', path: /^\/produto\/\d+/i },
  { host: 'aliexpress.com', path: /\/item\/\d+/i },
  { host: 'shopee.com.br', path: /-i\.\d+\.\d+/i },
]

const pathIdentifiesProduct = (host: string, pathname: string) =>
  PRODUCT_PATH_BY_HOST.some((r) => hostMatches(host, r.host) && r.path.test(pathname))

/**
 * Chave de identidade da URL: host + path + parâmetros que identificam o produto.
 * A query é preservada por padrão (`/produto?id=1` × `/produto?id=2`, `/123456?sku=1` × `?sku=2` NÃO colapsam);
 * rastreio/ruído não conta; só em rotas conhecidas de produto a query é descartada.
 * Pares são serializados com percent-encoding para que `a=1%262` e `a=1&b=2` jamais se confundam.
 */
export function offerUrlKey(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '').toLowerCase()
    const shopee = host === 'shopee.com.br' ? shopeeProductKey(url) : null
    if (shopee) return `shopee.com.br/product/${shopee.replace(':', '/')}`
    const base = (host + u.pathname).replace(/\/+$/, '')
    if (pathIdentifiesProduct(host, u.pathname)) return base
    const kept = [...u.searchParams.entries()]
      .filter(([k]) => !isTrackingParam(k) && !NOISE_PARAM.test(k))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .sort()
    return kept.length ? `${base}?${kept.join('&')}` : base
  } catch {
    return url
  }
}
