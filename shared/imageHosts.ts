/** CDNs de imagem usados pelas ofertas. A validação é por hostname, sem curingas soltos. */
const exactHosts = new Set([
  'images.kabum.com.br',
  'cdn.shopify.com',
  'm.media-amazon.com',
  'media.pelando.com.br',
  'd3h0muvr7057ky.cloudfront.net',
  'gatry.com',
  'cf.shopee.com.br',
])

const suffixHosts = [
  'vtexassets.com',
  'vteximg.com.br',
  'media-amazon.com',
  'ssl-images-amazon.com',
  'pelando.com.br',
  'gatry.com',
  'lebiscuit.com.br',
  'susercontent.com',
  'mlstatic.com',
]

const corsExactHosts = new Set(['cdn.shopify.com'])
const corsSuffixHosts = ['vtexassets.com', 'vteximg.com.br', 'media-amazon.com', 'ssl-images-amazon.com', 'pelando.com.br']

const ipLike = (hostname: string) =>
  hostname.includes(':') || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)

/** Hosts cuja resposta já permite leitura de pixels diretamente no navegador. */
export function imageHostHasCors(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return corsExactHosts.has(host) || corsSuffixHosts.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

/** Allowlist estrita de CDNs de imagem conhecidos. Não aceita IPs, localhost ou sufixos parecidos. */
export function imageHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || ipLike(host)) return false
  if (exactHosts.has(host)) return true
  return suffixHosts.some((suffix) => host.endsWith(`.${suffix}`))
}

/** Pistas de imagem "sem foto" no caminho: a loja devolve um quadro genérico em vez de 404. */
const PLACEHOLDER_PATH = /(?:^|[/_.-])(?:no[-_]?image|sem[-_]?(?:foto|imagem)|image[-_]?(?:not[-_]?found|unavailable|indisponivel)|imagem[-_]?indisponivel|placeholder|default[-_]?product)(?:[/_.-]|$)/i

/**
 * A oferta tem uma URL de foto que vale tentar: https, com host público, sem credenciais e sem cara de "sem imagem".
 * Não garante que a foto carrega (isso é o canário de imagens e o plano B do cliente), só barra o que nunca vai carregar.
 */
export function imageUrlUsable(value: unknown): boolean {
  if (typeof value !== 'string' || !value || value.length > 2048) return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    const host = url.hostname.toLowerCase()
    if (!host || host === 'localhost' || host.endsWith('.localhost') || ipLike(host)) return false
    return !PLACEHOLDER_PATH.test(decodeURIComponent(url.pathname))
  } catch {
    return false
  }
}
