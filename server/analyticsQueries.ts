import { ANALYTICS_DATASET } from './analytics'

/**
 * Consultas da SQL API do Analytics Engine para GET /api/admin/stats.
 * Colunas seguem o layout fixo de server/analytics.ts (blob1 = evento, blob2 = loja…).
 *
 * Amostragem: toda contagem é SUM(_sample_interval). Sessões distintas (COUNT(DISTINCT index1))
 * não têm peso de amostra. Nada de entrada crua no SQL: só days já limitado, ou um instante UTC
 * gerado aqui no formato "YYYY-MM-DD HH:MM:SS".
 *
 * O Analytics Engine não aceita fuso em toStartOfDay(); o "hoje" de São Paulo entra como toDateTime
 * do instante UTC correspondente à 00:00 BRT (Brasil sem horário de verão desde 2019).
 */
export const STATS_MAX_DAYS = 90
export type StatsRange = 'days' | 'today'

export function clampDays(raw: string | null | undefined): number {
  const n = Math.floor(Number(raw ?? 7))
  return Number.isFinite(n) ? Math.max(1, Math.min(STATS_MAX_DAYS, n)) : 7
}

/** 00:00 America/Sao_Paulo do dia corrente, em ms UTC. */
export function saoPauloStartMs(now = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now))
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '1970')
  return Date.UTC(part('year'), part('month') - 1, part('day'), 3, 0, 0)
}

/** Instante UTC "YYYY-MM-DD HH:MM:SS" para toDateTime(), ou null se algo escapar do formato. */
export function saoPauloStartUtc(now = Date.now()): string {
  const s = new Date(saoPauloStartMs(now)).toISOString().replace('T', ' ').slice(0, 19)
  return /^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s : '1970-01-01 00:00:00'
}

export type StatsQueryName = 'visitsByDay' | 'sessionsByDay' | 'referrers' | 'utms' | 'events' | 'sessionsByEvent' | 'buysByStore' | 'buysByOrigin' | 'topCards' | 'dwell' | 'live' | 'devices' | 'pages' | 'pageDwell' | 'heatmap'

const UTC_INSTANT = /^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

export function statsQueries(days: number, dataset = ANALYTICS_DATASET, range: StatsRange = 'days', sinceUtc?: string): Record<StatsQueryName, string> {
  const d = clampDays(String(days))
  const since = sinceUtc && UTC_INSTANT.test(sinceUtc) ? sinceUtc : null
  const interval = range === 'today' && since ? `timestamp >= toDateTime('${since}')` : `timestamp > NOW() - INTERVAL '${d}' DAY`
  const T = `FROM ${dataset} WHERE ${interval}`
  const day = `toStartOfInterval(timestamp, INTERVAL '1' DAY)`
  return {
    visitsByDay: `SELECT ${day} AS day, SUM(_sample_interval) AS visits ${T} AND blob1 = 'visit' GROUP BY day ORDER BY day`,
    sessionsByDay: `SELECT ${day} AS day, COUNT(DISTINCT index1) AS sessions ${T} GROUP BY day ORDER BY day`,
    referrers: `SELECT blob7 AS referrer, SUM(_sample_interval) AS visits ${T} AND blob1 = 'visit' GROUP BY referrer ORDER BY visits DESC LIMIT 20`,
    utms: `SELECT blob8 AS source, blob9 AS medium, blob10 AS campaign, SUM(_sample_interval) AS visits ${T} AND blob1 = 'visit' AND blob8 != '' GROUP BY source, medium, campaign ORDER BY visits DESC LIMIT 20`,
    events: `SELECT blob1 AS event, SUM(_sample_interval) AS n ${T} GROUP BY event ORDER BY n DESC`,
    sessionsByEvent: `SELECT blob1 AS event, COUNT(DISTINCT index1) AS sessions ${T} GROUP BY event`,
    buysByStore: `SELECT blob2 AS store, SUM(_sample_interval) AS buys ${T} AND blob1 = 'buy' GROUP BY store ORDER BY buys DESC LIMIT 30`,
    buysByOrigin: `SELECT blob5 AS origin, SUM(_sample_interval) AS buys ${T} AND blob1 = 'buy' GROUP BY origin ORDER BY buys DESC`,
    topCards: `SELECT blob4 AS id, blob2 AS store, blob5 AS origin, SUM(_sample_interval) AS buys ${T} AND blob1 = 'buy' GROUP BY id, store, origin ORDER BY buys DESC LIMIT 20`,
    dwell: `SELECT SUM(_sample_interval * double3) / SUM(_sample_interval) AS avg_ms, SUM(_sample_interval) AS n ${T} AND blob1 = 'dwell'`,
    live: `SELECT COUNT(DISTINCT index1) AS visitors FROM ${dataset} WHERE timestamp > NOW() - INTERVAL '5' MINUTE AND blob1 IN ('heartbeat','visit','view','hold','pass','click','buy','search','share','tap')`,
    devices: `SELECT blob12 AS device, SUM(_sample_interval) AS visits, COUNT(DISTINCT index1) AS sessions ${T} AND blob1 = 'visit' GROUP BY device`,
    pages: `SELECT blob13 AS route, SUM(_sample_interval) AS visits, COUNT(DISTINCT index1) AS sessions ${T} AND blob1 = 'visit' AND blob13 != '' GROUP BY route ORDER BY visits DESC LIMIT 30`,
    pageDwell: `SELECT blob13 AS route, SUM(_sample_interval * double3) AS dwell_ms, SUM(_sample_interval) AS n ${T} AND blob1 = 'dwell' AND blob13 != '' GROUP BY route`,
    heatmap: `SELECT intDiv(double5, 50) AS cell_x, intDiv(double6, 50) AS cell_y, SUM(_sample_interval) AS n ${T} AND blob1 = 'tap' GROUP BY cell_x, cell_y ORDER BY n DESC LIMIT 80`,
  }
}

export const sqlApiUrl = (accountId: string) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`
