import { isoDay } from '../../shared/priceHistory'
import type { D1Like, D1Prepared, Env } from '../env'
import { catalogLimits, type CatalogLimits } from './limits'
import { keepaBrProvider, keepaBrStores, type HistoryProvider } from './history'
import { addBudget, budgetUsed } from './store'
import { evaluate, mergeHist, parseHist, type CatalogRow } from './tier'

/**
 * Enriquecimento com o histórico do Keepa BR: pega as linhas de maior nota ainda não consultadas hoje, junta a série
 * externa ao `hist` (a nossa coleta vale no mesmo dia) e reavalia o degrau. Série longa o bastante → promoção a A.
 * O resultado fica no D1 (`enr_day` serve de cache de 24 h): o caminho da Mesa nunca chama o Keepa BR.
 */
export type EnrichResult = { ok: true; skipped?: 'not_configured' | 'budget'; considered: number; enriched: number; empty: number; failed: number; promoted: number; apiDown: boolean }

type Cand = Pick<CatalogRow, 'product_key' | 'src' | 'store' | 'price' | 'list_price' | 'ends_at' | 'sig' | 'hist' | 'seen_day' | 'tier' | 'score'>

export async function enrichBatch(env: Env, db: D1Like, limits: CatalogLimits = catalogLimits(env), now = Date.now(), provider: HistoryProvider = keepaBrProvider(env)): Promise<EnrichResult> {
  const out: EnrichResult = { ok: true, considered: 0, enriched: 0, empty: 0, failed: 0, promoted: 0, apiDown: false }
  if (!provider.configured) return { ...out, skipped: 'not_configured' }
  const today = isoDay(now)
  const used0 = await budgetUsed(db, today)
  if (used0 >= limits.writeBudget) return { ...out, skipped: 'budget' }
  const stores = [...keepaBrStores(env)]
  const { results } = await db
    .prepare(
      `SELECT product_key,src,store,price,list_price,ends_at,sig,hist,seen_day,tier,score FROM catalog_items WHERE score IS NOT NULL AND store IN (${stores.map(() => '?').join(',')}) AND (enr_day IS NULL OR enr_day < ?) ORDER BY score DESC LIMIT ?`,
    )
    .bind(...stores, today, limits.enrichPerCall)
    .all<Cand>()
  out.considered = results.length
  let cost = 0
  const writes: D1Prepared[] = []
  let i = 0
  const worker = async () => {
    while (i < results.length && !provider.down()) {
      const r = results[i++]
      let ext
      try {
        ext = await provider.get(r.product_key)
      } catch {
        // API com problema: não marca a linha como consultada (volta na próxima rodada); disjuntor aberto = para.
        out.failed++
        if (provider.down()) {
          out.apiDown = true
          return
        }
        continue
      }
      let hist = r.hist
      let v = { tier: r.tier, score: r.score }
      if (ext) {
        const merged = JSON.stringify(mergeHist(parseHist(r.hist), ext.points, today, limits.histDays))
        hist = merged
        const e = evaluate({ ...r, hist: merged }, today, limits, now)
        v = { tier: e.tier, score: e.score }
        out.enriched++
        if (r.tier !== 'A' && e.tier === 'A') out.promoted++
      } else out.empty++
      const c = 1 + ((r.score ?? null) !== v.score ? 1 : 0)
      if (used0 + cost + c > limits.writeBudget) return
      cost += c
      writes.push(db.prepare('UPDATE catalog_items SET hist = ?, tier = ?, score = ?, enr_day = ? WHERE product_key = ?').bind(hist, v.tier, v.score, today, r.product_key))
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  if (provider.down()) out.apiDown = true
  for (let k = 0; k < writes.length; k += 50) {
    const part = writes.slice(k, k + 50)
    if (db.batch) await db.batch(part)
    else for (const s of part) await s.run()
  }
  if (cost) await addBudget(db, today, cost + 1)
  return out
}
