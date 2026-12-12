import { couponPricingForPack } from '../shared/couponPricing'
import { cleanCouponFields } from '../shared/coupon'
import { isShopeeAffiliateUrl, isShopeeShortlink, shopeePackSource, shopeeProductKey, validShopeePageRef } from '../shared/shopeeUrls'
import { stripStoreSuffix } from '../shared/title'
import type { PublicDeal, SharedPackPayload } from '../shared/types'
import type { Env } from './env'
import { monetize } from './monetize'
import { createShopeeOfferLookup, findShopeeDeal, shopeeCredentials } from './search/lib/shopee'
import { createShortlinkResolver } from './shortlinks'

const MAX_ITEMS = 80
export const D1_MAX_ITEMS = 40
export const D1_CODE_LEN = 7
export const D1_MAX_BYTES = 80_000
const TTL = 90 * 24 * 3600
const LEGACY_SHORTLINK_FETCH_LIMIT = 8
const LEGACY_SHORTLINK_CONCURRENCY = 4
const LEGACY_INVALID_MS = 5 * 60_000
const LEGACY_RECOVERY_KV_TTL_S = 86_400
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7 ? v : undefined)

type StoredPackItem = SharedPackPayload['items'][number] & { shopeeOffer?: { appId: string; productKey: string; url: string } }
type LegacyRecovery = Record<number, { url: string } | { invalidUntil: number }>
type LegacyProgress = LegacyRecovery & { nextIndex?: number }
type StoredPack = Omit<SharedPackPayload, 'items'> & { items: StoredPackItem[]; legacyShopee?: LegacyProgress }
export type PackRead = { pack: SharedPackPayload | null; pending: boolean }

