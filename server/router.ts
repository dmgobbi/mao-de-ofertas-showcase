import { isPelandoId, pelandoCouponResponse } from './coupons'
import { chipById } from '../shared/chips'
import { packOrigin } from '../shared/packOrigin'
import type { DealFilter } from '../shared/types'
import { runDealer } from './dealer'
import { NoDealsError, listDeals, shopeeCredentials } from './search'
import { handleAuthRoute } from './auth'
import type { Ctx, Env } from './env'
import { CLICK_MAX_BYTES, clickRateOk, parseClick, recordClick } from './clicks'
import { addHold, rateLimitOk, readCounts, removeHold, topHolds, validDealKey } from './holds'
import { D1_MAX_BYTES, D1_MAX_ITEMS, isShortCode, loadD1Pack, loadPack, sanitizeSharedPack, saveD1Pack, savePack, type PackRead } from './pack'
import { ensureSid, sessionHash, withSidCookie } from './session'
import { EVENTS_MAX_BYTES, analyticsEvents, eventsRateOk, parseEvents, rateWeight, recordDealStats } from './events'
import { countryOf, deviceOfUa, newAnalyticsBudget, track } from './analytics'
import { handleStatsAdmin, STATS_PATH } from './statsAdmin'
import { refreshStats } from './recsysStats'
import { handlePriceAdmin, isPriceAdminPath } from './priceHistory/admin'
import { refreshPriceHistory } from './priceHistory/serve'
import { handleGo } from './go'
import { handleCatalogAdmin, isCatalogAdminPath } from './catalog/admin'

const EDGE_CACHE = 'public, s-maxage=180, stale-while-revalidate=600, stale-if-error=86400'

const json = (data: unknown, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
  })

function sharedPackResponse(result: PackRead | null): Response {
  if (result?.pack) return json(result.pack, 200, result.pending ? 'no-store' : 'public, s-maxage=300')
  if (result?.pending) {
    const response = json({ error: 'Ainda estamos recuperando os links da mão. Tente de novo em instantes.' }, 503)
    response.headers.set('Retry-After', '5')
    return response
  }
  return json({ error: 'Mão de ofertas não encontrada ou expirada' }, 404)
}

function filterFrom(p: URLSearchParams): DealFilter {
  const f: DealFilter = {}
  const q = p.get('q')?.trim().slice(0, 100)
  if (q) f.q = q
  const chip = p.get('chip')
  if (chip && chipById(chip)) f.chip = chip
  const max = Number(p.get('max'))
  if (Number.isFinite(max) && max > 0) f.max = max
  const store = p.get('store')
  if (store) f.store = store.slice(0, 30)
  if (p.get('free') === '1') f.free = true
  if (p.get('disc') === '1') f.disc = true
  if (p.get('related') === '1') f.related = true
  return f
}

async function holdKeyFrom(request: Request, p: URLSearchParams): Promise<string | null> {
  if (request.method === 'GET') return validDealKey(p.get('dealKey') ?? p.get('id'))
  const body = (await request.json().catch(() => ({}))) as { dealKey?: unknown; id?: unknown }
  return validDealKey(body.dealKey ?? body.id ?? p.get('dealKey') ?? p.get('id'))
}

/**
 * Roteador único, agnóstico de runtime: usado pelo Pages Function (produção),
 * pelo middleware do Vite (npm run dev) e pelo wrangler pages dev.
 */
