import type { Env, Ctx } from './env'
import type { Snapshot } from './upstream'
import type { Deal } from '../shared/types'
import { __resetShopifyCache, __resetVtexCache } from './search'

export const FRESH_MS = 3 * 60_000
/** Cron roda a cada 3 min; aceitamos o snapshot do KV como “fresco” por até 6. */
export const KV_FRESH_MS = 6 * 60_000
/** Busca sob demanda: o snapshot de uma consulta vale 4 min (3–5), em qualquer camada; o KV só guarda por 10 min. */
export const SEARCH_FRESH_MS = 4 * 60_000
const SEARCH_KV_TTL_S = 600
const isSearchKey = (k: string) => k.startsWith('search:')
/** O pool de descontos verificados custa ~20 subrequests: renova a cada 25 min (cron ou 1º pedido), não a cada 3. */
export const POOL_FRESH_MS = 25 * 60_000
const isPoolKey = (k: string) => k.startsWith('pool:')
const KV_THROTTLE_MS = 10 * 60_000
const KV_TTL_S = 3 * 24 * 3600

/** Camada 1: memória do isolate (também é o único cache no `npm run dev`). */
const mem = new Map<string, Snapshot>()
const inflight = new Map<string, Promise<Snapshot>>()

type Bundle = Record<string, Snapshot>
let bundleMemo: { at: number; value: Bundle | null } | null = null

export const BUNDLE_KEY = 'deals:bundle'
/** Chaves aquecidas pelo cron: vivem num único valor de KV (1 escrita a cada 3 min). */
const isWarmKey = (k: string) => k === 'hottest' || k.startsWith('chip:') || isPoolKey(k)

function edgeCache(): { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void> } | null {
  const c = (globalThis as { caches?: { default?: never } }).caches?.default
  return (c as unknown as ReturnType<typeof edgeCache>) ?? null
}
const edgeReq = (key: string) => new Request('https://cache.mao-de-ofertas.internal/deals/' + encodeURIComponent(key))

async function edgeGet(key: string): Promise<Snapshot | null> {
  try {
    const res = await edgeCache()?.match(edgeReq(key))
    return res ? ((await res.json()) as Snapshot) : null
  } catch {
    return null
  }
}
async function edgePut(key: string, snap: Snapshot) {
  try {
    await edgeCache()?.put(
      edgeReq(key),
      new Response(JSON.stringify(snap), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } }),
    )
  } catch {
    /* sem Cache API (dev local): segue com memória */
  }
}

export async function readBundle(env: Env): Promise<Bundle | null> {
  if (!env.KV) return null
  if (bundleMemo && Date.now() - bundleMemo.at < 30_000) return bundleMemo.value
  let value: Bundle | null = null
  try {
    const raw = await env.KV.get(BUNDLE_KEY)
    value = raw ? (JSON.parse(raw) as Bundle) : null
  } catch {
    value = null
  }
  bundleMemo = { at: Date.now(), value }
  return value
}

export async function writeBundle(env: Env, bundle: Bundle) {
  await env.KV?.put(BUNDLE_KEY, JSON.stringify(bundle), { expirationTtl: KV_TTL_S })
}

async function kvGet(env: Env, key: string): Promise<Snapshot | null> {
  if (!env.KV) return null
  if (isWarmKey(key)) return (await readBundle(env))?.[key] ?? null
  try {
    const raw = await env.KV.get('deals:' + key)
    return raw ? (JSON.parse(raw) as Snapshot) : null
  } catch {
    return null
  }
}

export type Resolved = { snap: Snapshot; stale: boolean }

/**
 * Resolve um snapshot: memória → Cache API → KV → upstream.
 * Falha do upstream devolve o melhor snapshot antigo disponível (stale=true).
 * Lança apenas se não existir NADA salvo.
 */
