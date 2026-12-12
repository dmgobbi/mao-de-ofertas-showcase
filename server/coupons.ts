import { anchorPct } from '../shared/anchor'
import { couponSourceKey, hasIntermediateTitlePrice, withCouponPricing, type CouponPricingEvidence } from '../shared/couponPricing'
import type { Deal } from '../shared/types'
import { cleanSourceUrl } from './clean'
import type { Ctx } from './env'
import { enrichMagaluCouponPrice, type MagaluCouponPriceLookup } from './magaluCouponPrice'
import { pelandoPricing, PELANDO_BASE, UPSTREAM_HEADERS } from './pelando'

/**
 * Cupons da Pelando: o feed não traz o código; o detalhe (`GET /deals/:id`) traz `couponCode`, preenchido e
 * moderado pela comunidade. Consultamos só o necessário (a carta do topo e as próximas), com cache em memória
 * do isolate + Cache API da borda (30 min, inclusive o “sem cupom”), para nunca repetir a ida à Pelando.
 */
const TTL_MS = 30 * 60_000
const CHANGE_TTL_MS = 60_000
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CACHE_ORIGIN = 'https://coupon-cache.maodeofertas.internal/pelando/pricing-v5/'
type CacheEntry = { at: number; pricing: CouponPricingEvidence | null; checkedChangeAt?: number; refreshFailed?: boolean }
const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<CouponPricingEvidence | null>>()
const pendingWrites = new Map<string, Promise<void>>()

export const isPelandoId = (id: string) => ID.test(id)

type EdgeCache = { match(k: string): Promise<Response | undefined>; put(k: string, r: Response): Promise<void> }
const edge = (): EdgeCache | undefined => (globalThis as { caches?: { default?: EdgeCache } }).caches?.default

/** Lê dados de cupom e preço do detalhe de promoções ativas. */
export function parsePelandoCouponPricing(json: unknown): CouponPricingEvidence | null {
  const root = (json ?? {}) as Record<string, unknown>
  const d = (root.data ?? root) as Record<string, unknown>
  if (d.kind != null && d.kind !== 'promotion') return null
  if (d.status != null && d.status !== 'active') return null
  if (d.expired === true || d.hideInFeed === true || (typeof d.expiresAt === 'string' && Date.parse(d.expiresAt) < Date.now())) return null
  if (d.price != null && (typeof d.price !== 'number' || !Number.isFinite(d.price) || d.price <= 0)) return null
  const pricing = pelandoPricing(d)
  if (d.sourceUrl == null) return pricing
  const sourceUrl = cleanSourceUrl(d.sourceUrl)
  return { ...pricing, sourceKey: sourceUrl ? couponSourceKey(sourceUrl) : null }
}

export const parsePelandoCoupon = (json: unknown): string | null => parsePelandoCouponPricing(json)?.couponCode ?? null

async function fetchCoupon(id: string, timeoutMs: number): Promise<CouponPricingEvidence | null> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(`${PELANDO_BASE}/deals/${id}`, { headers: UPSTREAM_HEADERS, signal: ctl.signal })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error(`pelando ${res.status}`)
    return parsePelandoCouponPricing(await res.json())
  } finally {
    clearTimeout(t)
  }
}

function remember(id: string, entry: CacheEntry) {
  memory.set(id, entry)
  if (memory.size > 5000) memory.delete(memory.keys().next().value as string)
}

async function readCouponEntry(id: string): Promise<CacheEntry | undefined> {
  const hit = memory.get(id)
  if (hit && Date.now() - hit.at < TTL_MS) return hit
  try {
    const response = await edge()?.match(CACHE_ORIGIN + id)
    if (!response) return
    const data = await response.json() as CacheEntry
    if (data.pricing !== null && (!data.pricing || typeof data.pricing !== 'object')) return
    const entry = { ...data, at: data.at ?? Date.now() }
    if (Date.now() - entry.at >= TTL_MS) return
    const latest = memory.get(id)
    if (latest && latest !== hit) return latest
    remember(id, entry)
    return entry
  } catch {
    return undefined
  }
}

async function storeCouponEntry(id: string, entry: CacheEntry, ctx: Ctx) {
  remember(id, entry)
  const cache = edge()
  if (!cache) return
  const previous = pendingWrites.get(id) ?? Promise.resolve()
  const write = previous.then(async () => {
    const remaining = Math.ceil((entry.at + TTL_MS - Date.now()) / 1000)
    if (remaining > 0) {
      await cache.put(CACHE_ORIGIN + id, Response.json(entry, { headers: { 'cache-control': 'public, max-age=' + remaining } }))
    }
  }).catch(() => undefined)
  pendingWrites.set(id, write)
  const finished = write.finally(() => {
    if (pendingWrites.get(id) === write) pendingWrites.delete(id)
  })
  if (ctx.waitUntil) ctx.waitUntil(finished)
  else await finished
}

