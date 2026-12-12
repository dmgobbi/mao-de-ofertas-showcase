import type { Env } from './env'

const KEY_RE = /^[\w.:-]{1,80}$/
const WINDOW_MS = 60_000
const MAX_WRITES = 30

/** Rate limit em memória do isolate — melhor esforço, suficiente no edge. */
const recent = new Map<string, number[]>()

export function validDealKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const k = raw.trim()
  return KEY_RE.test(k) ? k : null
}

export function rateLimitOk(sessionHash: string, now = Date.now()): boolean {
  const hits = (recent.get(sessionHash) ?? []).filter((t) => now - t < WINDOW_MS)
  if (hits.length >= MAX_WRITES) {
    recent.set(sessionHash, hits)
    return false
  }
  hits.push(now)
  recent.set(sessionHash, hits)
  return true
}

/** Exposto só para testes: zera a janela. */
export function resetRateLimit() {
  recent.clear()
}

export async function addHold(env: Env, dealKey: string, sessionHash: string, now = Date.now()): Promise<number> {
  if (!env.DB) return 0
  const inserted = await env.DB.prepare(
    'INSERT OR IGNORE INTO deal_holds (deal_key, session_hash, created_at) VALUES (?, ?, ?)',
  )
    .bind(dealKey, sessionHash, now)
    .run()
  if ((inserted.meta.changes ?? 0) === 1) {
    await env.DB.prepare(
      `INSERT INTO deal_hold_counts (deal_key, holds, updated_at) VALUES (?, 1, ?)
       ON CONFLICT(deal_key) DO UPDATE SET holds = holds + 1, updated_at = excluded.updated_at`,
    )
      .bind(dealKey, now)
      .run()
  }
  return readCount(env, dealKey)
}

export async function removeHold(env: Env, dealKey: string, sessionHash: string, now = Date.now()): Promise<number> {
  if (!env.DB) return 0
  const deleted = await env.DB.prepare('DELETE FROM deal_holds WHERE deal_key = ? AND session_hash = ?')
    .bind(dealKey, sessionHash)
    .run()
  if ((deleted.meta.changes ?? 0) === 1) {
    await env.DB.prepare('UPDATE deal_hold_counts SET holds = MAX(0, holds - 1), updated_at = ? WHERE deal_key = ?')
      .bind(now, dealKey)
      .run()
  }
  return readCount(env, dealKey)
}

export async function readCount(env: Env, dealKey: string): Promise<number> {
  if (!env.DB) return 0
  const row = await env.DB.prepare('SELECT holds FROM deal_hold_counts WHERE deal_key = ?').bind(dealKey).first<{ holds: number }>()
  return Math.max(0, Number(row?.holds ?? 0))
}

export async function readCounts(env: Env, keys: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  if (!env.DB || !keys.length) return out
  // D1 não tem um bind de lista variável portátil o bastante: consulta em lote pequeno.
  const uniq = [...new Set(keys)].slice(0, 50)
  const placeholders = uniq.map(() => '?').join(',')
  const res = await env.DB.prepare(`SELECT deal_key, holds FROM deal_hold_counts WHERE deal_key IN (${placeholders})`)
    .bind(...uniq)
    .all<{ deal_key: string; holds: number }>()
  for (const row of res.results ?? []) out[row.deal_key] = Math.max(0, Number(row.holds) || 0)
  return out
}

export async function topHolds(env: Env, limit = 20): Promise<{ dealKey: string; holds: number }[]> {
  if (!env.DB) return []
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 20))
  const res = await env.DB.prepare(
    'SELECT deal_key, holds FROM deal_hold_counts WHERE holds > 0 ORDER BY holds DESC, updated_at DESC LIMIT ?',
  )
    .bind(n)
    .all<{ deal_key: string; holds: number }>()
  return (res.results ?? []).map((r) => ({ dealKey: r.deal_key, holds: Math.max(0, Number(r.holds) || 0) }))
}
