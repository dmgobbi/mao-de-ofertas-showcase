import type { HistorySource, SeriesSource, StoredSeries } from '../../shared/priceHistory'
import type { D1Like, D1Prepared } from '../env'

/** Acesso ao D1 do histórico. Tudo em lotes (`batch`) para caber no limite de consultas por invocação. */

export type Obs = { key: string; source: SeriesSource; day: string; price: number }
export type MatchRow = {
  product_key: string
  source: HistorySource
  ext_id: string | null
  ext_path: string | null
  ext_name: string | null
  score: number | null
  status: 'ok' | 'none' | 'ambiguous' | 'blocked'
  checked_at: number
  fetched_day: string | null
}

const CHUNK = 50

async function runAll(db: D1Like, stmts: D1Prepared[]): Promise<void> {
  for (let i = 0; i < stmts.length; i += CHUNK) {
    const part = stmts.slice(i, i + CHUNK)
    if (db.batch) await db.batch(part)
    else for (const s of part) await s.run()
  }
}

/** D1 aceita até 100 parâmetros por consulta: 5 por linha → 20 linhas por INSERT. */
const ROWS_PER_INSERT = 20

/**
 * Upsert de observações em INSERTs de várias linhas (poucas consultas por tique — o plano grátis conta consultas).
 *  - `own`/`kabum`: guarda o MENOR preço do dia (só escreve quando cai);
 *  - `zoom`: o valor do Zoom para o dia é a verdade (só escreve quando muda).
 */
export async function putObs(db: D1Like, obs: Obs[], now = Date.now()): Promise<number> {
  const valid = obs.filter((o) => o.key && o.price > 0 && /^\d{4}-\d{2}-\d{2}$/.test(o.day))
  // Uma linha por (produto, fonte, dia) dentro do mesmo INSERT: o SQLite recusa conflito duplo no mesmo comando.
  const dedup = new Map<string, Obs>()
  for (const o of valid) {
    const k = `${o.key}\u0000${o.source}\u0000${o.day}`
    const prev = dedup.get(k)
    if (!prev || o.price < prev.price) dedup.set(k, o)
  }
  const stmts: D1Prepared[] = []
  for (const replace of [false, true]) {
    const rows = [...dedup.values()].filter((o) => (o.source === 'zoom') === replace)
    for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
      const part = rows.slice(i, i + ROWS_PER_INSERT)
      const sql =
        `INSERT INTO price_obs (product_key, source, day, price_cents, seen_at) VALUES ${part.map(() => '(?, ?, ?, ?, ?)').join(', ')}
         ON CONFLICT (product_key, source, day) DO UPDATE SET price_cents = excluded.price_cents, seen_at = excluded.seen_at
         WHERE excluded.price_cents ${replace ? '<>' : '<'} price_obs.price_cents`
      stmts.push(db.prepare(sql).bind(...part.flatMap((o) => [o.key, o.source, o.day, Math.round(o.price * 100), now])))
    }
  }
  await runAll(db, stmts)
  return stmts.length
}

export async function putMatches(db: D1Like, rows: MatchRow[]): Promise<void> {
  const sql = `INSERT INTO price_match (product_key, source, ext_id, ext_path, ext_name, score, status, checked_at, fetched_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (product_key, source) DO UPDATE SET ext_id = excluded.ext_id, ext_path = excluded.ext_path, ext_name = excluded.ext_name,
       score = excluded.score, status = excluded.status, checked_at = excluded.checked_at, fetched_day = excluded.fetched_day`
  await runAll(
    db,
    rows.map((r) => db.prepare(sql).bind(r.product_key, r.source, r.ext_id, r.ext_path, r.ext_name, r.score, r.status, r.checked_at, r.fetched_day)),
  )
}

/** Chaves viajam como UM parâmetro JSON (`json_each`): poucas consultas por tique, longe do limite de 100 parâmetros. */
const KEYS_PER_QUERY = 400

export async function getMatches(db: D1Like, keys: string[]): Promise<MatchRow[]> {
  const out: MatchRow[] = []
  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
    const part = keys.slice(i, i + KEYS_PER_QUERY)
    const res = await db.prepare('SELECT * FROM price_match WHERE product_key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(part)).all<MatchRow>()
    out.push(...res.results)
  }
  return out
}

/** Séries dos últimos `days` dias para as chaves dadas, agrupadas por produto e fonte. */
export async function getSeries(db: D1Like, keys: string[], sinceDay: string): Promise<Map<string, StoredSeries[]>> {
  const map = new Map<string, Map<SeriesSource, StoredSeries>>()
  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
    const part = keys.slice(i, i + KEYS_PER_QUERY)
    const res = await db
      .prepare('SELECT product_key, source, day, price_cents FROM price_obs WHERE day >= ? AND product_key IN (SELECT value FROM json_each(?)) ORDER BY day')
      .bind(sinceDay, JSON.stringify(part))
      .all<{ product_key: string; source: SeriesSource; day: string; price_cents: number }>()
    for (const r of res.results) {
      const byKey = map.get(r.product_key) ?? new Map<SeriesSource, StoredSeries>()
      const s = byKey.get(r.source) ?? { s: r.source, d: [], p: [] }
      s.d.push(r.day)
      s.p.push(r.price_cents / 100)
      byKey.set(r.source, s)
      map.set(r.product_key, byKey)
    }
  }
  return new Map([...map].map(([k, v]) => [k, [...v.values()]]))
}

/** Retirada: apaga tudo de uma fonte (observações e casamentos). */
export async function purgeSource(db: D1Like, source: HistorySource): Promise<void> {
  await db.prepare('DELETE FROM price_obs WHERE source = ?').bind(source).run()
  await db.prepare('DELETE FROM price_match WHERE source = ?').bind(source).run()
}
