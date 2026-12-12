import { isoDay } from '../../shared/priceHistory'
import type { Deal } from '../../shared/types'
import type { D1Like, Env } from '../env'
import { catalogLimits, SHARD_SIZE, type CatalogLimits } from './limits'
import { toCard } from './store'
import { evaluate, type CatalogRow } from './tier'

/**
 * Publicação do catálogo no KV: fatias de 200 cartas (`catalog:s{N}`) em ordem de `score`, mais `catalog:meta`.
 * Cada chamada publica `limits.publishShardsPerCall` fatias e devolve onde continuar (`next`), com a chaveta
 * (score, product_key) guardada em `catalog_meta` — nada de OFFSET fundo. No plano grátis: uma fatia por chamada
 * (10 ms de CPU, 50 subrequests); no pago, várias.
 */
export const META_KEY = 'catalog:meta'
export const shardKey = (n: number) => `catalog:s${n}`
const STATE_KEY = 'pub'
const DAY_MS = 86_400_000
/** Nenhuma loja passa de 35 % das cartas publicadas (a nota mais alta costuma vir toda de uma loja só). */
const STORE_SHARE = 0.35
const PAGE = 300

export type CatalogMeta = { at: number; shards: number; count: number; bySrc: Record<string, number>; byTier: Record<string, number>; byStore: Record<string, number> }
type State = { afterScore: number | null; afterKey: string; counts: Record<string, number>; total: number; bySrc: Record<string, number>; byTier: Record<string, number> }
const fresh = (): State => ({ afterScore: null, afterKey: '', counts: {}, total: 0, bySrc: {}, byTier: {} })

export async function disabledStores(db: D1Like): Promise<Set<string>> {
  const { results } = await db.prepare("SELECT k FROM catalog_meta WHERE k LIKE 'off:%'").all<{ k: string }>()
  return new Set(results.map((r) => r.k.slice(4)))
}

export type PublishResult = { next: number | null; shards: number; cards: number; byTier: Record<string, number>; bySrc: Record<string, number> }

export async function publishFrom(env: Env, db: D1Like, shard: number, limits: CatalogLimits = catalogLimits(env), now = Date.now()): Promise<PublishResult> {
  const kv = env.KV
  if (!kv) throw new Error('sem KV')
  const today = isoDay(now)
  const minSeen = isoDay(now - (limits.touchDays + 1) * DAY_MS)
  const off = await disabledStores(db)
  let state = fresh()
  if (shard > 0) {
    const row = await db.prepare('SELECT v FROM catalog_meta WHERE k = ?').bind(STATE_KEY).first<{ v: string }>()
    try {
      state = row ? (JSON.parse(row.v) as State) : fresh()
    } catch {
      state = fresh()
    }
  }
  const storeCap = Math.max(50, Math.ceil(limits.maxCards * STORE_SHARE))
  let done = false
  let n = shard
  let published = 0
  for (let i = 0; i < limits.publishShardsPerCall && !done; i++, n++) {
    const cards: Deal[] = []
    while (cards.length < SHARD_SIZE && !done) {
      const rows =
        state.afterScore === null
          ? await db
              .prepare('SELECT product_key,src,store,title,url,image,price,list_price,ends_at,sig,hist,seen_day,score FROM catalog_items WHERE score IS NOT NULL AND seen_day >= ? ORDER BY score DESC, product_key LIMIT ?')
              .bind(minSeen, PAGE)
              .all<CatalogRow>()
          : await db
              .prepare('SELECT product_key,src,store,title,url,image,price,list_price,ends_at,sig,hist,seen_day,score FROM catalog_items WHERE score IS NOT NULL AND (score < ? OR (score = ? AND product_key > ?)) AND seen_day >= ? ORDER BY score DESC, product_key LIMIT ?')
              .bind(state.afterScore, state.afterScore, state.afterKey, minSeen, PAGE)
              .all<CatalogRow>()
      if (!rows.results.length) {
        done = true
        break
      }
      for (const r of rows.results) {
        state.afterScore = r.score
        state.afterKey = r.product_key
        if (off.has(r.store)) continue
        const v = evaluate(r, today, limits, now)
        if (v.tier === 'C') continue
        if ((state.counts[r.store] ?? 0) >= storeCap) continue
        cards.push(toCard(r, v, now))
        state.counts[r.store] = (state.counts[r.store] ?? 0) + 1
        state.bySrc[r.src] = (state.bySrc[r.src] ?? 0) + 1
        state.byTier[v.tier] = (state.byTier[v.tier] ?? 0) + 1
        state.total++
        if (state.total >= limits.maxCards) {
          done = true
          break
        }
        if (cards.length >= SHARD_SIZE) break
      }
      if (rows.results.length < PAGE && cards.length < SHARD_SIZE) done = true
    }
    if (cards.length) {
      await kv.put(shardKey(n), JSON.stringify(cards))
      published += cards.length
    }
    if (!cards.length) done = true
  }
  if (done) {
    const shards = Math.ceil(state.total / SHARD_SIZE)
    const meta: CatalogMeta = { at: now, shards, count: state.total, bySrc: state.bySrc, byTier: state.byTier, byStore: state.counts }
    await kv.put(META_KEY, JSON.stringify(meta))
    await db.prepare('DELETE FROM catalog_meta WHERE k = ?').bind(STATE_KEY).run()
  } else {
    const v = JSON.stringify(state)
    await db.prepare('INSERT INTO catalog_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = ?').bind(STATE_KEY, v, v).run()
  }
  return { next: done ? null : n, shards: n - shard, cards: published, byTier: state.byTier, bySrc: state.bySrc }
}
