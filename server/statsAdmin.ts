import { clampDays, saoPauloStartMs, saoPauloStartUtc, sqlApiUrl, statsQueries, type StatsQueryName, type StatsRange } from './analyticsQueries'
import type { Env } from './env'
import { safeEqual } from './priceHistory/admin'

/**
 * `GET /api/admin/stats?days=7` (Bearer MDO_STATS_TOKEN, comparação em tempo constante). Sem token configurado: 404.
 * Junta o Analytics Engine (SQL API, secrets CF_ACCOUNT_ID + CF_ANALYTICS_TOKEN) com o que já existe no D1
 * (`outbound_clicks`, `deal_stats`). Faltou algo, uma consulta falhou: a seção vem vazia com o motivo — nunca 500.
 */
export const STATS_PATH = '/api/admin/stats'
const UA = 'MaoDeOfertas-Stats/1.0 (+https://maodeofertas.com.br)'
const SQL_TIMEOUT_MS = 8_000

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })

function authorized(request: Request, env: Env): boolean {
  const token = env.MDO_STATS_TOKEN
  if (!token || token.length < 24) return false
  const got = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim() ?? ''
  return safeEqual(got, token)
}

type Row = Record<string, unknown>
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const rate = (a: number, b: number) => (a + b > 0 ? Math.round((a / (a + b)) * 1000) / 1000 : null)
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200)

async function sql(env: Env, query: string, fetcher: typeof fetch): Promise<Row[]> {
  const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(SQL_TIMEOUT_MS) : undefined
  const res = await fetcher(sqlApiUrl(env.CF_ACCOUNT_ID!), {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'Content-Type': 'text/plain', 'User-Agent': UA },
    body: query,
    signal,
  })
  if (!res.ok) throw new Error(`SQL API ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`)
  const body = (await res.json()) as { data?: unknown }
  if (!Array.isArray(body.data)) throw new Error('SQL API: resposta sem data')
  return body.data as Row[]
}

/** Dia do Analytics Engine ("2026-11-28 00:00:00") → "2026-11-28". */
const dayOf = (v: unknown) => str(v).slice(0, 10)

export async function analyticsSection(env: Env, days: number, fetcher: typeof fetch = fetch, range: StatsRange = 'days') {
  const empty = { live: { visitors: 0, windowMinutes: 5 }, devices: [], pages: [], heatmap: [], shares: { total: 0, sessions: 0 } }
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) return { configured: false as const, ...empty }
  const queries = statsQueries(days, undefined, range, range === 'today' ? saoPauloStartUtc() : undefined)
  const names = Object.keys(queries) as StatsQueryName[]
  const settled = await Promise.allSettled(names.map((n) => sql(env, queries[n], fetcher)))
  const got = {} as Record<StatsQueryName, Row[] | null>
  const errors: Partial<Record<StatsQueryName, string>> = {}
  names.forEach((n, i) => {
    const r = settled[i]
    got[n] = r.status === 'fulfilled' ? r.value : null
    if (r.status === 'rejected') errors[n] = errMsg(r.reason)
  })

  const byDay = new Map<string, { day: string; visits: number; sessions: number }>()
  const dayRow = (d: string) => byDay.get(d) ?? byDay.set(d, { day: d, visits: 0, sessions: 0 }).get(d)!
  for (const r of got.visitsByDay ?? []) dayRow(dayOf(r.day)).visits = num(r.visits)
  for (const r of got.sessionsByDay ?? []) dayRow(dayOf(r.day)).sessions = num(r.sessions)

  const ev = new Map((got.events ?? []).map((r) => [str(r.event), num(r.n)]))
  const sessions = new Map((got.sessionsByEvent ?? []).map((r) => [str(r.event), num(r.sessions)]))
  const n = (e: string) => ev.get(e) ?? 0
  const sess = (e: string) => sessions.get(e) ?? 0
  const dwell = got.dwell?.[0]
  const heatmap = (got.heatmap ?? []).map((r) => ({ cell: `${num(r.cell_x)}x${num(r.cell_y)}`, n: num(r.n) }))

  return {
    configured: true as const,
    visitsByDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    referrers: (got.referrers ?? []).map((r) => ({ referrer: str(r.referrer) || '(direto)', visits: num(r.visits) })),
    utms: (got.utms ?? []).map((r) => ({ source: str(r.source), medium: str(r.medium), campaign: str(r.campaign), visits: num(r.visits) })),
    /** Sessões que chegaram a cada etapa. `buy` é só o clique capturado no /api/go (o `click` do cliente é o mesmo gesto). */
    funnel: { visit: sess('visit'), view: sess('view'), hold: sess('hold'), buy: sess('buy') },
    events: Object.fromEntries(ev),
    swipes: { hold: n('hold'), pass: n('pass'), holdRate: rate(n('hold'), n('pass')) },
    buysByStore: (got.buysByStore ?? []).map((r) => ({ store: str(r.store) || '(sem loja)', buys: num(r.buys) })),
    buysByOrigin: (got.buysByOrigin ?? []).map((r) => ({ origin: str(r.origin) || '(desconhecida)', buys: num(r.buys) })),
    topCards: (got.topCards ?? []).map((r) => ({ id: str(r.id), store: str(r.store), origin: str(r.origin), buys: num(r.buys) })),
    avgDwellMs: dwell && num(dwell.n) > 0 ? Math.round(num(dwell.avg_ms)) : null,
    live: { visitors: num(got.live?.[0]?.visitors), windowMinutes: 5 },
    devices: (got.devices ?? []).map((r) => ({ device: str(r.device) || 'd', visits: num(r.visits), sessions: num(r.sessions) })),
    pages: (got.pages ?? []).map((r) => {
      const dwell = (got.pageDwell ?? []).find((row) => str(row.route) === str(r.route))
      const avgSeconds = dwell && num(dwell.n) > 0 ? Math.round(num(dwell.dwell_ms) / num(dwell.n) / 1000) : null
      return { route: str(r.route), visits: num(r.visits), events: num(r.sessions), avgSeconds }
    }),
    shares: { total: n('share'), sessions: sess('share') },
    heatmap,
    ...(Object.keys(errors).length ? { errors } : {}),
  }
}

