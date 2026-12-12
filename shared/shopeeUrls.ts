export const SHOPEE_MAX_PAGE = 3
const PRODUCT_PATH = /^(?:\/(?:universal-link\/)?product\/([1-9]\d{0,18})\/([1-9]\d{0,18})|\/(?:[^/]+-)?i\.([1-9]\d{0,18})\.([1-9]\d{0,18}))\/?$/
const PRODUCT_KEY = /^([1-9]\d{0,18}):([1-9]\d{0,18})$/
const FLASH_DEAL_ID = /^shopee:flash:([1-9]\d{0,18}):([1-9]\d{0,18})$/
const SHOP_ITEM_DEAL_ID = /^shopee:([1-9]\d{0,18}):([1-9]\d{0,18})$/
const LEGACY_DEAL_ID = /^shopee:([1-9]\d{0,18})$/

/** Identidade shop/item embutida no id da oferta (flash, shop:item, ou só item legado). */
function idsFromShopeeDealId(id: string): { shopId?: string; itemId: string } | null {
  const flash = FLASH_DEAL_ID.exec(id)
  if (flash) return { shopId: flash[1], itemId: flash[2] }
  const shopItem = SHOP_ITEM_DEAL_ID.exec(id)
  if (shopItem) return { shopId: shopItem[1], itemId: shopItem[2] }
  const legacy = LEGACY_DEAL_ID.exec(id)
  if (legacy) return { itemId: legacy[1] }
  return null
}
const SHORT_PATH = /^\/[a-zA-Z0-9]{4,32}\/?$/
const TRACKING_PARAM = /^(?:affiliate_id|sub_id|mmp_pid|uls_trackid|utm_(?:source|medium|campaign|content))$/i

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

const isSafeHttps = (url: URL | null): url is URL => Boolean(url && url.protocol === 'https:' && !url.port && !url.username && !url.password)

export function validShopeePageRef(value: unknown): string | undefined {
  const match = typeof value === 'string' && /^[1-9]:[0-9a-f]{64}$/.test(value)
  return match && Number(value[0]) <= SHOPEE_MAX_PAGE ? value : undefined
}

export function isShopeeShortlink(raw: string): boolean {
  const url = parseUrl(raw)
  return isSafeHttps(url) && (url.hostname === 's.shopee.com.br' || url.hostname === 'shope.ee') && SHORT_PATH.test(url.pathname)
}

/** A identidade do produto independe do caminho curto ou do título da página. */
export function shopeeProductKey(raw: string, { includeAdLanding = false } = {}): string | null {
  const url = parseUrl(raw)
  if (!isSafeHttps(url) || (url.hostname !== 'shopee.com.br' && url.hostname !== 'www.shopee.com.br')) return null
  const pathname = includeAdLanding ? url.pathname.replace(/^\/opaanlp\//, '/product/') : url.pathname
  const match = PRODUCT_PATH.exec(pathname)
  return match ? `${match[1] ?? match[3]}:${match[2] ?? match[4]}` : null
}

function redirectedProductKey(url: URL): string | null {
  if (url.hostname !== 's.shopee.com.br' || url.pathname !== '/an_redir') return null
  const links = url.searchParams.getAll('origin_link')
  return links.length === 1 ? shopeeProductKey(links[0]) : null
}

/**
 * Packs de cliente podem fornecer os IDs do produto. O destino é sempre reconstruído a partir deles.
 * null descarta um item Shopee sem identidade válida. undefined mantém o tratamento das outras lojas.
 */
export function shopeePackSource(id: string, source: string, raw: string, productKey?: unknown): string | null | undefined {
  const shopeeDeal = source === 'shopee' || id.startsWith('shopee:')
  const url = parseUrl(raw)
  const host = url?.hostname.replace(/\.$/, '') ?? ''
  if (!shopeeDeal && !/(^|\.)(?:shopee\.com\.br|shope\.ee)$/.test(host)) return undefined
  const pathKey = isSafeHttps(url) ? shopeeProductKey(raw) ?? redirectedProductKey(url) : null
  const key = shopeeDeal && typeof productKey === 'string' ? productKey : pathKey
  const match = typeof key === 'string' ? PRODUCT_KEY.exec(key) : null
  if (shopeeDeal) {
    const fromId = idsFromShopeeDealId(id)
    if (!fromId) return null
    if (match) {
      if (fromId.itemId !== match[2] || (fromId.shopId && fromId.shopId !== match[1])) return null
      return `https://shopee.com.br/product/${match[1]}/${match[2]}`
    }
    // Sem URL de produto: o id flash/shop:item já traz a identidade.
    return fromId.shopId ? `https://shopee.com.br/product/${fromId.shopId}/${fromId.itemId}` : null
  }
  if (!match) return null
  return `https://shopee.com.br/product/${match[1]}/${match[2]}`
}

/** Formatos Shopee BR aceitos para preservar atribuição. Um redirect explícito deve apontar para um produto Shopee. */
export function isShopeeAffiliateUrl(raw: string, productKey?: string): boolean {
  const url = parseUrl(raw)
  if (!isSafeHttps(url)) return false
  if (url.hostname === 's.shopee.com.br' && url.pathname === '/an_redir') {
    const key = redirectedProductKey(url)
    return Boolean(key && (!productKey || productKey === key))
  }
  if (url.hostname === 's.shopee.com.br' || url.hostname === 'shope.ee') return isShopeeShortlink(raw)
  const key = shopeeProductKey(raw)
  return Boolean(key && (!productKey || productKey === key) && [...url.searchParams.keys()].some((param) => TRACKING_PARAM.test(param)))
}