export async function handleApi(request: Request, env: Env, ctx: Ctx = {}): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '')
  const p = url.searchParams

  try {
    if (request.method === 'GET' && path === '/api/health') {
      // `shopee` diz só se as credenciais da Open API existem (nunca o valor).
      return json({ ok: true, kv: !!env.KV, db: !!env.DB, ai: !!env.AI, shopee: !!shopeeCredentials(env), edgeCache: !!(globalThis as { caches?: { default?: unknown } }).caches?.default })
    }

    if (request.method === 'GET' && path === '/api/config') {
      const clarityId = typeof env.CLARITY_ID === 'string' && /^[A-Za-z0-9]{5,32}$/.test(env.CLARITY_ID) ? env.CLARITY_ID : null
      return json({ clarityId })
    }

    // ---- Cupons (detalhe da Pelando, sob demanda para as próximas cartas) ----
    if (request.method === 'GET' && path === '/api/coupons') {
      const ids = (p.get('ids') ?? '').split(',').map((id) => id.trim()).filter(isPelandoId).slice(0, 10)
      const keys = new Set(ids.map((id) => id.toLowerCase()))
      const changed = new Set((p.get('changed') ?? '').split(',').map((id) => id.trim().toLowerCase()).filter((id) => keys.has(id)))
      return json(await pelandoCouponResponse(ids, ctx, 5, changed), 200, changed.size ? 'no-store' : 'public, no-cache')
    }

    // ---- Histórico de preço: admin (retirada por fonte, status, ingestão externa) ----
    if (isPriceAdminPath(path)) return await handlePriceAdmin(request, env, path)

    // ---- Catálogo das lojas: coletor (ingest, publish, status) ----
    if (isCatalogAdminPath(path)) return await handleCatalogAdmin(request, env, path)

    // ---- Números do site (#102): Analytics Engine + D1, só com Bearer MDO_STATS_TOKEN ----
    if (path === STATS_PATH) return await handleStatsAdmin(request, env)

    // ---- Ofertas -------------------------------------------------------
    if (request.method === 'GET' && path.startsWith('/api/deals')) {
      const cursor = p.get('cursor')
      let filter = filterFrom(p)
      const chipMatch = /^\/api\/deals\/chip\/([a-z0-9]+)$/.exec(path)
      if (chipMatch) {
        const chip = chipById(chipMatch[1])
        if (!chip) return json({ error: 'chip desconhecido' }, 404)
        filter = { ...filter, chip: chip.id, max: filter.max ?? chip.maxPrice }
      } else if (path === '/api/deals/hottest') {
        filter = { ...filter, q: undefined, chip: undefined }
      }
      refreshStats(env, ctx)
      await refreshPriceHistory(env, ctx)
      const res = await listDeals(env, ctx, filter, cursor)
      return json(res, 200, res.stale ? 'public, s-maxage=30, stale-if-error=86400' : EDGE_CACHE)
    }

    // ---- Dealer --------------------------------------------------------
    if (path === '/api/dealer' && (request.method === 'GET' || request.method === 'POST')) {
      let q = p.get('q') ?? ''
      let base = filterFrom(p)
      let withDeals = p.get('deals') === '1'
      if (request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { q?: string; base?: DealFilter; deals?: boolean }
        q = body.q ?? q
        base = { ...base, ...body.base }
        withDeals = body.deals ?? withDeals
      }
      const out = await runDealer(env, ctx, { q: q.slice(0, 200), base: { ...base, q: undefined }, withDeals })
      return json(out)
    }

    // ---- Holds (comunidade, D1) ----------------------------------------
    if (path === '/api/holds/top' && request.method === 'GET') {
      const limit = Number(p.get('limit') ?? 20)
      return json({ items: await topHolds(env, limit) })
    }
    if (path === '/api/holds' && request.method === 'GET') {
      const keys = (p.get('keys') ?? '')
        .split(',')
        .map((k) => validDealKey(k))
        .filter((k): k is string => !!k)
        .slice(0, 50)
      return json({ counts: await readCounts(env, keys) })
    }
    if (path === '/api/holds' && (request.method === 'POST' || request.method === 'DELETE')) {
      const { sid, issued } = ensureSid(request)
      const hash = await sessionHash(sid)
      const key = await holdKeyFrom(request, p)
      if (!key) return withSidCookie(json({ error: 'oferta inválida' }, 400), request, sid, issued)
      if (!env.DB) {
        return withSidCookie(json({ holds: 0, held: request.method === 'POST', skipped: true }), request, sid, issued)
      }
      if (!rateLimitOk(hash)) {
        return withSidCookie(json({ error: 'Calma aí — tenta de novo em instantes.' }, 429), request, sid, issued)
      }
      const holds = request.method === 'POST' ? await addHold(env, key, hash) : await removeHold(env, key, hash)
      return withSidCookie(json({ holds, held: request.method === 'POST' }), request, sid, issued)
    }

    // ---- Ida à loja (#52): 302 direto para o lojista, monetizado agora, clique no D1. Nunca Pelando/dpl/Gatry. ----
    const goMatch = /^\/api\/go\/([^/]+)$/.exec(path)
    if (goMatch) return await handleGo(request, env, ctx, goMatch[1])

    // ---- Click-out (#32): beacon do “Ir para a loja”, sem redirecionar --------
    if (path === '/api/click' && request.method === 'POST') {
      const text = await request.text()
      if (text.length > CLICK_MAX_BYTES) return new Response(null, { status: 413 })
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        return json({ error: 'clique inválido' }, 400)
      }
      const click = parseClick(body)
      if (!click) return json({ error: 'clique inválido' }, 400)
      const { sid, issued } = ensureSid(request)
      const hash = await sessionHash(sid)
      if (!clickRateOk(hash)) return withSidCookie(new Response(null, { status: 429 }), request, sid, issued)
      if (env.DB) {
        const write = recordClick(env, click, hash).catch(() => false)
        // Não segura a resposta: o beacon já foi; a gravação termina no waitUntil.
        if (ctx.waitUntil) ctx.waitUntil(write)
        else await write
      }
      return withSidCookie(new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }), request, sid, issued)
    }

    // ---- Eventos do deck (#47): lote por sendBeacon (text/plain), anônimo, validado e limitado ----------
    if (path === '/api/events' && request.method === 'POST') {
      const text = await request.text()
      if (text.length > EVENTS_MAX_BYTES) return new Response(null, { status: 413 })
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        return json({ error: 'eventos inválidos' }, 400)
      }
      const events = parseEvents(body)
      if (!events) return json({ error: 'eventos inválidos' }, 400)
      const { sid, issued } = ensureSid(request)
      const hash = await sessionHash(sid)
      if (!eventsRateOk(hash, rateWeight(events))) return withSidCookie(new Response(null, { status: 429 }), request, sid, issued)
      // Analytics Engine: escrita síncrona e não bloqueante, um ponto por evento (teto de 250 por invocação).
      track(env, analyticsEvents(events, { session: hash, country: countryOf(request), device: deviceOfUa(request) }), newAnalyticsBudget())
      if (env.DB) {
        const write = recordDealStats(env, events).catch(() => 0)
        if (ctx.waitUntil) ctx.waitUntil(write)
        else await write
      }
      return withSidCookie(new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }), request, sid, issued)
    }

    // ---- Packs curtos (D1, /p/:code) -----------------------------------
    if (path === '/api/packs' && request.method === 'POST') {
      const text = await request.text()
      if (text.length > D1_MAX_BYTES) return json({ error: 'mão grande demais' }, 413)
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return json({ error: 'mão vazia ou inválida' }, 400)
      }
      const pack = await sanitizeSharedPack(parsed, env, { maxItems: D1_MAX_ITEMS })
      if (!pack) return json({ error: 'mão vazia ou inválida' }, 400)
      const code = await saveD1Pack(env, pack)
      if (!code) return json({ mode: 'inline', code: null, url: null })
      return json({ mode: 'd1', code, url: `${packOrigin(url.origin)}/p/${code}` })
    }
    const d1PackMatch = /^\/api\/packs\/([A-Za-z0-9]+)$/.exec(path)
    if (d1PackMatch && request.method === 'GET') {
      if (!isShortCode(d1PackMatch[1])) return json({ error: 'Mão de ofertas não encontrada ou expirada' }, 404)
      return sharedPackResponse(await loadD1Pack(env, d1PackMatch[1]))
    }

    // ---- Pack compartilhável (KV, legado /pack/:id) --------------------
    if (path === '/api/pack' && request.method === 'POST') {
      const text = await request.text()
      if (text.length > 120_000) return json({ error: 'mão grande demais' }, 413)
      const pack = await sanitizeSharedPack(JSON.parse(text), env)
      if (!pack) return json({ error: 'mão vazia ou inválida' }, 400)
      const id = await savePack(env, pack)
      // Sem KV (dev local): o cliente cai para o link com payload no hash.
      if (!id) return json({ mode: 'inline', id: null, url: null })
      return json({ mode: 'kv', id, url: `${packOrigin(url.origin)}/pack/${id}` })
    }
    const packMatch = /^\/api\/pack\/([A-Za-z0-9]+)$/.exec(path)
    if (packMatch && request.method === 'GET') {
      return sharedPackResponse(await loadPack(env, packMatch[1]))
    }

    // ---- Conta (opcional) e carrinho sincronizado -----------------------
    const authResponse = await handleAuthRoute(request, env, path)
    if (authResponse) return authResponse

    return json({ error: 'não encontrado' }, 404)
  } catch (e) {
    if (e instanceof NoDealsError) {
      return json({ error: 'Não conseguimos buscar ofertas agora. Tente de novo em instantes.', code: 'no_deals' }, 503)
    }
    return json({ error: 'Algo deu errado. Tente de novo.' }, 500)
  }
}
