import { hostMatches, hostOf, resolveBrand } from '../../shared/brands'
import { isoDay } from '../../shared/priceHistory'
import { isBlockedUrl } from '../../shared/merchants'
import type { Deal } from '../../shared/types'
import { VTEX_STORES } from '../search/lib/vtex'
import type { D1Like, D1Prepared, Env } from '../env'
import { catalogLimits, type CatalogLimits } from './limits'
import { evaluate, parseHist, pushHist, type CatalogRow, type Verdict } from './tier'

/** Lojas de onde o catálogo aceita links (o coletor é nosso, mas o endpoint valida mesmo assim). */
export const CATALOG_HOSTS = ['kabum.com.br', 'americanas.com.br', 'cea.com.br', 'cobasi.com.br', 'polishop.com.br', 'amobeleza.com.br', 'telhanorte.com.br', 'amazon.com.br', 'oticasdiniz.com.br'] as const
export const isCatalogHost = (host: string | undefined) =>
  !!host && (CATALOG_HOSTS.some((h) => hostMatches(host.toLowerCase(), h)) || VTEX_STORES.some((s) => hostMatches(host.toLowerCase(), s.host.replace(/^www\./, ''))))

/** Item como o coletor envia. Preços em centavos. */
export type IngestItem = {
  k: string
  t: string
  u: string
  i?: string
  p: number
  l?: number
  ls?: 'store' | 'pix'
  e?: number
  br?: string
  ean?: string
  b?: 0 | 1
  /** Bits de `SIG` (tier.ts). */
  sg?: number
}

export type CatalogSource = 'kabum' | 'amazon' | `vtex:${string}`
export const SOURCE_RE = /^(kabum|amazon|vtex:[a-z0-9-]{2,24})$/
const KEY_RE = /^(kabum:\d{3,10}|vtex:[a-z0-9-]{2,24}:[\w-]{1,40}|asin:[A-Z0-9]{10}|url:[a-f0-9]{8,32})$/

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  return t || null
}
const cents = (v: unknown, max = 20_000_000): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= max ? Math.round(v) : null)

type Clean = Omit<IngestItem, 'b'> & { base: boolean; src: CatalogRow['src']; store: string }

/** Valida um item; qualquer dúvida descarta (o resto do lote segue). */
export function cleanItem(raw: unknown, source: CatalogSource): Clean | null {
  if (!raw || typeof raw !== 'object') return null
  const x = raw as Record<string, unknown>
  const k = typeof x.k === 'string' ? x.k : ''
  if (!KEY_RE.test(k) || k.length > 70) return null
  const src = source.startsWith('vtex:') ? 'vtex' : (source as 'kabum' | 'amazon')
  if (!(k.startsWith(src + ':') || (src === 'amazon' && k.startsWith('asin:')))) return null
  if (src === 'vtex' && !k.startsWith(`${source}:`)) return null
  const t = clean(x.t, 200)
  if (!t || t.length < 6) return null
  const u = typeof x.u === 'string' ? x.u.trim().slice(0, 600) : ''
  let host: string | undefined
  try {
    const parsed = new URL(u)
    if (parsed.protocol !== 'https:') return null
    host = parsed.hostname
  } catch {
    return null
  }
  if (!isCatalogHost(host) || isBlockedUrl(u)) return null
  const p = cents(x.p)
  if (!p) return null
  const l = x.l === undefined || x.l === null ? undefined : cents(x.l) ?? undefined
  const image = typeof x.i === 'string' && /^https:\/\//i.test(x.i) ? x.i.slice(0, 500) : undefined
  const ean = typeof x.ean === 'string' && /^\d{8,14}$/.test(x.ean) ? x.ean : undefined
  const e = typeof x.e === 'number' && Number.isFinite(x.e) && x.e > 0 ? Math.round(x.e) : undefined
  const sg = typeof x.sg === 'number' && Number.isInteger(x.sg) && x.sg >= 0 && x.sg < 64 ? x.sg : 0
  const brand = resolveBrand({ host })
  return {
    k, t, u, p, l: l && l > p ? l : undefined, i: image, e, ean, sg, br: clean(x.br, 40) ?? undefined,
    ls: x.ls === 'pix' ? 'pix' : 'store', base: x.b === 1, src, store: brand?.key ?? host!.replace(/^www\./, '').split('.')[0],
  }
}

const BUDGET_PREFIX = 'budget:'

export type IngestResult = {
  ok: true
  accepted: number
  written: number
  unchanged: number
  dropped: number
  budget: { used: number; cap: number; exhausted: boolean }
  plan: 'free' | 'paid'
}

