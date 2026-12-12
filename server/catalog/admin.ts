import { isoDay } from '../../shared/priceHistory'
import type { Env } from '../env'
import { safeEqual } from '../priceHistory/admin'
import { catalogLimits } from './limits'
import { enrichBatch } from './enrich'
import { publishFrom } from './publish'
import { budgetUsed, ingestBatch, SOURCE_RE, type CatalogSource } from './store'

/**
 * Rotas do coletor (Bearer MDO_INGEST_TOKEN). Sem token configurado: 404, como se não existissem.
 *  - POST /api/admin/catalog/ingest   { run, source, items }
 *  - POST /api/admin/catalog/enrich   (histórico externo do Keepa BR → hist, reavalia o degrau)
 *  - POST /api/admin/catalog/publish?shard=N
 *  - GET  /api/admin/catalog/status
 *  - POST /api/admin/catalog/disable?store=americanas   (e /enable)
 */
const PREFIX = '/api/admin/catalog'
const MAX_BODY = 600 * 1024
export const isCatalogAdminPath = (path: string) => path === PREFIX || path.startsWith(PREFIX + '/')

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })

function authorized(request: Request, env: Env): boolean {
  const token = env.MDO_INGEST_TOKEN
  if (!token || token.length < 24) return false
  const got = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim() ?? ''
  return safeEqual(got, token)
}

export async function handleCatalogAdmin(request: Request, env: Env, path: string): Promise<Response> {
  if (!env.MDO_INGEST_TOKEN) return reply({ error: 'not found' }, 404)
  if (!authorized(request, env)) return reply({ error: 'unauthorized' }, 401)
  if (!env.DB) return reply({ error: 'sem D1' }, 503)
  const sub = path.slice(PREFIX.length)
  const url = new URL(request.url)
  const limits = catalogLimits(env)

  if (request.method === 'POST' && sub === '/ingest') {
    const text = await request.text()
    if (text.length > MAX_BODY) return reply({ error: 'lote grande demais' }, 413)
    let body: { source?: unknown; items?: unknown } | null = null
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
    const source = typeof body?.source === 'string' ? body.source : ''
    if (!SOURCE_RE.test(source) || !Array.isArray(body?.items)) return reply({ error: 'corpo inválido' }, 400)
    const store = source.startsWith('vtex:') ? source.slice(5) : source
    const off = await env.DB.prepare('SELECT 1 AS x FROM catalog_meta WHERE k = ?').bind('off:' + store).first()
    if (off) return reply({ ok: true, accepted: 0, written: 0, disabled: true })
    return reply(await ingestBatch(env, env.DB, source as CatalogSource, body!.items as unknown[], limits))
  }

  if (request.method === 'POST' && sub === '/publish') {
    const shard = Math.max(0, Math.min(10_000, parseInt(url.searchParams.get('shard') ?? '0', 10) || 0))
    try {
      return reply({ ok: true, ...(await publishFrom(env, env.DB, shard, limits)) })
    } catch (e) {
      return reply({ error: e instanceof Error ? e.message : 'falha ao publicar' }, 500)
    }
  }

  if (request.method === 'POST' && sub === '/enrich') {
    try {
      return reply(await enrichBatch(env, env.DB, limits))
    } catch (e) {
      return reply({ error: e instanceof Error ? e.message : 'falha ao enriquecer' }, 500)
    }
  }

  if (request.method === 'GET' && sub === '/status') {
    const today = isoDay()
    const [counts, meta, lasts, offs, used] = await Promise.all([
      env.DB.prepare('SELECT store, tier, COUNT(*) AS n FROM catalog_items GROUP BY store, tier').all<{ store: string; tier: string; n: number }>(),
      env.KV?.get('catalog:meta') ?? null,
      env.DB.prepare("SELECT k, v FROM catalog_meta WHERE k LIKE 'last:%'").all<{ k: string; v: string }>(),
      env.DB.prepare("SELECT k FROM catalog_meta WHERE k LIKE 'off:%'").all<{ k: string }>(),
      budgetUsed(env.DB, today),
    ])
    return reply({
      plan: limits.plan,
      budget: { day: today, used, cap: limits.writeBudget },
      items: counts.results,
      published: meta ? JSON.parse(meta) : null,
      last: Object.fromEntries(lasts.results.map((r) => [r.k.slice(5), JSON.parse(r.v)])),
      disabled: offs.results.map((r) => r.k.slice(4)),
    })
  }

  const m = /^\/(disable|enable)$/.exec(sub)
  if (request.method === 'POST' && m) {
    const store = (url.searchParams.get('store') ?? '').toLowerCase()
    if (!/^[a-z0-9-]{2,24}$/.test(store)) return reply({ error: 'loja inválida' }, 400)
    if (m[1] === 'disable') await env.DB.prepare('INSERT INTO catalog_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = ?').bind('off:' + store, '1', '1').run()
    else await env.DB.prepare('DELETE FROM catalog_meta WHERE k = ?').bind('off:' + store).run()
    return reply({ ok: true, store, action: m[1] })
  }
  return reply({ error: 'not found' }, 404)
}