export async function getSnapshot(
  env: Env,
  ctx: Ctx,
  key: string,
  fetcher: () => Promise<Snapshot>,
): Promise<Resolved> {
  const now = Date.now()
  const search = isSearchKey(key)
  const pool = isPoolKey(key)
  const freshMs = search ? SEARCH_FRESH_MS : pool ? POOL_FRESH_MS : FRESH_MS
  const kvFreshMs = search ? SEARCH_FRESH_MS : pool ? POOL_FRESH_MS : KV_FRESH_MS
  let best: Snapshot | undefined = mem.get(key)
  if (best && now - best.fetchedAt < freshMs) return { snap: best, stale: false }

  const edge = await edgeGet(key)
  if (edge && (!best || edge.fetchedAt > best.fetchedAt)) best = edge
  if (best && now - best.fetchedAt < freshMs) {
    mem.set(key, best)
    return { snap: best, stale: false }
  }

  const kv = await kvGet(env, key)
  if (kv && (!best || kv.fetchedAt > best.fetchedAt)) best = kv
  if (best && now - best.fetchedAt < kvFreshMs) {
    mem.set(key, best)
    return { snap: best, stale: false }
  }

  // Coalescência: uma única ida ao upstream por chave por isolate.
  let p = inflight.get(key)
  if (!p) {
    p = fetcher().finally(() => inflight.delete(key))
    inflight.set(key, p)
  }
  try {
    const fresh = await p
    if (!fresh.deals.length && best?.deals.length) throw new Error('empty upstream')
    mem.set(key, fresh)
    const jobs: Promise<unknown>[] = [edgePut(key, fresh)]
    // Chaves de busca livre vão para o KV com throttle (limite de escrita do plano grátis).
    if (env.KV && !isWarmKey(key) && (!kv || now - kv.fetchedAt > KV_THROTTLE_MS)) {
      jobs.push(env.KV.put('deals:' + key, JSON.stringify(fresh), { expirationTtl: search ? SEARCH_KV_TTL_S : KV_TTL_S }).catch(() => undefined))
    }
    const all = Promise.all(jobs)
    ctx.waitUntil ? ctx.waitUntil(all) : void all
    return { snap: fresh, stale: false }
  } catch (e) {
    const fallback = best ?? mem.get(key)
    if (fallback) return { snap: fallback, stale: true }
    throw e
  }
}

/**
 * Lê o melhor snapshot JÁ salvo (memória → Cache API → KV) sem nunca ir ao upstream.
 * Usado para enriquecer o deck "Em alta" com os chips aquecidos sem custo de origem.
 */
export async function peekSnapshot(env: Env, key: string, maxAgeMs: number): Promise<Snapshot | null> {
  const now = Date.now()
  const candidates = [mem.get(key), await edgeGet(key), await kvGet(env, key)].filter((s): s is Snapshot => !!s)
  const best = candidates.sort((a, b) => b.fetchedAt - a.fetchedAt)[0]
  return best && now - best.fetchedAt <= maxAgeMs ? best : null
}

export function readWarmDeals(keys: readonly string[], maxAgeMs: number, limit: number): { deal: Deal; fetchedAt: number }[] {
  const oldest = Date.now() - maxAgeMs
  const snapshots: Snapshot[] = []
  for (const key of keys) {
    const local = mem.get(key)
    const bundled = bundleMemo?.value?.[key]
    const best = bundled && (!local || bundled.fetchedAt > local.fetchedAt) ? bundled : local
    if (best && best.fetchedAt >= oldest) snapshots.push(best)
  }
  snapshots.sort((a, b) => b.fetchedAt - a.fetchedAt)
  const deals: { deal: Deal; fetchedAt: number }[] = []
  for (const snapshot of snapshots) {
    for (const deal of snapshot.deals.slice(0, limit - deals.length)) deals.push({ deal, fetchedAt: snapshot.fetchedAt })
    if (deals.length >= limit) break
  }
  return deals
}

/**
 * Acha uma oferta pelo id no que já está aquecido (memória do isolate → bundle do KV), sem ir ao upstream.
 * Usado pelo `/api/go/:id`: o destino vem do NOSSO snapshot, não de um parâmetro da URL.
 */
export async function findDeal(env: Env, id: string): Promise<Deal | null> {
  for (const snap of mem.values()) {
    const d = snap.deals.find((x) => x.id === id)
    if (d) return d
  }
  const bundle = await readBundle(env)
  for (const snap of Object.values(bundle ?? {})) {
    const d = snap?.deals?.find((x) => x.id === id)
    if (d) return d
  }
  return null
}

/** Só para testes. */
export function __resetCache() {
  mem.clear()
  inflight.clear()
  bundleMemo = null
  __resetVtexCache()
  __resetShopifyCache()
}