/** Só aceita http(s). Rejeita javascript:, data: e qualquer outro esquema. */
export const http = (v: unknown) => {
  try {
    const u = new URL(String(v))
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

function verifiedShopeeOffer(known: ReturnType<typeof findShopeeDeal>, productKey: string | null, title: string, imageUrl: string): StoredPackItem['shopeeOffer'] {
  const offer = known?.deal
  const url = offer?.affiliateUrl
  if (!known || !offer || !url || !productKey || shopeeProductKey(offer.sourceUrl) !== productKey
    || !isShopeeAffiliateUrl(url, productKey) || typeof offer.title !== 'string' || !offer.store
    || str(stripStoreSuffix(offer.title, offer.store), 240) !== title || http(offer.imageUrl) !== imageUrl) return undefined
  return { appId: known.appId, productKey, url }
}

/** Valida/sanitiza o snapshot recebido e reaplica monetize() no servidor (defesa em profundidade). */
export function sanitizePack(body: unknown, env: Env, opts?: { maxItems?: number }): StoredPack | null {
  const items = (body as { items?: unknown })?.items
  if (!Array.isArray(items) || !items.length) return null
  const cap = opts?.maxItems ?? MAX_ITEMS
  const out: StoredPackItem[] = []
  for (const it of items.slice(0, cap)) {
    const d = (it as { deal?: Record<string, unknown> })?.deal
    const qty = Math.max(1, Math.min(99, Math.round(Number((it as { qty?: unknown }).qty) || 1)))
    if (!d) continue
    const url = http(d.url)
    const imageUrl = http(d.imageUrl)
    const price = num(d.price)
    const id = str(d.id, 80)
    if (!url || !imageUrl || !price || !id) continue
    const source = id.startsWith('shopee:') ? 'shopee' : d.source === 'gatry' || d.source === 'vtex' || d.source === 'shopify' || d.source === 'shopee' ? d.source : 'pelando'
    const known = source === 'shopee' ? findShopeeDeal(env, id) : null
    const knownKey = known ? shopeeProductKey(known.deal.sourceUrl) : null
    const sourceUrl = shopeePackSource(id, source, url, d.shopeeProductKey ?? knownKey)
    if (sourceUrl === null) continue
    const shopeeKey = sourceUrl ? shopeeProductKey(sourceUrl) : null
    const shopeePageRef = source === 'shopee' ? validShopeePageRef(d.shopeePageRef) : undefined
    const title = str(d.title, 240)
    const shopeeOffer = verifiedShopeeOffer(known, shopeeKey, title, imageUrl)
    const store = (d.store ?? {}) as Record<string, unknown>
    const originalPrice = num(d.originalPrice) ?? null
    const deal: PublicDeal = {
      id,
      slug: str(d.slug, 200) || undefined,
      title,
      price,
      originalPrice,
      ...(originalPrice !== null && d.originalPriceSource === 'title' ? { originalPriceSource: 'title' } : {}),
      discountPercentage: num(d.discountPercentage) ?? null,
      currency: 'BRL',
      imageUrl,
      url: monetize(sourceUrl ?? url, undefined, env, { source, shopeeOfferUrl: shopeeOffer?.url }),
      ...(source === 'shopee' && shopeeKey ? { shopeeProductKey: shopeeKey } : {}),
      ...(shopeePageRef ? { shopeePageRef } : {}),
      store: { name: str(store.name, 60), slug: str(store.slug, 80), domain: str(store.domain, 80) || undefined, brand: str(store.brand, 30) || undefined },
      temperature: num(d.temperature) ?? null,
      freeShipping: d.freeShipping === true,
      source,
      origin: source === 'vtex' || source === 'shopify' || source === 'shopee' || d.origin === 'store' ? 'store' : 'community',
      ...cleanCouponFields(d.couponCode, d.couponDiscountAmount),
      proofUrl: d.source === 'pelando' && d.slug ? `https://www.pelando.com.br/d/${str(d.slug, 200)}` : undefined,
    }
    out.push({ deal: couponPricingForPack(deal), qty, ...(shopeeOffer ? { shopeeOffer } : {}) })
  }
  return out.length ? { items: out, createdAt: new Date().toISOString() } : null
}

export async function sanitizeSharedPack(body: unknown, env: Env, opts?: { maxItems?: number }): Promise<StoredPack | null> {
  const pack = sanitizePack(body, env, opts)
  if (!pack) return null
  const lookup = createShopeeOfferLookup(env)
  const items = await Promise.all(pack.items.map(async (item) => {
    const { deal } = item
    if (item.shopeeOffer || !deal.shopeeProductKey || !deal.shopeePageRef) return item
    const known = await lookup(deal.shopeePageRef, deal.id, deal.shopeeProductKey)
    const shopeeOffer = verifiedShopeeOffer(known, deal.shopeeProductKey, deal.title, deal.imageUrl)
    if (shopeeOffer) return { ...item, shopeeOffer }
    return known ? { ...item, deal: { ...deal, shopeePageRef: undefined } } : item
  }))
  return { ...pack, items }
}

export function newPackId(len = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

export const newShortCode = () => newPackId(D1_CODE_LEN)

export function isShortCode(code: string): boolean {
  return new RegExp(`^[${ALPHABET}]{${D1_CODE_LEN}}$`).test(code)
}

export async function savePack(env: Env, pack: StoredPack): Promise<string | null> {
  if (!env.KV) return null
  const id = newPackId()
  await env.KV.put('pack:' + id, JSON.stringify(pack), { expirationTtl: TTL })
  return id
}

export async function loadPack(env: Env, id: string): Promise<PackRead | null> {
  const kv = env.KV
  if (!kv || !/^[A-Za-z0-9]{6,16}$/.test(id)) return null
  const raw = await kv.get('pack:' + id)
  if (!raw) return null
  const pack = JSON.parse(raw) as StoredPack
  if (!Array.isArray(pack.items) || !pack.items.slice(0, MAX_ITEMS).some(({ deal }) => legacyShopeeLink(deal))) return servePack(pack, env)
  const key = 'pack:shopee-recovery:' + id
  let recovery: LegacyProgress = {}
  try {
    const saved = await kv.get(key)
    if (saved) recovery = JSON.parse(saved) as LegacyProgress
  } catch {
    /* Um cache auxiliar indisponível não invalida o pack. */
  }
  const loaded = await servePack(pack, env, recovery)
  if (loaded?.recovered) {
    await kv.put(key, JSON.stringify({ ...recovery, ...loaded.recovered }), { expirationTtl: LEGACY_RECOVERY_KV_TTL_S }).catch(() => undefined)
  }
  return loaded && { pack: loaded.pack, pending: loaded.pending }
}

function legacyShopeeLink(deal: PublicDeal): boolean {
  return /^shopee:[1-9]\d{0,18}$/.test(deal.id) && !deal.shopeeProductKey && isShopeeShortlink(deal.url)
}

function rememberedLegacySource(deal: PublicDeal, saved: LegacyRecovery[number] | undefined): string | null | undefined {
  if (!saved || typeof saved !== 'object') return undefined
  if ('invalidUntil' in saved && typeof saved.invalidUntil === 'number' && saved.invalidUntil > Date.now()) return null
  if ('url' in saved && typeof saved.url === 'string') return shopeePackSource(deal.id, 'shopee', saved.url) ?? undefined
  return undefined
}

async function servePack(pack: StoredPack, env: Env, recovery: LegacyProgress = {}): Promise<(PackRead & { recovered?: LegacyProgress }) | null> {
  if (!Array.isArray(pack.items)) return null
  const appId = shopeeCredentials(env)?.appId
  const stored = pack.items.slice(0, MAX_ITEMS)
  const legacy = new Map(stored.flatMap(({ deal }, index) => legacyShopeeLink(deal)
    ? [[index, rememberedLegacySource(deal, recovery?.[index])] as const] : []))
  let pending = false
  let recovered: LegacyProgress | undefined
  const unresolved = [...legacy].filter(([, url]) => url === undefined).map(([index]) => index)
  if (unresolved.length) {
    const saved = recovery?.nextIndex ?? 0
    const cursor = Number.isInteger(saved) && saved >= 0 && saved < stored.length ? saved : 0
    const ordered = [...unresolved.filter((index) => index >= cursor), ...unresolved.filter((index) => index < cursor)]
    const cacheWrites = [Promise.resolve(), Promise.resolve()]
    let nextCacheWrite = 0
    const resolver = createShortlinkResolver({
      kv: env.KV,
      budgetMs: 1_500,
      maxFetches: LEGACY_SHORTLINK_FETCH_LIMIT,
      allowShortlink: isShopeeShortlink,
      allowDestination: (url) => shopeeProductKey(url) !== null,
      scheduleCacheWrite(write) {
        const lane = nextCacheWrite % cacheWrites.length
        nextCacheWrite++
        cacheWrites[lane] = cacheWrites[lane].then(write)
      },
    })
    await resolver.prefetchCache(ordered.map((index) => stored[index].deal.url))
    let firstDeferred: number | undefined
    try {
      for (let start = 0; start < ordered.length; start += LEGACY_SHORTLINK_CONCURRENCY) {
        const batch = ordered.slice(start, start + LEGACY_SHORTLINK_CONCURRENCY)
        const results = await Promise.all(batch.map((index) => resolver.resolveWithStatus(stored[index].deal.url)))
        for (const [offset, result] of results.entries()) {
          const index = batch[offset]
          if (result.status === 'unavailable') {
            pending = true
            if (result.deferred) firstDeferred ??= index
            continue
          }
          const sourceUrl = result.status === 'resolved' ? shopeePackSource(stored[index].deal.id, 'shopee', result.url) ?? null : null
          legacy.set(index, sourceUrl)
          recovered ??= {}
          recovered[index] = sourceUrl ? { url: sourceUrl } : { invalidUntil: Date.now() + LEGACY_INVALID_MS }
        }
      }
    } finally {
      await Promise.all(cacheWrites)
    }
    if (firstDeferred !== undefined) {
      const next = firstDeferred === ordered[0] ? ordered[1] ?? firstDeferred : firstDeferred
      recovered ??= {}
      recovered.nextIndex = next
    }
  }

  const loaded = stored.map(({ deal, qty, shopeeOffer }, index) => {
    const sourceUrl = legacy.has(index) ? legacy.get(index) ?? null : shopeePackSource(deal.id, deal.source, deal.url, deal.shopeeProductKey)
    if (sourceUrl === null) return null
    const productKey = sourceUrl ? shopeeProductKey(sourceUrl) : null
    const shopeeOfferUrl = productKey && appId && shopeeOffer?.appId === appId && shopeeOffer.productKey === productKey
      ? shopeeOffer.url
      : undefined
    const source = deal.id.startsWith('shopee:') ? 'shopee' : deal.source
    const url = monetize(sourceUrl ?? deal.url, deal.store, env, { source, shopeeOfferUrl })
    return { deal: couponPricingForPack({ ...deal, source, url, ...(source === 'shopee' && productKey ? { shopeeProductKey: productKey } : {}) }), qty }
  })
  const items = loaded.filter((item) => item !== null)
  return { pack: items.length ? { createdAt: pack.createdAt, items } : null, pending, ...(recovered ? { recovered } : {}) }
}

export async function saveD1Pack(env: Env, pack: StoredPack, now = Date.now()): Promise<string | null> {
  if (!env.DB) return null
  for (let i = 0; i < 6; i++) {
    const code = newShortCode()
    const inserted = await env.DB.prepare(
      'INSERT OR IGNORE INTO shared_packs (code, payload, item_count, created_at, views) VALUES (?, ?, ?, ?, 0)',
    )
      .bind(code, JSON.stringify(pack), pack.items.length, now)
      .run()
    if ((inserted.meta.changes ?? 0) === 1) return code
  }
  return null
}

export async function loadD1Pack(env: Env, code: string): Promise<PackRead | null> {
  if (!env.DB || !isShortCode(code)) return null
  const row = await env.DB.prepare('SELECT payload FROM shared_packs WHERE code = ?').bind(code).first<{ payload: string }>()
  if (!row?.payload) return null
  await env.DB.prepare('UPDATE shared_packs SET views = views + 1 WHERE code = ?').bind(code).run()
  const pack = JSON.parse(row.payload) as StoredPack
  const loaded = await servePack(pack, env, pack.legacyShopee)
  if (loaded?.recovered) {
    const payload = JSON.stringify({ ...pack, legacyShopee: { ...pack.legacyShopee, ...loaded.recovered } })
    await env.DB.prepare('UPDATE shared_packs SET payload = ? WHERE code = ? AND payload = ?')
      .bind(payload, code, row.payload).run().catch(() => undefined)
  }
  return loaded && { pack: loaded.pack, pending: loaded.pending }
}