type Existing = Pick<CatalogRow, 'product_key' | 'title' | 'image' | 'price' | 'list_price' | 'list_src' | 'ends_at' | 'sig' | 'hist' | 'seen_day' | 'first_day' | 'changed_day' | 'tier' | 'score' | 'brand' | 'ean' | 'url'>

async function selectExisting(db: D1Like, keys: string[]): Promise<Map<string, Existing>> {
  const out = new Map<string, Existing>()
  for (let i = 0; i < keys.length; i += 80) {
    const part = keys.slice(i, i + 80)
    const { results } = await db
      .prepare(`SELECT product_key,title,image,price,list_price,list_src,ends_at,sig,hist,seen_day,first_day,changed_day,tier,score,brand,ean,url FROM catalog_items WHERE product_key IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<Existing>()
    for (const r of results) out.set(r.product_key, r)
  }
  return out
}

const UPSERT = `INSERT INTO catalog_items (product_key,src,store,title,url,image,brand,ean,price,list_price,list_src,ends_at,sig,hist,first_day,seen_day,changed_day,tier,score)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(product_key) DO UPDATE SET title=excluded.title,url=excluded.url,image=excluded.image,brand=excluded.brand,ean=excluded.ean,price=excluded.price,list_price=excluded.list_price,list_src=excluded.list_src,ends_at=excluded.ends_at,sig=excluded.sig,hist=excluded.hist,seen_day=excluded.seen_day,changed_day=excluded.changed_day,tier=excluded.tier,score=excluded.score`

async function runAll(db: D1Like, stmts: D1Prepared[]): Promise<void> {
  for (let i = 0; i < stmts.length; i += 50) {
    const part = stmts.slice(i, i + 50)
    if (db.batch) await db.batch(part)
    else for (const s of part) await s.run()
  }
}

/** Soma `n` linhas escritas ao contador do dia (uma escrita; atômico no SQLite). */
export async function addBudget(db: D1Like, day: string, n: number): Promise<void> {
  await db
    .prepare('INSERT INTO catalog_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + ? AS TEXT)')
    .bind(BUDGET_PREFIX + day, String(n), n)
    .run()
}

export async function budgetUsed(db: D1Like, day: string): Promise<number> {
  const row = await db.prepare('SELECT v FROM catalog_meta WHERE k = ?').bind(BUDGET_PREFIX + day).first<{ v: string }>()
  return Number(row?.v) || 0
}

/**
 * Recebe um lote do coletor. Só escreve o que mudou (ou o que precisa de um "visto" a cada `touchDays`), conta as
 * linhas escritas num orçamento diário e, estourado o teto, devolve `budget.exhausted` sem gravar o resto.
 */
export async function ingestBatch(env: Env, db: D1Like, source: CatalogSource, rawItems: unknown[], limits: CatalogLimits = catalogLimits(env), now = Date.now()): Promise<IngestResult> {
  const today = isoDay(now)
  const items: Clean[] = []
  const seenKeys = new Set<string>()
  let dropped = 0
  for (const raw of rawItems.slice(0, limits.ingestBatch)) {
    const c = cleanItem(raw, source)
    if (!c || seenKeys.has(c.k)) {
      dropped++
      continue
    }
    seenKeys.add(c.k)
    items.push(c)
  }
  dropped += Math.max(0, rawItems.length - limits.ingestBatch)

  const used0 = await budgetUsed(db, today)
  const existing = await selectExisting(db, items.map((i) => i.k))
  const stmts: D1Prepared[] = []
  let cost = 0
  let unchanged = 0
  let exhausted = false

  for (const it of items) {
    const prev = existing.get(it.k)
    const listPrice = it.l ?? null
    const endsAt = it.e ?? null
    const sig = it.sg ?? 0
    const image = it.i ?? null
    const brand = it.br ?? null
    const ean = it.ean ?? null
    const listSrc = listPrice ? (it.ls ?? 'store') : null
    if (!prev) {
      const hist = JSON.stringify(pushHist([], today, it.p, limits.histDays))
      const row = { product_key: it.k, price: it.p, list_price: listPrice, ends_at: endsAt, sig, hist, seen_day: today, src: it.src }
      const v = evaluate(row, today, limits, now)
      if (v.tier === 'C' && !limits.keepBaseline && !it.base) {
        unchanged++
        continue
      }
      const c = 1 + (v.score !== null ? 1 : 0)
      if (used0 + cost + c > limits.writeBudget) {
        exhausted = true
        break
      }
      cost += c
      stmts.push(db.prepare(UPSERT).bind(it.k, it.src, it.store, it.t, it.u, image, brand, ean, it.p, listPrice, listSrc, endsAt, sig, hist, today, today, today, v.tier, v.score))
      continue
    }
    const changed =
      prev.price !== it.p || (prev.list_price ?? null) !== listPrice || (prev.ends_at ?? null) !== endsAt || (prev.sig ?? 0) !== sig ||
      prev.title !== it.t || (prev.image ?? null) !== image
    const age = Math.floor((Date.parse(today + 'T12:00:00Z') - Date.parse(prev.seen_day + 'T12:00:00Z')) / 86_400_000)
    if (!changed && age < limits.touchDays) {
      unchanged++
      continue
    }
    let hist = prev.hist
    let changedDay = prev.changed_day
    if (prev.price !== it.p) {
      hist = JSON.stringify(pushHist(parseHist(prev.hist), today, it.p, limits.histDays))
      changedDay = today
    } else if (changed) changedDay = today
    const v = evaluate({ product_key: it.k, price: it.p, list_price: listPrice, ends_at: endsAt, sig, hist, seen_day: today, src: it.src }, today, limits, now)
    const scoreChanged = (prev.score ?? null) !== v.score
    const c = 1 + (scoreChanged ? 1 : 0)
    if (used0 + cost + c > limits.writeBudget) {
      exhausted = true
      break
    }
    cost += c
    if (changed) {
      stmts.push(db.prepare(UPSERT).bind(it.k, it.src, it.store, it.t, it.u, image, brand, ean, it.p, listPrice, listSrc, endsAt, sig, hist, prev.first_day, today, changedDay, v.tier, v.score))
    } else {
      stmts.push(db.prepare('UPDATE catalog_items SET seen_day = ?, tier = ?, score = ? WHERE product_key = ?').bind(today, v.tier, v.score, it.k))
    }
  }

  if (stmts.length) await runAll(db, stmts)
  const used = used0 + cost + 2
  await addBudget(db, today, cost + 2)
  const last = JSON.stringify({ at: now, items: items.length, written: stmts.length, exhausted })
  await db.prepare('INSERT INTO catalog_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = ?').bind(`last:${source}`, last, last).run()
  return { ok: true, accepted: items.length, written: stmts.length, unchanged, dropped, budget: { used, cap: limits.writeBudget, exhausted: exhausted || used >= limits.writeBudget }, plan: limits.plan }
}

/** Carta (Deal) a partir da linha do D1 e do veredito. */
export function toCard(r: Pick<CatalogRow, 'product_key' | 'src' | 'store' | 'title' | 'url' | 'image' | 'ends_at' | 'price'>, v: Verdict, now = Date.now()): Deal {
  const host = hostOf(r.url)
  const brand = resolveBrand({ host })
  return {
    id: 'cat:' + r.product_key,
    title: r.title,
    price: r.price / 100,
    ...(v.was !== null && v.pct !== null ? { originalPrice: v.was, originalPriceSource: 'structured' as const, discountPercentage: v.pct } : {}),
    currency: 'BRL',
    imageUrl: r.image ?? '',
    sourceUrl: r.url,
    store: { name: brand?.name ?? r.store, slug: brand?.key ?? r.store, brand: brand?.key, domain: host?.replace(/^www\./, '') },
    source: r.src === 'vtex' ? 'vtex' : 'catalog',
    origin: 'store',
    catalog: { tier: v.tier === 'A' ? 'A' : 'B', ...(r.ends_at && r.ends_at > now ? { endsAt: r.ends_at } : {}), ...(v.ph ? { ph: v.ph } : {}) },
  }
}

/** Para o /api/go: o suficiente de uma carta do catálogo (destino + loja). */
export async function catalogDealFor(env: Env, id: string): Promise<Deal | null> {
  if (!env.DB || !id.startsWith('cat:')) return null
  const row = await env.DB
    .prepare('SELECT product_key,src,store,title,url,image,ends_at,price FROM catalog_items WHERE product_key = ?')
    .bind(id.slice(4))
    .first<Pick<CatalogRow, 'product_key' | 'src' | 'store' | 'title' | 'url' | 'image' | 'ends_at' | 'price'>>()
  if (!row || !isCatalogHost(hostOf(row.url))) return null
  return toCard(row, { tier: 'B', score: null, pct: null, was: null, ph: null })
}
