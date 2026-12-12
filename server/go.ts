import { hostMatches, hostOf, resolveBrand } from '../shared/brands'
import { isBlockedUrl, isGoTarget, isShortlinkUrl, unwrapAffiliateUrl } from '../shared/merchants'
import { shopeePackSource, shopeeProductKey } from '../shared/shopeeUrls'
import { originOf, storeKeyOf } from '../shared/analytics'
import { classifyCategory } from '../shared/categories'
import type { Deal, DealSource } from '../shared/types'
import { countryOf, deviceOfUa, refHost, track, type AnalyticsEvent } from './analytics'
import { findDeal } from './cache'
import { catalogDealFor } from './catalog/store'
import { CLICK_SOURCES, DEAL_ID, clickRateOk, recordClick, type ClickSource } from './clicks'
import type { Ctx, Env } from './env'
import { monetize } from './monetize'
import { SHOPIFY_BR_STORES, VTEX_STORES } from './search'
import { createShopeeOfferLookup } from './search/lib/shopee'
import { ensureSid, sessionHash, withSidCookie } from './session'
import { createShortlinkResolver } from './shortlinks'

/** No clique, um link curto ainda não resolvido tem pouco tempo: um salto do a.co leva ~1s. */
export const GO_SHORTLINK_BUDGET_MS = 2_500
export const GO_SHORTLINK_MAX_FETCHES = 5

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }

/** Sem destino seguro: volta para a Home (nunca 404 seco no meio de uma compra, nunca para a Pelando). */
const home = () => new Response(null, { status: 302, headers: { Location: '/', ...NO_STORE } })

const isHttp = (u: string) => /^https?:\/\//i.test(u)

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return ''
  }
}

/** Vitrine ao vivo (VTEX / Shopify BR) pelo host: mantém a nossa UTM quando a oferta veio do `?u=`. */
function liveSourceOf(host: string | undefined): DealSource | undefined {
  if (!host) return undefined
  const h = (s: { host: string }) => hostMatches(host, s.host.replace(/^www\./, ''))
  if (VTEX_STORES.some(h)) return 'vtex'
  if (SHOPIFY_BR_STORES.some(h)) return 'shopify'
  return undefined
}

/**
 * `GET /api/go/:id[?s=card|card-body|cart|grid|shared][&u=<url do lojista>]` (#52) — defesa em profundidade do link de compra.
 *
 * 1. Destino: o `sourceUrl` da oferta no NOSSO snapshot (memória/bundle). Fora do cache (carrinho antigo, pack
 *    compartilhado), o `?u=` só vale se for lojista conhecido ou link curto deles (`shared/merchants.ts`): nada de redirect aberto.
 * 2. Ainda é link curto (a.co, meli.la…)? Resolve com o cache de 24h do KV e orçamento curto; falhou, segue o próprio link curto.
 * 3. `monetize()` com a env DESTE pedido: um `/api/deals` antigo em cache de borda não sai sem a nossa tag.
 * 4. Registra o clique no D1 e o ponto `buy` no Analytics Engine (cada um só se o binding existir, sempre no
 *    waitUntil) e responde 302. Pelando, `dpl` e Gatry: nunca.
 */
export async function handleGo(request: Request, env: Env, ctx: Ctx, rawId: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', ...NO_STORE } })
  }
  const url = new URL(request.url)
  const id = safeDecode(rawId)
  if (!DEAL_ID.test(id)) return home()
  const s = url.searchParams.get('s') ?? ''
  const source: ClickSource = (CLICK_SOURCES as readonly string[]).includes(s) ? (s as ClickSource) : 'card'

  const u = url.searchParams.get('u') ?? ''
  const shopee = id.startsWith('shopee:')
  const shopeeTarget = shopee ? shopeePackSource(id, 'shopee', u) : undefined
  if (shopee && !shopeeTarget) return home()
  const key = shopeeTarget ? shopeeProductKey(shopeeTarget) : null
  const official = key ? await createShopeeOfferLookup(env)(url.searchParams.get('sp'), id, key) : null
  const deal = shopee ? official?.deal ?? null : id.startsWith('cat:') ? await catalogDealFor(env, id).catch(() => null) : await findDeal(env, id).catch(() => null)
  let target = shopeeTarget ?? null
  if (!target) {
    if (deal && isHttp(deal.sourceUrl) && !isBlockedUrl(deal.sourceUrl)) target = deal.sourceUrl
    else if (isHttp(u) && isGoTarget(u)) target = u
  }
  // Deep link de afiliado (de quem postou, ou o nosso com ID antigo): fica só a URL do lojista, que monetize reembrulha.
  target = target ? unwrapAffiliateUrl(target) : null
  if (!target || isBlockedUrl(target)) return home()

  if (isShortlinkUrl(target)) {
    const resolver = createShortlinkResolver({ kv: env.KV, budgetMs: GO_SHORTLINK_BUDGET_MS, maxFetches: GO_SHORTLINK_MAX_FETCHES })
    target = (await resolver.resolve(target).catch(() => null)) ?? target
  }

  const host = hostOf(target)
  const location = monetize(target, deal?.store, env, {
    source: shopee ? 'shopee' : deal?.source ?? liveSourceOf(host),
    shopeeOfferUrl: official?.deal.affiliateUrl,
  })
  if (!isHttp(location) || isBlockedUrl(location)) return home()

  const res = new Response(null, { status: 302, headers: { Location: location, ...NO_STORE } })
  if (request.method === 'HEAD') return res

  const { sid, issued } = ensureSid(request)
  const hash = await sessionHash(sid)
  if ((env.DB || env.ANALYTICS) && clickRateOk(hash)) {
    const brand = resolveBrand({ host })
    if (env.ANALYTICS) {
      // Clique de compra capturado no servidor (#102): vale mesmo sem JavaScript/beacon do cliente.
      const buy = buyEvent(request, id, hash, source, deal, storeKeyOf(deal?.store) ?? brand?.key ?? host ?? null)
      const write = Promise.resolve().then(() => track(env, buy))
      if (ctx.waitUntil) ctx.waitUntil(write)
      else await write
    }
    if (env.DB) {
      const store = (deal?.store?.name || brand?.name || host || 'loja').slice(0, 60)
      const write = recordClick(env, { dealId: id, store, host: host ?? null, source }, hash).catch(() => false)
      if (ctx.waitUntil) ctx.waitUntil(write)
      else await write
    }
  }
  return withSidCookie(res, request, sid, issued)
}

type GoDeal = Pick<Deal, 'title' | 'price' | 'discountPercentage' | 'source' | 'origin' | 'store'> & { catalog?: { tier?: 'A' | 'B' } }

/** Ponto `buy` do Analytics Engine: loja, carta, origem, degrau, preço, referrer (host) e país, tudo do lado do servidor. */
function buyEvent(request: Request, id: string, session: string, source: ClickSource, deal: GoDeal | null, store: string | null): AnalyticsEvent {
  const discount = deal?.discountPercentage
  return {
    event: 'buy',
    session,
    store,
    category: deal ? classifyCategory(deal.title, deal.store?.brand) : null,
    dealId: id,
    origin: originOf({ id, source: deal?.source, origin: deal?.origin }),
    tier: deal?.catalog?.tier ?? null,
    referrer: refHost(request.headers.get('referer')),
    country: countryOf(request),
    device: deviceOfUa(request),
    route: `go:${source}`,
    price: deal?.price ?? null,
    discount: typeof discount === 'number' && discount > 0 && discount < 100 ? Math.round(discount) : null,
  }
}
