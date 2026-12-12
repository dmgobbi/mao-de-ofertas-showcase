import { isoDay, type SeriesSource } from '../../shared/priceHistory'
import type { Env } from '../env'
import { SUMMARY_KEY, type Summary } from './collect'
import { isHistorySource, priceHistoryOn, readFlags, setSourceFlag } from './flags'
import { purgeSource, putMatches, putObs, type MatchRow, type Obs } from './store'

/**
 * Rotas admin do histórico (Bearer PRICE_ADMIN_TOKEN). Sem token configurado: 404, como se não existissem.
 *  - GET  /api/admin/pricehist/status                      → chaves por fonte + tamanho do resumo
 *  - POST /api/admin/pricehist/source/{fonte}/disable      → desliga a fonte NA HORA (API e cron) e apaga os dados dela
 *  - POST /api/admin/pricehist/source/{fonte}/enable       → religa
 *  - POST /api/admin/pricehist/ingest                      → coleta externa (plano B se o IP do Worker for bloqueado)
 */
const ADMIN_PREFIX = '/api/admin/pricehist'
const INGEST_MAX_OBS = 2000

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })

/** Comparação em tempo constante (o tamanho não é segredo). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function authorized(request: Request, env: Env): boolean {
  const token = env.PRICE_ADMIN_TOKEN
  if (!token || token.length < 24) return false
  const got = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim() ?? ''
  return safeEqual(got, token)
}

export const isPriceAdminPath = (path: string) => path === ADMIN_PREFIX || path.startsWith(ADMIN_PREFIX + '/')

export async function handlePriceAdmin(request: Request, env: Env, path: string): Promise<Response> {
  if (!env.PRICE_ADMIN_TOKEN) return reply({ error: 'not found' }, 404)
  if (!authorized(request, env)) return reply({ error: 'unauthorized' }, 401)
  const sub = path.slice(ADMIN_PREFIX.length)

  if (request.method === 'GET' && sub === '/status') {
    const flags = await readFlags(env, { fresh: true })
    let summary: Summary | null = null
    try {
      const raw = await env.KV?.get(SUMMARY_KEY)
      summary = raw ? (JSON.parse(raw) as Summary) : null
    } catch {
      summary = null
    }
    const bySource: Record<string, number> = {}
    for (const it of Object.values(summary?.items ?? {})) {
      if (it.series) bySource[it.series.s] = (bySource[it.series.s] ?? 0) + 1
      if (it.keepa) bySource.keepa = (bySource.keepa ?? 0) + 1
    }
    return reply({ feature: priceHistoryOn(env), flags, summary: summary ? { at: summary.at, day: summary.day, items: Object.keys(summary.items).length, bySource } : null })
  }

  const m = /^\/source\/([a-z]+)\/(disable|enable)$/.exec(sub)
  if (request.method === 'POST' && m) {
    const [, source, action] = m
    if (!isHistorySource(source)) return reply({ error: 'fonte desconhecida' }, 400)
    const flags = await setSourceFlag(env, source, action === 'enable')
    if (action === 'disable' && env.DB) await purgeSource(env.DB, source)
    return reply({ ok: true, flags, purged: action === 'disable' && !!env.DB })
  }

  if (request.method === 'POST' && sub === '/ingest') {
    if (!env.DB) return reply({ error: 'sem D1' }, 503)
    const body = (await request.json().catch(() => null)) as { obs?: unknown; matches?: unknown } | null
    const flags = await readFlags(env, { fresh: true })
    const today = isoDay()
    const obs: Obs[] = (Array.isArray(body?.obs) ? body!.obs : [])
      .slice(0, INGEST_MAX_OBS)
      .filter((o): o is Obs => {
        const x = o as Obs
        return typeof x?.key === 'string' && x.key.length < 400 && ['zoom', 'own', 'kabum'].includes(x.source) && typeof x.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.day) && x.day <= today && typeof x.price === 'number' && x.price > 0 && x.price < 1e6
      })
      .filter((o) => flags[o.source as SeriesSource])
    const matches: MatchRow[] = (Array.isArray(body?.matches) ? body!.matches : [])
      .slice(0, 500)
      .filter((r): r is MatchRow => {
        const x = r as MatchRow
        return typeof x?.product_key === 'string' && isHistorySource(String(x.source)) && flags[x.source] && ['ok', 'none', 'ambiguous', 'blocked'].includes(x.status)
      })
      .map((x) => ({ ...x, checked_at: Number(x.checked_at) || Date.now(), ext_id: x.ext_id ?? null, ext_path: x.ext_path ?? null, ext_name: x.ext_name ?? null, score: x.score ?? null, fetched_day: x.fetched_day ?? null }))
    if (obs.length) await putObs(env.DB, obs)
    if (matches.length) await putMatches(env.DB, matches)
    return reply({ ok: true, obs: obs.length, matches: matches.length })
  }

  return reply({ error: 'not found' }, 404)
}
