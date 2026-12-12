import { offerUrlKey } from '../../shared/offerUrl'
import { amazonAsin, isoDay, kabumId, MIN_DAYS_FOR_CHIP, type SeriesSource, type StoredSeries } from '../../shared/priceHistory'
import { pickCandidate, priceWindowOk } from '../../shared/priceMatch'
import type { Deal } from '../../shared/types'
import { readBundle } from '../cache'
import { isDigitalDeal } from '../curate'
import type { Env } from '../env'
import { priceHistoryOn, readFlags, type SourceFlags } from './flags'
import { getMatches, getSeries, putMatches, putObs, type MatchRow, type Obs } from './store'
import { parseZoomProduct, parseZoomSearch, zoomGet, zoomSearchPath } from './zoom'

/**
 * Coleta do histórico (a cada 6 min, disparada pelo cron do warmer via service binding). Cada tique, com orçamento fixo de requisições:
 *  1. `own`: grava o preço de 1/8 das ofertas do pacote (todas passam várias vezes por dia; o D1 guarda o menor do dia);
 *  2. Zoom: casa até 3 produtos novos (busca + página) e relê até 6 séries casadas (1 leitura/produto/dia), ~1 req/s;
 *  3. KaBuM!: preço com desconto da própria loja, 1 leitura/produto/dia;
 *  4. Keepa: confere se o gráfico público existe para o ASIN (1x/semana) — só imagem, nenhum número nosso;
 *  5. a cada ~30 min, reescreve o resumo `pricehist:summary` no KV (o que a API lê). Máx. ~48 escritas/dia.
 */
export const SUMMARY_KEY = 'pricehist:summary'
const SUMMARY_EVERY_MS = 28 * 60_000
const KEEP_DAYS = 45
const RETRY_NONE_MS = 7 * 86_400_000
const KEEPA_RECHECK_MS = 7 * 86_400_000
/** Gráfico “sem histórico” da Keepa tem ~5 KB; um gráfico de verdade, 15–30 KB. */
const KEEPA_MIN_BYTES = 9_000
const OWN_BUCKETS = 8

export type Budget = { zoomMatch: number; zoomRefresh: number; kabum: number; keepa: number; spacingMs: number }
export const DEFAULT_BUDGET: Budget = { zoomMatch: 3, zoomRefresh: 6, kabum: 3, keepa: 4, spacingMs: 1100 }

export type Summary = {
  v: 1
  at: number
  day: string
  items: Record<string, { series?: StoredSeries; keepa?: string }>
}

export type TickReport = {
  skipped?: string
  own: number
  zoom: { matched: number; none: number; ambiguous: number; refreshed: number; blocked: number; errors: number }
  kabum: number
  keepa: number
  summary?: number
}

type Item = { key: string; deal: Deal }

const UA = 'Mozilla/5.0 (compatible; MaoDeOfertasBot/1.0; +https://maodeofertas.com.br)'
const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve())

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Ofertas físicas do pacote aquecido, as mais quentes primeiro, uma por produto. */
export function bundleItems(bundle: Record<string, { deals?: Deal[] }> | null): Item[] {
  if (!bundle) return []
  const order = Object.keys(bundle).sort((a, b) => (a === 'hottest' ? -1 : b === 'hottest' ? 1 : 0))
  const seen = new Set<string>()
  const out: Item[] = []
  for (const k of order) {
    for (const deal of bundle[k]?.deals ?? []) {
      if (!deal?.sourceUrl || !(deal.price > 0) || isDigitalDeal(deal)) continue
      const key = offerUrlKey(deal.sourceUrl)
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push({ key, deal })
    }
  }
  return out
}

/** Melhor série para exibir: Zoom (mercado inteiro) vence; senão a mais longa entre a nossa e a da KaBuM!. */
export function bestSeries(list: StoredSeries[] | undefined, flags: SourceFlags): StoredSeries | undefined {
  const ok = (list ?? []).filter((s) => flags[s.s] && s.d.length >= 2)
  const span = (s: StoredSeries) => Date.parse(s.d[s.d.length - 1]) - Date.parse(s.d[0])
  const zoom = ok.find((s) => s.s === 'zoom')
  if (zoom && span(zoom) >= (MIN_DAYS_FOR_CHIP - 1) * 86_400_000) return zoom
  return ok.filter((s) => s.s !== 'zoom').sort((a, b) => span(b) - span(a))[0] ?? zoom
}

