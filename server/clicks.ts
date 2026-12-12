import type { Env } from './env'

/** `store-search`: link “Também procurar em” (busca da loja, não oferta); o id é fixo por loja (`busca:shopee`), nunca a consulta. */
export const CLICK_SOURCES = ['card', 'card-body', 'cart', 'grid', 'shared', 'store-search'] as const
export type ClickSource = (typeof CLICK_SOURCES)[number]
export type OutboundClick = { dealId: string; store: string; host: string | null; source: ClickSource }

/** Corpo do beacon é minúsculo; qualquer coisa maior é abuso. */
export const CLICK_MAX_BYTES = 1024
export const DEAL_ID = /^[\w.:-]{1,80}$/
const HOST = /^[a-z0-9.-]{1,120}$/
const WINDOW_MS = 60_000
const MAX_CLICKS = 60

/** Valida o corpo do beacon. Nada de URL completa: só host (sem caminho/query, logo sem PII). */
export function parseClick(raw: unknown): OutboundClick | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as Record<string, unknown>
  const dealId = typeof b.dealId === 'string' ? b.dealId.trim() : typeof b.deal_id === 'string' ? b.deal_id.trim() : ''
  if (!DEAL_ID.test(dealId)) return null
  const source = b.source
  if (typeof source !== 'string' || !(CLICK_SOURCES as readonly string[]).includes(source)) return null
  const store = typeof b.store === 'string' ? b.store.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) : ''
  if (!store) return null
  let host: string | null = null
  if (typeof b.host === 'string') {
    const h = b.host.trim().toLowerCase().replace(/^www\./, '')
    host = HOST.test(h) ? h : null
  }
  return { dealId, store, host, source: source as ClickSource }
}

/** Rate limit em memória do isolate (melhor esforço), separado do de holds. */
const recent = new Map<string, number[]>()
export function clickRateOk(sessionHash: string, now = Date.now()): boolean {
  const hits = (recent.get(sessionHash) ?? []).filter((t) => now - t < WINDOW_MS)
  const ok = hits.length < MAX_CLICKS
  if (ok) hits.push(now)
  recent.set(sessionHash, hits)
  return ok
}
export function resetClickRate() {
  recent.clear()
}

export async function recordClick(env: Env, click: OutboundClick, sessionHash: string | null, now = Date.now()): Promise<boolean> {
  if (!env.DB) return false
  const res = await env.DB.prepare(
    'INSERT INTO outbound_clicks (deal_id, store, host, source, session_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(click.dealId, click.store, click.host, click.source, sessionHash, now)
    .run()
  return !!res.success
}
