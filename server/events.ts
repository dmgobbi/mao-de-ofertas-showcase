import { DEAL_ORIGINS, type DealOrigin } from '../shared/analytics'
import { CATEGORY_IDS } from '../shared/categories'
import type { AnalyticsEvent } from './analytics'
import type { D1Prepared, Env } from './env'

/**
 * Eventos de primeira mão do deck (#47, #102). Chegam em lote por sendBeacon (text/plain), validados e limitados.
 * Gestos: SEGUROU, PASSOU, abriu na loja, ficou olhando, buscou, pediu parecidos; e, para o funil (#102): a visita
 * (1x por sessão), a carta que apareceu no topo da Mesa, o painel de histórico aberto e o compartilhamento do Pack.
 * Destino: Analytics Engine (um ponto por evento, `server/analytics.ts`) + `deal_stats` no D1 (uma escrita por carta por lote).
 * Só ids anônimos (hash do cookie mdo_sid). O texto da busca nunca é aceito.
 */
export const EVENT_ACTIONS = ['hold', 'pass', 'click', 'dwell', 'search', 'similar', 'visit', 'view', 'history', 'share', 'heartbeat', 'tap'] as const
export type EventAction = (typeof EVENT_ACTIONS)[number]
export type DeckEvent = {
  action: EventAction
  dealId: string
  category: string | null
  store: string | null
  brand: string | null
  price: number | null
  value: number | null
  ts: number
  origin?: DealOrigin | null
  tier?: 'A' | 'B' | null
  discount?: number | null
  position?: number | null
  /** Só em `visit`. */
  referrer?: string | null
  utmSource?: string | null
  utmMedium?: string | null
  utmCampaign?: string | null
  landing?: string | null
  viewport?: number | null
  route?: string | null
  x?: number | null
  y?: number | null
}

export const EVENTS_MAX_BYTES = 8 * 1024
export const EVENTS_MAX_PER_BATCH = 50
const EVENTS_PER_HOUR = 400
const REQUESTS_PER_MINUTE = 20
const DEAL_ID = /^[\w.:-]{1,80}$/
const HOST = /^[a-z0-9.-]{1,120}$/
const DAY_MS = 86_400_000
/** Gestos sem carta obrigatória. */
const NO_DEAL: ReadonlySet<string> = new Set(['search', 'similar', 'visit', 'share', 'heartbeat', 'tap'])

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
  return t || null
}

const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null