export async function collectTick(
  env: Env,
  opts: { now?: number; fetcher?: typeof fetch; budget?: Partial<Budget>; forceSummary?: boolean } = {},
): Promise<TickReport> {
  const report: TickReport = { own: 0, zoom: { matched: 0, none: 0, ambiguous: 0, refreshed: 0, blocked: 0, errors: 0 }, kabum: 0, keepa: 0 }
  if (!priceHistoryOn(env)) return { ...report, skipped: 'feature-off' }
  const db = env.DB
  if (!db || !env.KV) return { ...report, skipped: 'no-bindings' }
  const now = opts.now ?? Date.now()
  const fetcher = opts.fetcher ?? fetch
  const budget = { ...DEFAULT_BUDGET, ...opts.budget }
  const today = isoDay(now)
  const flags = await readFlags(env, { fresh: true, now })
  const items = bundleItems((await readBundle(env)) as Record<string, { deals?: Deal[] }> | null)
  if (!items.length) return { ...report, skipped: 'empty-bundle' }

  // 1. Nossa coleta: um oitavo do pacote por tique.
  if (flags.own) {
    const bucket = Math.floor(now / (6 * 60_000)) % OWN_BUCKETS
    const obs: Obs[] = items.filter((i) => hash(i.key) % OWN_BUCKETS === bucket).map((i) => ({ key: i.key, source: 'own', day: today, price: i.deal.price }))
    await putObs(db, obs, now)
    report.own = obs.length
  }

  const matches = new Map<string, MatchRow>()
  for (const m of await getMatches(db, items.map((i) => i.key))) matches.set(`${m.source}|${m.product_key}`, m)
  const newMatches: MatchRow[] = []
  const newObs: Obs[] = []
  let first = true
  const pace = async () => {
    if (!first) await sleep(budget.spacingMs)
    first = false
  }

  // 2. Zoom.
  if (flags.zoom) {
    let blocked = false
    const refresh = items.filter((i) => {
      const m = matches.get(`zoom|${i.key}`)
      return m?.status === 'ok' && m.fetched_day !== today
    })
    const toMatch = items.filter((i) => {
      const m = matches.get(`zoom|${i.key}`)
      return !m || (m.status !== 'ok' && now - m.checked_at > RETRY_NONE_MS)
    })
    const readSeries = async (path: string) => {
      await pace()
      const r = await zoomGet(path, fetcher)
      if (r.status === 403 || r.status === 429 || r.status === 503) {
        blocked = true
        return null
      }
      return r.status === 200 ? parseZoomProduct(r.html) : null
    }
    for (const it of refresh.slice(0, budget.zoomRefresh)) {
      if (blocked) break
      const m = matches.get(`zoom|${it.key}`)!
      try {
        const p = await readSeries(m.ext_path ?? '')
        if (!p) continue
        for (const d of p.days) newObs.push({ key: it.key, source: 'zoom', day: d.day, price: d.price })
        newMatches.push({ ...m, fetched_day: today })
        report.zoom.refreshed++
      } catch {
        report.zoom.errors++
      }
    }
    for (const it of toMatch.slice(0, budget.zoomMatch)) {
      if (blocked) break
      const row = (status: MatchRow['status'], extra: Partial<MatchRow> = {}): MatchRow => ({
        product_key: it.key, source: 'zoom', ext_id: null, ext_path: null, ext_name: null, score: null, status, checked_at: now, fetched_day: null, ...extra,
      })
      try {
        await pace()
        const s = await zoomGet(zoomSearchPath(it.deal.title), fetcher)
        if (s.status === 403 || s.status === 429 || s.status === 503) {
          blocked = true
          break
        }
        const verdict = pickCandidate(it.deal.title, parseZoomSearch(s.html))
        if (!verdict.ok) {
          newMatches.push(row(verdict.reason === 'ambiguous' ? 'ambiguous' : 'none', { ext_name: verdict.best?.name ?? null, score: verdict.score ?? null }))
          report.zoom[verdict.reason === 'ambiguous' ? 'ambiguous' : 'none']++
          continue
        }
        const p = await readSeries(verdict.candidate.path)
        if (!p) continue
        // Guarda final: o preço da oferta precisa caber na faixa do produto casado.
        if (!priceWindowOk(it.deal.price, p.days)) {
          newMatches.push(row('none', { ext_id: p.id, ext_name: p.name, score: verdict.score }))
          report.zoom.none++
          continue
        }
        for (const d of p.days) newObs.push({ key: it.key, source: 'zoom', day: d.day, price: d.price })
        newMatches.push(row('ok', { ext_id: p.id, ext_path: verdict.candidate.path, ext_name: p.name || verdict.candidate.name, score: verdict.score, fetched_day: today }))
        report.zoom.matched++
      } catch {
        report.zoom.errors++
      }
    }
    if (blocked) report.zoom.blocked = 1
  }

  // 3. KaBuM!: preço da própria loja (API pública de catálogo, sem login).
  if (flags.kabum) {
    const due = items.filter((i) => kabumId(i.deal.sourceUrl) && matches.get(`kabum|${i.key}`)?.fetched_day !== today).slice(0, budget.kabum)
    for (const it of due) {
      const id = kabumId(it.deal.sourceUrl)!
      try {
        await pace()
        const res = await fetcher(`https://servicespub.prod.api.aws.grupokabum.com.br/catalog/v2/products/${id}`, { headers: { 'user-agent': UA, accept: 'application/json' } })
        if (!res.ok) continue
        const j = (await res.json()) as { data?: { attributes?: { offer?: { price_with_discount?: number } | null; price_with_discount?: number } } }
        const a = j?.data?.attributes
        const price = Number(a?.offer?.price_with_discount ?? a?.price_with_discount)
        if (price > 0) newObs.push({ key: it.key, source: 'kabum', day: today, price })
        newMatches.push({ product_key: it.key, source: 'kabum', ext_id: id, ext_path: null, ext_name: null, score: null, status: 'ok', checked_at: now, fetched_day: today })
        report.kabum++
      } catch {
        // tenta amanhã
      }
    }
  }

  // 4. Keepa: só confere se existe gráfico para o ASIN.
  if (flags.keepa) {
    const due = items
      .filter((i) => amazonAsin(i.deal.sourceUrl))
      .filter((i) => {
        const m = matches.get(`keepa|${i.key}`)
        return !m || now - m.checked_at > KEEPA_RECHECK_MS
      })
      .slice(0, budget.keepa)
    for (const it of due) {
      const asin = amazonAsin(it.deal.sourceUrl)!
      try {
        await pace()
        const res = await fetcher(`https://graph.keepa.com/pricehistory.png?asin=${asin}&domain=com.br&salesrank=0&range=90`, { headers: { 'user-agent': UA } })
        const size = res.ok ? (await res.arrayBuffer()).byteLength : 0
        newMatches.push({ product_key: it.key, source: 'keepa', ext_id: asin, ext_path: null, ext_name: null, score: null, status: size >= KEEPA_MIN_BYTES ? 'ok' : 'none', checked_at: now, fetched_day: today })
        report.keepa++
      } catch {
        // tenta no próximo tique
      }
    }
  }

  if (newObs.length) await putObs(db, newObs, now)
  if (newMatches.length) await putMatches(db, newMatches)

  // 5. Resumo para a API.
  let prev: Summary | null = null
  try {
    const raw = await env.KV.get(SUMMARY_KEY)
    prev = raw ? (JSON.parse(raw) as Summary) : null
  } catch {
    prev = null
  }
  if (opts.forceSummary || !prev || prev.day !== today || now - prev.at >= SUMMARY_EVERY_MS) {
    report.summary = await writeSummary(env, items, flags, now)
  }
  return report
}

