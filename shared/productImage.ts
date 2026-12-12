/**
 * URLs de foto de produto: sobe a resolução que a loja já publica e descreve srcset/tamanho
 * estimado, para a carta nunca esticar um thumbnail.
 *
 * KaBuM! usa sufixo `_p` (90 px), `_m` (200), `_g` (395), `_gg` (1000).
 * Amazon usa `._AC_SR240,220_` e afins; a foto nativa (ou `._SL1000_`) é bem maior.
 * VTEX aceita `/ids/{id}-{w}-{h}/` e, sem tamanho no caminho, costuma já ser a foto grande.
 * Pelando assina o transform (`/0x300/`); não dá para pedir outro tamanho com a mesma assinatura.
 */
const KABUM_HOST = /(?:^|\.)kabum\.com\.br$/i
const AMAZON_CDN = /(?:^|\.)(?:media-amazon\.com|ssl-images-amazon\.com)$/i
const VTEX_CDN = /(?:^|\.)(?:vtexassets\.com|vteximg\.com\.br)$/i
const PELANDO_CDN = /(?:^|\.)pelando\.com\.br$/i

/**
 * VTEX cujo redimensionador sob demanda responde 429 em ~metade dos tamanhos pedidos (medido em 02/12/2026 na Hering:
 * 400/800/1000 com ~50% de 429, a foto original sempre 200). Nelas pedimos só a foto original, sem srcset.
 */
const VTEX_NO_RESIZE = /^hering\./i

const KABUM_EDGE: Record<string, number> = { p: 90, m: 200, g: 395, gg: 1000 }
const KABUM_SUF = /_(p|m|g|gg)(\.(?:jpe?g|png|webp))(\?.*)?$/i
const AMAZON_MOD = /\._[^.]+_\.(jpe?g|png|webp)$/i
const VTEX_IDS = /\/arquivos\/ids\/(\d+)(?:-(\d+)-(\d+))?\//i
const PELANDO_SIZE = /\/0x(\d+)\//i

export const HERO_MIN_EDGE = 480

export type ImageVariant = { url: string; width: number }
export type ProductImage = {
  src: string
  srcSet?: string
  /** Lado menor estimado em pixels nativos; `null` se não conhecemos. */
  edge: number | null
  width?: number
  height?: number
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

function kabumUpgrade(url: string): ProductImage {
  const m = url.match(KABUM_SUF)
  const make = (tag: 'g' | 'gg') => url.replace(KABUM_SUF, `_${tag}$2$3`)
  if (!m) return { src: url, edge: null }
  const variants: ImageVariant[] = [
    { url: make('g'), width: KABUM_EDGE.g },
    { url: make('gg'), width: KABUM_EDGE.gg },
  ]
  return {
    src: make('gg'),
    srcSet: variants.map((v) => `${v.url} ${v.width}w`).join(', '),
    edge: KABUM_EDGE.gg,
    width: KABUM_EDGE.gg,
    height: KABUM_EDGE.gg,
  }
}

function amazonUpgrade(url: string): ProductImage {
  const sl = AMAZON_MOD.test(url) ? url.replace(AMAZON_MOD, '._SL1000_.$1') : url
  // A foto nativa muitas vezes é menor que 1000 px; piso conservador para o herói.
  return { src: sl, edge: 500 }
}

function vtexUpgrade(url: string): ProductImage {
  if (VTEX_NO_RESIZE.test(hostOf(url) ?? '')) return { src: url, edge: 1000 }
  const m = url.match(VTEX_IDS)
  if (!m) return { src: url, edge: 1000 }
  const id = m[1]
  const current = m[2] ? Number(m[2]) : 1000
  const sized = (w: number) => url.replace(VTEX_IDS, `/arquivos/ids/${id}-${w}-${w}/`)
  const variants = [400, 800, 1000].map((w) => ({ url: sized(w), width: w }))
  const src = current >= 800 ? url : sized(1000)
  return {
    src,
    srcSet: variants.map((v) => `${v.url} ${v.width}w`).join(', '),
    edge: Math.max(current, 1000),
    width: 1000,
    height: 1000,
  }
}

function pelandoInfo(url: string): ProductImage {
  const m = url.match(PELANDO_SIZE)
  const edge = m ? Number(m[1]) : 300
  return { src: url, edge }
}

/** Versão mais nítida da URL, com srcset quando a loja oferece tamanhos de verdade. */
export function productImage(url: string): ProductImage {
  if (!url) return { src: url, edge: null }
  const host = hostOf(url)
  if (!host) return { src: url, edge: null }
  if (KABUM_HOST.test(host)) return kabumUpgrade(url)
  if (AMAZON_CDN.test(host)) return amazonUpgrade(url)
  if (VTEX_CDN.test(host)) return vtexUpgrade(url)
  if (PELANDO_CDN.test(host)) return pelandoInfo(url)
  return { src: url, edge: null }
}

export function upgradeImageUrl(url: string): string {
  return productImage(url).src
}

/** Lado menor estimado. Sem pista, `null`. */
export function estimatedEdge(url: string): number | null {
  return productImage(url).edge
}

/** Foto nítida o bastante para a 1ª carta da Home (e o topo da Mesa), em tela retina. */
export function isHeroSharp(url: string): boolean {
  const edge = estimatedEdge(url)
  return edge === null || edge >= HERO_MIN_EDGE
}

export function imageSrcSet(url: string): string | undefined {
  return productImage(url).srcSet
}