async function pelandoCouponPricing(id: string, ctx: Ctx = {}, timeoutMs = 2500, changed = false): Promise<CouponPricingEvidence | null> {
  if (!isPelandoId(id)) return null
  id = id.toLowerCase()
  const cached = await readCouponEntry(id)
  if (cached && !changed) return cached.pricing
  if (cached?.checkedChangeAt !== undefined && Date.now() - cached.checkedChangeAt < CHANGE_TTL_MS) {
    if (cached.refreshFailed) throw new Error('Última consulta de cupom indisponível')
    return cached.pricing
  }
  const running = inflight.get(id)
  if (running) return running
  const job = (async () => {
    let pricing: CouponPricingEvidence | null
    try {
      pricing = await fetchCoupon(id, timeoutMs)
    } catch (error) {
      if (changed && cached) await storeCouponEntry(id, { ...cached, checkedChangeAt: Date.now(), refreshFailed: true }, ctx)
      throw error
    }
    const at = Date.now()
    await storeCouponEntry(id, { at, pricing, ...(changed && { checkedChangeAt: at }) }, ctx)
    return pricing
  })()
  inflight.set(id, job)
  try {
    return await job
  } finally {
    inflight.delete(id)
  }
}

export async function pelandoCoupon(id: string, ctx: Ctx = {}, timeoutMs = 2500): Promise<string | null> {
  return (await pelandoCouponPricing(id, ctx, timeoutMs))?.couponCode ?? null
}

/** Vários ids de uma vez (concorrência limitada). Falha de rede vira `undefined` (o cliente pode tentar de novo depois). */
export async function pelandoCouponResponse(ids: string[], ctx: Ctx = {}, concurrency = 5, changed: ReadonlySet<string> = new Set()) {
  const coupons: Record<string, string | null> = {}
  const pricing: Record<string, CouponPricingEvidence> = {}
  const spellings = new Map<string, Set<string>>()
  for (const id of ids.filter(isPelandoId)) {
    const key = id.toLowerCase()
    const aliases = spellings.get(key) ?? new Set<string>()
    aliases.add(id)
    spellings.set(key, aliases)
  }
  const refresh = new Set([...changed].map((id) => id.toLowerCase()))
  const list = [...spellings]
  for (let i = 0; i < list.length; i += concurrency) {
    await Promise.all(
      list.slice(i, i + concurrency).map(async ([key, aliases]) => {
        try {
          const details = await pelandoCouponPricing(key, ctx, 2500, refresh.has(key))
          for (const id of aliases) {
            coupons[id] = details?.couponCode ?? null
            if (details && (details.price !== undefined || details.originalPrice !== undefined
              || details.couponDiscountAmount !== undefined || details.sourceKey !== undefined || details.titlePrices !== undefined)) {
              pricing[id] = details
            }
          }
        } catch {
          /* sem resposta: não afirma nada sobre o cupom */
        }
      }),
    )
  }
  return Object.keys(pricing).length ? { coupons, pricing } : { coupons }
}

export async function pelandoCoupons(ids: string[], ctx: Ctx = {}, concurrency = 5): Promise<Record<string, string | null>> {
  return (await pelandoCouponResponse(ids, ctx, concurrency)).coupons
}

/**
 * Completa o cupom das primeiras cartas da resposta (as que o usuário vê sem esperar) dentro de um orçamento curto.
 * O que não chegar a tempo segue em segundo plano e fica no cache; o cliente pede o resto por `/api/coupons`.
 */
export async function enrichCoupons(deals: Deal[], ctx: Ctx = {}, opts: { first?: number; budgetMs?: number; magaluLookup?: MagaluCouponPriceLookup } = {}): Promise<Deal[]> {
  const { first = 6, budgetMs = 900, magaluLookup } = opts
  const targets = deals.slice(0, first).filter((d) => d.source === 'pelando' && isPelandoId(d.id)
    && (!d.couponCode || anchorPct(d) === null || (!d.couponDiscountAmount && hasIntermediateTitlePrice(d.title, d.price))))
  if (!targets.length) return deals
  const deadline = Date.now() + budgetMs
  const found = new Map<Deal, Deal>()
  const work = Promise.all(targets.map(async (deal) => {
    const pricing = await pelandoCouponPricing(deal.id, ctx, budgetMs + 1500).catch(() => null)
    const enriched = pricing ? withCouponPricing(deal, pricing) : deal
    found.set(deal, enriched)
    if (magaluLookup && enriched.couponCode && anchorPct(enriched) === null && Date.now() < deadline) {
      found.set(deal, await enrichMagaluCouponPrice(enriched, magaluLookup))
    }
  }))
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work, new Promise((r) => (timer = setTimeout(r, budgetMs)))])
  clearTimeout(timer)
  if (ctx.waitUntil) ctx.waitUntil(work)
  return deals.map((deal) => found.get(deal) ?? deal)
}

/** Só para testes. */
export function resetCouponCache() {
  memory.clear()
  inflight.clear()
  pendingWrites.clear()
}
