import { CHIPS } from '../shared/chips'
import { POOL_FRESH_MS, readBundle, writeBundle } from './cache'
import { POOL_KEY } from './verifiedPool'
import type { Env } from './env'
import { createShortlinkResolver } from './shortlinks'
import { fetchChip, fetchHottest, type Snapshot } from './upstream'

/** Expansão de links curtos por tick: o KV guarda 24h, então só os links novos custam rede. Cabe no limite de subrequests. */
export const WARM_SHORTLINK_BUDGET_MS = 10_000
export const WARM_SHORTLINK_MAX_FETCHES = 8
export const POOL_REFRESH_THROTTLE_MS = 10 * 60_000
export const POOL_REFRESH_DUE_MS = POOL_FRESH_MS - 5 * 60_000

/** Evita rebuilds frequentes enquanto o snapshot antigo ainda está no KV. */
export function poolRefreshDue(pool: Snapshot | null, lastAttemptAt: number | null, now: number): boolean {
  const stale = !pool || now - pool.fetchedAt >= POOL_REFRESH_DUE_MS
  return stale && (lastAttemptAt === null || now - lastAttemptAt >= POOL_REFRESH_THROTTLE_MS)
}

/**
 * Aquecedor (cron de 3 min): busca “em alta” + todos os chips e grava UM valor de KV.
 * Motivo: o plano grátis do KV permite ~1.000 escritas/dia; 1 escrita × 480 ticks/dia cabe,
 * 9 chaves × 480 não. Resultado: tráfego de usuários ≈ zero-origin.
 */
export async function warmAll(env: Env): Promise<{ ok: string[]; failed: string[] }> {
  const bundle: Record<string, Snapshot> = {}
  const ok: string[] = []
  const failed: string[] = []
  const jobs: [string, () => Promise<Snapshot>][] = [
    ['hottest', () => fetchHottest()],
    ...CHIPS.filter((c) => c.terms.length).map((c) => [`chip:${c.id}`, () => fetchChip(c.id)] as [string, () => Promise<Snapshot>]),
  ]
  // Concorrência 3 — gentil com o upstream.
  for (let i = 0; i < jobs.length; i += 3) {
    await Promise.all(
      jobs.slice(i, i + 3).map(async ([key, run]) => {
        try {
          const snap = await run()
          if (snap.deals.length) {
            bundle[key] = snap
            ok.push(key)
          } else failed.push(key)
        } catch {
          failed.push(key)
        }
      }),
    )
  }
  // O pool é atualizado em outra invocação para ter orçamento próprio de subrequests.
  const prevBundle = await readBundle(env).catch(() => null)
  try {
    const raw = await env.KV?.get('deals:pool:verified')
    const pool = raw ? JSON.parse(raw) as Snapshot : null
    const latest = pool?.deals?.length ? pool : prevBundle?.[POOL_KEY]
    if (latest?.deals?.length) {
      bundle[POOL_KEY] = latest
      ok.push(POOL_KEY)
    }
  } catch {
    if (prevBundle?.[POOL_KEY]?.deals?.length) {
      bundle[POOL_KEY] = prevBundle[POOL_KEY]
      ok.push(POOL_KEY)
    }
  }
  // Links curtos (a.co, meli.la…) viram a PDP canônica ANTES de gravar: o clique sai direto e com a nossa tag (#52).
  // Por último, de propósito: se o orçamento de subrequests acabar, só a expansão falha (e o /api/go cobre no clique).
  // O bundle anterior já tem os links resolvidos (por id): só oferta nova custa leitura de KV ou rede.
  const resolver = createShortlinkResolver({ kv: env.KV, budgetMs: WARM_SHORTLINK_BUDGET_MS, maxFetches: WARM_SHORTLINK_MAX_FETCHES })
  const previous = new Map<string, string>()
  for (const [key, snap] of Object.entries(prevBundle ?? {})) {
    if (key !== POOL_KEY) for (const d of snap?.deals ?? []) previous.set(d.id, d.sourceUrl)
  }
  for (const key of Object.keys(bundle)) {
    if (key === POOL_KEY) continue
    try {
      bundle[key] = { ...bundle[key], deals: await resolver.resolveDeals(bundle[key].deals, previous) }
    } catch {
      /* expansão é melhoria: o snapshot original segue válido */
    }
  }
  if (ok.length) await writeBundle(env, bundle)
  return { ok, failed }
}
