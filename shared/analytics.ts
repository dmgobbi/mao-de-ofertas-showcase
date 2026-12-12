import type { DealSource, StoreInfo } from './types'

/**
 * Chaves comuns ao cliente (`src/lib/events.ts`) e ao servidor (`/api/go`) para o Analytics Engine.
 * As duas pontas precisam gravar a MESMA loja e a MESMA origem, senão o funil por loja não fecha.
 */
export const DEAL_ORIGINS = ['catalogo', 'comunidade', 'busca'] as const
export type DealOrigin = (typeof DEAL_ORIGINS)[number]

/** Catálogo das lojas (`cat:`), vitrine ao vivo da busca (VTEX, Shopify BR, Shopee) ou comunidade (Pelando, Gatry). */
export function originOf(d: { id: string; source?: DealSource; origin?: 'community' | 'store' }): DealOrigin | null {
  if (d.source === 'catalog' || d.id.startsWith('cat:')) return 'catalogo'
  if (d.origin === 'store' || d.source === 'vtex' || d.source === 'shopify' || d.source === 'shopee' || d.id.startsWith('shopee:')) return 'busca'
  if (d.source === 'pelando' || d.source === 'gatry' || d.origin === 'community') return 'comunidade'
  return null
}

/** Chave estável da loja: a marca local de `shared/brands.ts`, senão o slug. A mesma que o ranker usa. */
export const storeKeyOf = (store: Pick<StoreInfo, 'brand' | 'slug'> | null | undefined): string | null => store?.brand || store?.slug || null
