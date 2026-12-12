import { offerUrlKey } from '../../shared/offerUrl'
import { amazonAsin, isoDay, keepaChartUrl, publicSeries, type PublicPriceHistory } from '../../shared/priceHistory'
import type { Deal } from '../../shared/types'
import type { Ctx, Env } from '../env'
import { SUMMARY_KEY, type Summary } from './collect'
import { priceHistoryOn, readFlags, type SourceFlags } from './flags'

/**
 * Resumo do histórico (KV → memória do isolate), lido de forma SÍNCRONA no toPublic.
 * Atualização em segundo plano a cada 5 min; na primeira requisição do isolate espera no máx. 300 ms.
 */
const TTL_MS = 5 * 60_000
const FIRST_WAIT_MS = 300

type Memo = { at: number; summary: Summary | null; flags: SourceFlags }
let memo: Memo | null = null
let inflight: Promise<void> | null = null

async function load(env: Env, now: number): Promise<void> {
  const [raw, flags] = await Promise.all([env.KV?.get(SUMMARY_KEY) ?? null, readFlags(env, { fresh: true, now })])
  let summary: Summary | null = null
  try {
    summary = raw ? (JSON.parse(raw) as Summary) : null
  } catch {
    summary = null
  }
  memo = { at: now, summary, flags }
}

export async function refreshPriceHistory(env: Env, ctx: Ctx, now = Date.now()): Promise<void> {
  if (!priceHistoryOn(env) || !env.KV) return
  if (memo && now - memo.at < TTL_MS) return
  if (!inflight) {
    inflight = load(env, now)
      .catch(() => undefined)
      .finally(() => {
        inflight = null
      })
    ctx.waitUntil?.(inflight)
  }
  if (!memo) await Promise.race([inflight, new Promise((r) => setTimeout(r, FIRST_WAIT_MS))])
}

/** Histórico confiável desta oferta, ou nada. Respeita a chave de cada fonte a cada leitura. */
export function priceHistoryFor(d: Pick<Deal, 'sourceUrl' | 'price'>, env: Env, now = Date.now()): PublicPriceHistory | undefined {
  if (!priceHistoryOn(env) || !memo?.summary) return undefined
  const item = memo.summary.items[offerUrlKey(d.sourceUrl)]
  if (!item) return undefined
  const flags = memo.flags
  if (item.series && flags[item.series.s]) {
    const pub = publicSeries(item.series, d.price, isoDay(now))
    if (pub?.kind === 'series' && pub.chip) return pub
  }
  const asin = amazonAsin(d.sourceUrl)
  if (item.keepa && flags.keepa && asin === item.keepa) {
    return { kind: 'keepa', asin, chart: keepaChartUrl(asin) }
  }
  return undefined
}

/** Só para testes. */
export function __setPriceHistory(m: Memo | null) {
  memo = m
  inflight = null
}