/** Só o host do referrer: sem caminho, sem query (nada de PII de outro site). */
function hostOnly(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const raw = v.trim().toLowerCase()
  let h = raw
  try {
    if (/^https?:\/\//.test(raw)) h = new URL(raw).hostname
  } catch {
    return null
  }
  h = h.replace(/^www\./, '')
  return HOST.test(h) ? h : null
}

/** UTM: texto curto, só caracteres de identificador (nada de e-mail ou frase colada no link). */
const utm = (v: unknown): string | null => {
  const t = clean(v, 60)?.toLowerCase().replace(/[^a-z0-9._+-]/g, '_') ?? null
  return t && /[a-z0-9]/.test(t) ? t : null
}

/** Landing: só o pathname, sem query nem hash (`?q=` e o payload do pack moram lá). */
function pathOnly(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const p = v.split(/[?#]/)[0].trim().slice(0, 80)
  return /^\/[\w./-]*$/.test(p) ? p : null
}

/** Valida o corpo `{ events: [...] }`. Eventos ruins são descartados um a um; lote sem nenhum evento válido → null. */
export function parseEvents(raw: unknown, now = Date.now()): DeckEvent[] | null {
  const list = raw && typeof raw === 'object' ? (raw as { events?: unknown }).events : undefined
  if (!Array.isArray(list) || !list.length) return null
  const out: DeckEvent[] = []
  let visits = 0
  for (const item of list.slice(0, EVENTS_MAX_PER_BATCH)) {
    if (!item || typeof item !== 'object') continue
    const e = item as Record<string, unknown>
    const action = e.action
    if (typeof action !== 'string' || !(EVENT_ACTIONS as readonly string[]).includes(action)) continue
    // Uma visita por lote (o cliente manda uma por sessão; mais que isso é ruído ou abuso).
    if (action === 'visit' && visits++ > 0) continue
    const needsDeal = !NO_DEAL.has(action)
    const dealId = action === 'visit' ? '' : typeof e.dealId === 'string' ? e.dealId.trim() : ''
    if (needsDeal ? !DEAL_ID.test(dealId) : dealId !== '' && !DEAL_ID.test(dealId)) continue
    const category = typeof e.category === 'string' && CATEGORY_IDS.includes(e.category) ? e.category : null
    const price = typeof e.price === 'number' && Number.isFinite(e.price) && e.price >= 0 && e.price < 1_000_000 ? Math.round(e.price * 100) / 100 : null
    const value = typeof e.value === 'number' && Number.isFinite(e.value) && e.value >= 0 ? Math.min(600_000, Math.round(e.value)) : null
    const ts = typeof e.ts === 'number' && Number.isFinite(e.ts) && e.ts > now - DAY_MS && e.ts < now + 5 * 60_000 ? Math.round(e.ts) : now
    const ev: DeckEvent = { action: action as EventAction, dealId, category, store: clean(e.store, 40), brand: clean(e.brand, 40), price, value, ts }
    if (typeof e.origin === 'string' && (DEAL_ORIGINS as readonly string[]).includes(e.origin)) ev.origin = e.origin as DealOrigin
    if (e.tier === 'A' || e.tier === 'B') ev.tier = e.tier
    const discount = intIn(e.discount, 1, 99)
    if (discount !== null) ev.discount = discount
    const position = intIn(e.position, 0, 10_000)
    if (position !== null && action === 'view') ev.position = position
    if (action === 'visit') {
      ev.referrer = hostOnly(e.referrer)
      ev.utmSource = utm(e.utmSource)
      ev.utmMedium = utm(e.utmMedium)
      ev.utmCampaign = utm(e.utmCampaign)
      ev.landing = pathOnly(e.landing)
      ev.viewport = intIn(e.viewport, 1, 10_000)
    }
    if (action === 'heartbeat' || action === 'tap' || action === 'dwell') ev.route = pathOnly(e.route)
    if (action === 'heartbeat') ev.viewport = intIn(e.viewport, 1, 10_000)
    if (action === 'tap') {
      ev.x = typeof e.x === 'number' && Number.isInteger(e.x) && e.x >= 0 && e.x <= 1000 ? e.x : undefined
      ev.y = typeof e.y === 'number' && Number.isInteger(e.y) && e.y >= 0 && e.y <= 1000 ? e.y : undefined
      if (ev.x === undefined || ev.y === undefined) continue
      ev.viewport = intIn(e.viewport, 1, 10_000)
    }
    out.push(ev)
  }
  return out.length ? out : null
}

const reqHits = new Map<string, number[]>()
const eventHits = new Map<string, number[]>()

/** Quanto o lote pesa no teto por hora: `view` não conta (dobraria o volume e um 429 derrubaria os holds junto). */
export const rateWeight = (events: DeckEvent[]) => events.filter((e) => e.action !== 'view' && e.action !== 'heartbeat' && e.action !== 'tap').length

/** Rate limit por sessão (em memória do isolate, melhor esforço): 20 lotes/min e 400 eventos/hora. */
export function eventsRateOk(sessionHash: string, count: number, now = Date.now()): boolean {
  const reqs = (reqHits.get(sessionHash) ?? []).filter((t) => now - t < 60_000)
  const evs = (eventHits.get(sessionHash) ?? []).filter((t) => now - t < 3_600_000)
  if (reqs.length >= REQUESTS_PER_MINUTE || evs.length + count > EVENTS_PER_HOUR) {
    reqHits.set(sessionHash, reqs)
    eventHits.set(sessionHash, evs)
    return false
  }
  reqs.push(now)
  for (let i = 0; i < count; i++) evs.push(now)
  reqHits.set(sessionHash, reqs)
  eventHits.set(sessionHash, evs)
  return true
}
export function resetEventsRate() {
  reqHits.clear()
  eventHits.clear()
}

/** Contexto da requisição que vira blob em todo ponto do lote. */
export type EventsContext = { session: string; country: string | null; device: 'm' | 'd' }

/** Lote validado → pontos do Analytics Engine (layout em server/analytics.ts). */
export function analyticsEvents(events: DeckEvent[], ctx: EventsContext): AnalyticsEvent[] {
  return events.map((e) => ({
    event: e.action,
    session: ctx.session,
    store: e.store,
    category: e.category,
    dealId: e.dealId || null,
    origin: e.origin ?? null,
    tier: e.tier ?? null,
    country: ctx.country,
    device: e.viewport ? (e.viewport < 768 ? 'm' : 'd') : ctx.device,
    price: e.price,
    discount: e.discount ?? null,
    dwell: e.action === 'dwell' ? e.value : null,
    position: e.position ?? null,
    ...(e.action === 'visit'
      ? { referrer: e.referrer ?? null, utmSource: e.utmSource ?? null, utmMedium: e.utmMedium ?? null, utmCampaign: e.utmCampaign ?? null, route: e.landing ?? null }
      : e.route ? { route: e.route } : {}),
    ...(e.action === 'tap' ? { x: e.x ?? null, y: e.y ?? null } : {}),
  }))
}

/**
 * Agregado por carta no D1 (`deal_stats`), que alimenta as taxas suavizadas de /api/deals.
 * UMA escrita por carta por lote. Decidir (segurar/passar) implica ter visto a carta; o clique sozinho não conta como
 * impressão extra, e `view` também não (mantém a mesma base do sinal `c`). Devolve quantas cartas foram escritas.
 */
export async function recordDealStats(env: Env, events: DeckEvent[], now = Date.now()): Promise<number> {
  const db = env.DB
  if (!db) return 0
  const agg = new Map<string, { impressions: number; holds: number; passes: number; clicks: number }>()
  for (const e of events) {
    if (!e.dealId || (e.action !== 'hold' && e.action !== 'pass' && e.action !== 'click')) continue
    const a = agg.get(e.dealId) ?? { impressions: 0, holds: 0, passes: 0, clicks: 0 }
    if (e.action === 'hold') a.holds++
    else if (e.action === 'pass') a.passes++
    else a.clicks++
    if (e.action !== 'click') a.impressions++
    agg.set(e.dealId, a)
  }
  if (!agg.size) return 0
  const st: D1Prepared[] = [...agg].map(([id, a]) =>
    db
      .prepare(
        `INSERT INTO deal_stats (deal_id, impressions, holds, passes, clicks, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(deal_id) DO UPDATE SET impressions = impressions + excluded.impressions, holds = holds + excluded.holds,
           passes = passes + excluded.passes, clicks = clicks + excluded.clicks, updated_at = excluded.updated_at`,
      )
      .bind(id, a.impressions, a.holds, a.passes, a.clicks, now),
  )
  if (db.batch) await db.batch(st)
  else for (const s of st) await s.run()
  return agg.size
}
