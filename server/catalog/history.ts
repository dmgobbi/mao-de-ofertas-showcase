import { isoDay } from '../../shared/priceHistory'
import type { Env } from '../env'
import { expandHist, parseHist, type Hist } from './tier'

/**
 * Fonte do histórico de preço de um produto do catálogo, atrás de uma interface só.
 *  - `own`: a nossa coleta (`hist` no D1);
 *  - `keepabr`: API do Keepa BR (`GET {KEEPA_BR_URL}/history?store=&sku=`), com token Bearer em `KEEPA_BR_TOKEN`.
 * A chave é o `product_key` (kabum:662405, vtex:americanas:2021246, asin:…, url:<hash>), o mesmo formato do Keepa BR.
 * O Keepa BR falhando nunca derruba nada: devolve `null`, conta a falha e abre um disjuntor curto.
 */
export type HistPoint = [day: string, cents: number]
export type ExternalHistory = { points: HistPoint[]; firstSeen: string | null; spanDays: number }
export interface HistoryProvider {
  readonly name: string
  readonly configured: boolean
  /** `null` = o produto não está lá. Falha de transporte/API LANÇA (quem chama decide se marca como consultado). */
  get(key: string): Promise<ExternalHistory | null>
  /** Disjuntor aberto (API fora do ar): quem chama deve parar de insistir nesta rodada. */
  down(): boolean
}

export function ownProvider(env: Env, histDays = 90): HistoryProvider {
  return {
    name: 'own',
    configured: !!env.DB,
    down: () => false,
    async get(key) {
      if (!env.DB) return null
      const row = await env.DB.prepare('SELECT hist, seen_day FROM catalog_items WHERE product_key = ?').bind(key).first<{ hist: string | null; seen_day: string }>()
      const hist = row ? parseHist(row.hist) : []
      if (!row || !hist.length) return null
      const s = expandHist(hist, row.seen_day, isoDay(), histDays)
      return { points: hist, firstSeen: hist[0][0], spanDays: s.d.length }
    },
  }
}

const TTL_MS = 5 * 60_000
const BREAKER_AFTER = 3
const BREAKER_MS = 60_000
const cache = new Map<string, { at: number; value: ExternalHistory | null }>()
let failures = 0
let openUntil = 0
export const __resetKeepaBr = () => {
  cache.clear()
  failures = 0
  openUntil = 0
}

/** `kabum:123` → `store=kabum&sku=123`; `vtex:americanas:9` → `store=americanas&sku=9`; sem loja coberta → null. */
export function keepaBrQuery(key: string, stores: ReadonlySet<string>): string | null {
  const [kind, a, b] = key.split(':')
  const store = kind === 'vtex' ? a : kind === 'asin' ? 'amazon' : kind
  const sku = kind === 'vtex' ? b : a
  if (!store || !sku || !stores.has(store)) return null
  return `store=${encodeURIComponent(store)}&sku=${encodeURIComponent(sku)}`
}

export const keepaBrStores = (env: Pick<Env, 'KEEPA_BR_STORES'>): Set<string> =>
  new Set((env.KEEPA_BR_STORES ?? 'kabum,americanas').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))

/** Série do Keepa BR → eventos por dia (o último valor do dia vale; repetidos são colapsados). */
export function parseKeepaBr(body: unknown, sku: string): ExternalHistory | null {
  const products = (body as { products?: Array<Record<string, unknown>> } | null)?.products
  const p = Array.isArray(products) ? (products.find((x) => String(x.store_sku) === sku) ?? products[0]) : null
  const series = p && Array.isArray(p.series) ? (p.series as Array<Record<string, unknown>>) : []
  const byDay = new Map<string, number>()
  for (const s of series.slice().sort((x, y) => String(x.observed_at).localeCompare(String(y.observed_at)))) {
    const day = String(s.observed_at ?? '').slice(0, 10)
    const cents = Number(s.price_cents)
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(cents) && cents > 0 && cents < 20_000_000) byDay.set(day, Math.round(cents))
  }
  const points: HistPoint[] = []
  for (const day of [...byDay.keys()].sort()) {
    const c = byDay.get(day)!
    if (!points.length || points[points.length - 1][1] !== c) points.push([day, c])
  }
  if (!points.length) return null
  const cov = (p?.coverage ?? {}) as { first_seen?: string; span_days?: number }
  return { points, firstSeen: typeof cov.first_seen === 'string' ? cov.first_seen.slice(0, 10) : points[0][0], spanDays: Number(cov.span_days) || 0 }
}

export function keepaBrProvider(env: Env, fetcher: typeof fetch = fetch, now: () => number = Date.now): HistoryProvider {
  const base = (env.KEEPA_BR_URL ?? '').trim().replace(/\/$/, '')
  const token = (env.KEEPA_BR_TOKEN ?? '').trim()
  const stores = keepaBrStores(env)
  const configured = base.startsWith('https://') && token.length >= 20
  return {
    name: 'keepabr',
    configured,
    down: () => now() < openUntil,
    async get(key) {
      if (!configured) return null
      if (now() < openUntil) throw new Error('keepabr: disjuntor aberto')
      const q = keepaBrQuery(key, stores)
      if (!q) return null
      const hit = cache.get(key)
      if (hit && now() - hit.at < TTL_MS) return hit.value
      try {
        const res = await fetcher(`${base}/history?${q}`, { headers: { accept: 'application/json', authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3500) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const value = parseKeepaBr(await res.json(), key.split(':').pop() ?? '')
        failures = 0
        cache.set(key, { at: now(), value })
        return value
      } catch (e) {
        if (++failures >= BREAKER_AFTER) {
          openUntil = now() + BREAKER_MS
          failures = 0
        }
        throw e
      }
    },
  }
}

/** Único ponto de escolha: Keepa BR primeiro quando configurado; se não responde, a nossa coleta. */
export function historyProvider(env: Env): HistoryProvider {
  const own = ownProvider(env)
  const kb = keepaBrProvider(env)
  if (!kb.configured) return own
  return { name: 'keepabr+own', configured: true, down: () => false, get: async (key) => (await kb.get(key).catch(() => null)) ?? (await own.get(key)) }
}

export type { Hist }