export async function d1Section(env: Env, days: number, now = Date.now(), range: StatsRange = 'days') {
  const db = env.DB
  if (!db) return { configured: false as const }
  const since = range === 'today' ? saoPauloStartMs(now) : now - days * 86_400_000
  const parts = await Promise.allSettled([
    db.prepare('SELECT store, COUNT(*) AS clicks FROM outbound_clicks WHERE created_at > ? GROUP BY store ORDER BY clicks DESC LIMIT 30').bind(since).all<Row>(),
    db.prepare("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, COUNT(*) AS clicks FROM outbound_clicks WHERE created_at > ? GROUP BY day ORDER BY day").bind(since).all<Row>(),
    db.prepare('SELECT deal_id, store, COUNT(*) AS clicks FROM outbound_clicks WHERE created_at > ? GROUP BY deal_id, store ORDER BY clicks DESC LIMIT 20').bind(since).all<Row>(),
    db.prepare('SELECT SUM(impressions) AS impressions, SUM(holds) AS holds, SUM(passes) AS passes, SUM(clicks) AS clicks FROM deal_stats WHERE updated_at > ?').bind(since).first<Row>(),
  ])
  const ok = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : null)
  const errors = parts.flatMap((r, i) => (r.status === 'rejected' ? [`${['clicksByStore', 'clicksByDay', 'topClicked', 'deck'][i]}: ${errMsg(r.reason)}`] : []))
  const byStore = ok(parts[0]) as { results: Row[] } | null
  const byDay = ok(parts[1]) as { results: Row[] } | null
  const top = ok(parts[2]) as { results: Row[] } | null
  const deck = ok(parts[3]) as Row | null
  const holds = num(deck?.holds)
  const passes = num(deck?.passes)
  return {
    configured: true as const,
    clicksByStore: (byStore?.results ?? []).map((r) => ({ store: str(r.store), clicks: num(r.clicks) })),
    clicksByDay: (byDay?.results ?? []).map((r) => ({ day: str(r.day), clicks: num(r.clicks) })),
    topClicked: (top?.results ?? []).map((r) => ({ id: str(r.deal_id), store: str(r.store), clicks: num(r.clicks) })),
    /** Agregado por carta tocada na janela (deal_stats guarda o total desde sempre de cada carta). */
    deck: { impressions: num(deck?.impressions), holds, passes, clicks: num(deck?.clicks), holdRate: rate(holds, passes) },
    ...(errors.length ? { errors } : {}),
  }
}

export async function handleStatsAdmin(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  if (!env.MDO_STATS_TOKEN) return reply({ error: 'not found' }, 404)
  if (request.method !== 'GET') return reply({ error: 'not found' }, 404)
  if (!authorized(request, env)) return reply({ error: 'unauthorized' }, 401)
  const params = new URL(request.url).searchParams
  const range: StatsRange = params.get('range') === 'today' ? 'today' : 'days'
  const days = range === 'today' ? 1 : clampDays(params.get('days'))
  const [analytics, d1] = await Promise.all([
    analyticsSection(env, days, fetcher, range).catch((e) => ({ configured: true as const, error: errMsg(e), live: { visitors: 0, windowMinutes: 5 }, devices: [], pages: [], heatmap: [], shares: { total: 0, sessions: 0 } })),
    d1Section(env, days, Date.now(), range).catch((e) => ({ configured: true as const, error: errMsg(e) })),
  ])
  return reply({ days, range, generatedAt: new Date().toISOString(), analytics, d1 })
}
