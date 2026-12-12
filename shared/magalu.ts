export const MAGALU_HOSTS = ['magazineluiza.com.br', 'magalu.com', 'magalu.com.br', 'magazinevoce.com.br'] as const

const PRODUCT_PATH = /^\/(?:(?<slug>[^/]+)\/)?p\/(?<sku>[a-z0-9]+)(?:\/(?<category>[a-z0-9]+)(?:\/(?<subcategory>[a-z0-9]+))?)?\/?$/i

export function magaluProductSku(path: string): string | undefined {
  return PRODUCT_PATH.exec(path)?.groups?.sku
}

export function magaluProductPath(path: string): string | undefined {
  const product = PRODUCT_PATH.exec(path)?.groups
  if (!product) return undefined
  const { slug, sku, category, subcategory } = product
  return slug && slug.toLowerCase() !== 'produto' && category && subcategory
    ? `/${slug}/p/${sku}/${category}/${subcategory}/`
    : `/p/${sku}/`
}
