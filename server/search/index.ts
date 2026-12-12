/**
 * Módulo profundo de busca / listagem de ofertas.
 * Interface pública: listDeals, productSearch, e os adaptadores VTEX usados pelos testes.
 * A orquestração (Pelando, Gatry, pool aquecido, VTEX) fica em lib/ — um só lugar para mudar.
 */
export { applyFilters, toPublic, NoDealsError, listDeals } from './lib/listDeals'
export { productSearch } from './lib/classify'
export {
  VTEX_TIMEOUT_MS,
  VTEX_CACHE_MS,
  VTEX_HEADERS,
  type VtexStore,
  VTEX_STORES,
  VTEX_MAX_STORES,
  routeVtexStores,
  isVtexSearchUrl,
  parseVtexProducts,
  productUrl,
  productToDeal,
  cleanTitle,
  dropPriceOutliers,
  dealsFromVtexPayload,
  vtexEndpoint,
  fetchVtexJson,
  __resetVtexCache,
  searchVtexStores,
} from './lib/vtex'
export {
  SHOPIFY_BR_STORES,
  SHOPIFY_CACHE_MS,
  SHOPIFY_MAX_STORES,
  type ShopifyStore,
  isShopifySearchUrl,
  routeShopifyStores,
  shopifyEndpoint,
  shopifyProductUrl,
  shopifyProductToDeal,
  shopifyQueryFor,
  parseShopifyProducts,
  dealsFromShopifyPayload,
  searchShopifyBrStores,
  __resetShopifyCache,
} from './lib/shopifyBr'
export { isStoreSearchUrl, searchLiveStores, type LiveStoreStatus } from './lib/stores'
export { STORE_SEARCH_MIN_EXACT, storeSearchLinks } from './lib/storeSearch'
export { categoriesOf, routeStores, type StoreCategory } from './lib/storeRouting'
export {
  SHOPEE_ENDPOINT,
  SHOPEE_PAGE_SIZE,
  shopeeAuthorization,
  shopeeCredentials,
  shopeeNodeToDeal,
  shopeePayload,
  searchShopee,
  isShopeeSearchUrl,
  __resetShopee,
} from './lib/shopee'
