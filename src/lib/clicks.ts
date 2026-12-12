import { GO_PATH, isBlockedUrl, isGoTarget } from '../../shared/merchants'
import { isShopeeAffiliateUrl, shopeeProductKey, validShopeePageRef } from '../../shared/shopeeUrls'
import type { PublicDeal, StoreSearchLink } from '../../shared/types'
import { trackDeal } from './events'
import { tasteStore } from './tasteProfile'

export type ClickSource = 'card' | 'card-body' | 'cart' | 'grid' | 'shared' | 'store-search'

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return undefined
  }
}

const DEAL_ID = /^[\w.:-]{1,80}$/
const HTTP = /^https?:\/\//i
type OutboundDeal = Pick<PublicDeal, 'id' | 'url'> & Partial<Pick<PublicDeal, 'source' | 'shopeePageRef'>>

/**
 * href de TODO botão de compra (carta ↗, “Ir para a loja”, grade, pack compartilhado) — #52.
 * - Lojista conhecido ou link curto dele: `/api/go/:id?s=…&u=…`. O servidor acha a oferta no cache, expande link curto,
 *   aplica a NOSSA tag com a env do momento, registra o clique e responde 302 direto para a loja. `u` é a reserva
 *   para ofertas fora do cache (carrinho antigo), aceita só para lojistas da lista.
 * - Lojista fora da lista: o link do lojista, direto (já monetizado pelo servidor).
 * - Pelando / dpl / Gatry / não-http: nunca vira href; `/api/go/:id` sem `u` (o servidor acha a oferta ou volta para a Home).
 */
export function outboundHref(deal: OutboundDeal, source: ClickSource): string {
  const id = DEAL_ID.test(deal.id) ? deal.id : 'x'
  const go = `${GO_PATH}${encodeURIComponent(id)}?s=${source}`
  if (!HTTP.test(deal.url) || isBlockedUrl(deal.url)) return go
  if (deal.source === 'shopee') {
    // O link emitido pela Open API já tem atribuição. Clique direto com o mesmo beacon dos demais links externos.
    if (isShopeeAffiliateUrl(deal.url)) return deal.url
    if (!shopeeProductKey(deal.url)) return go
    const reference = validShopeePageRef(deal.shopeePageRef)
    if (reference) return `${go}&u=${encodeURIComponent(deal.url)}&sp=${encodeURIComponent(reference)}`
  }
  if (DEAL_ID.test(deal.id) && isGoTarget(deal.url)) return `${go}&u=${encodeURIComponent(deal.url)}`
  return deal.url
}

function beacon(body: string): void {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  if (nav?.sendBeacon && nav.sendBeacon('/api/click', new Blob([body], { type: 'application/json' }))) return
  if (typeof fetch === 'function') {
    void fetch('/api/click', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => {})
  }
}

/**
 * Clique em “Também procurar em” (busca da loja, não oferta): só o beacon, com id fixo por loja e só o host — nem a
 * consulta nem a URL saem do aparelho. Não mexe no gosto (não há produto). Nunca lança.
 */
export function trackStoreSearch(link: Pick<StoreSearchLink, 'store' | 'name' | 'url'>): void {
  try {
    beacon(JSON.stringify({ dealId: `busca:${link.store}`, store: link.name, host: hostOf(link.url), source: 'store-search' }))
  } catch {
    /* rastreio nunca quebra a ida à loja */
  }
}

const viaGo = (deal: OutboundDeal, source: ClickSource) => outboundHref(deal, source).startsWith(GO_PATH)

/**
 * Click-out anônimo (#32): dispara e esquece. Gosto e eventos sempre; o beacon `/api/click` só quando o href vai direto
 * para a loja (pelo `/api/go` o servidor registra). Nunca lança e nunca atrasa o toque.
 */
export function trackOutbound(deal: Pick<PublicDeal, 'id' | 'url' | 'store'> & Partial<PublicDeal>, source: ClickSource): void {
  try {
    // Ir para a loja é o sinal mais forte do gosto (+3): vale no aparelho e vai para o recomendador.
    if (deal.title && typeof deal.price === 'number') {
      tasteStore.event('click', deal as PublicDeal)
      trackDeal('click', deal as PublicDeal)
    }
  } catch {
    /* gosto nunca quebra a ida à loja */
  }
  // Pelo /api/go o servidor já registra o clique no D1: o beacon contaria duas vezes.
  if (viaGo(deal, source)) return
  try {
    beacon(JSON.stringify({ dealId: deal.id, store: deal.store?.name || deal.store?.slug || '', host: deal.store?.domain || hostOf(deal.url), source }))
  } catch {
    /* rastreio nunca quebra a ida à loja */
  }
}