export async function buildSummary(env: Env, items: Item[], flags: SourceFlags, now: number): Promise<Summary> {
  const db = env.DB!
  const today = isoDay(now)
  const keys = items.map((i) => i.key)
  const since = isoDay(now - KEEP_DAYS * 86_400_000)
  const [series, matches] = await Promise.all([getSeries(db, keys, since), getMatches(db, keys)])
  const zoomOk = new Set(matches.filter((m) => m.source === 'zoom' && m.status === 'ok').map((m) => m.product_key))
  const keepaOk = new Map(matches.filter((m) => m.source === 'keepa' && m.status === 'ok' && m.ext_id).map((m) => [m.product_key, m.ext_id!]))
  const items_: Summary['items'] = {}
  for (const key of keys) {
    // Série do Zoom só vale enquanto o casamento estiver aprovado (casamento desfeito = série fora).
    const list = (series.get(key) ?? []).filter((s: StoredSeries) => s.s !== 'zoom' || zoomOk.has(key))
    const best = bestSeries(list, flags)
    const span = best ? (Date.parse(best.d[best.d.length - 1]) - Date.parse(best.d[0])) / 86_400_000 + 1 : 0
    const entry: Summary['items'][string] = {}
    if (best && span >= MIN_DAYS_FOR_CHIP) entry.series = best
    if (flags.keepa && keepaOk.has(key)) entry.keepa = keepaOk.get(key)
    if (entry.series || entry.keepa) items_[key] = entry
  }
  return { v: 1, at: now, day: today, items: items_ }
}

async function writeSummary(env: Env, items: Item[], flags: SourceFlags, now: number): Promise<number> {
  const summary = await buildSummary(env, items, flags, now)
  await env.KV!.put(SUMMARY_KEY, JSON.stringify(summary), { expirationTtl: 3 * 86_400 })
  return Object.keys(summary.items).length
}

export type { SeriesSource }
