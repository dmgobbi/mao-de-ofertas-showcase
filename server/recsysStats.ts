import type { DealSignals } from '../shared/types'
import type { Ctx, Env } from './env'

/**
 * Agregados de comportamento (D1 → memória do isolate) que viajam DENTRO de /api/deals:
 *  - taxa de segurar e de ir à loja, suavizadas (Beta): sem dados, caem para a média global e não mexem na ordem;
 *  - coocorrência “quem segurou X também segurou Y”, com confiança encolhida: co(a,b) / (n_a + κ). Desde o #102 não há
 *    escrita de coocorrência; `nb` vem vazio e `signalsFrom` simplesmente não devolve `co`/`nb`.
 * Nunca no caminho quente: a leitura é síncrona na memória; a atualização roda em segundo plano (waitUntil), no máx. a cada 5 min.
 */
export const STATS_TTL_MS = 5 * 60_000
export const HOLD_ALPHA = 20
export const CLICK_BETA = 50
export const COOC_KAPPA = 5
export const COOC_MIN = 2

type Row = { holds: number; passes: number; clicks: number; impressions: number }
type Stats = { at: number; p0: number; c0: number; rows: Map<string, Row>; nb: Map<string, { id: string; co: number }[]> }

let memo: Stats | null = null
let inflight: Promise<void> | null = null

/** (positivos + α·prior) / (total + α): quem tem pouco dado fica no prior. */
export const smoothRate = (pos: number, total: number, prior: number, alpha: number): number => (pos + alpha * prior) / (total + alpha)

const r3 = (n: number) => Math.round(n * 1000) / 1000

export function signalsFrom(stats: Pick<Stats, 'p0' | 'c0' | 'rows' | 'nb'>, id: string): DealSignals | undefined {
  const r = stats.rows.get(id)
  if (!r) return undefined
  const out: DealSignals = {}
  if (r.holds + r.passes > 0) out.h = r3(smoothRate(r.holds, r.holds + r.passes, stats.p0, HOLD_ALPHA))
  if (r.impressions > 0) out.c = r3(smoothRate(r.clicks, r.impressions, stats.c0, CLICK_BETA))
  const nb = stats.nb.get(id)
  if (nb?.length) {
    const n = r.holds + r.clicks
    out.co = r3(Math.min(1, nb.reduce((s, x) => s + x.co / (n + COOC_KAPPA), 0)))
    out.nb = nb.slice(0, 3).map((x) => x.id)
  }
  return out.h === undefined && out.c === undefined && out.co === undefined ? undefined : out
}

export const signalsFor = (id: string): DealSignals | undefined => (memo ? signalsFrom(memo, id) : undefined)

export async function loadStats(env: Env, now = Date.now()): Promise<Stats | null> {
  const db = env.DB
  if (!db) return null
  const since = now - 7 * 86_400_000
  // Uma varredura só de deal_stats (sem o índice por updated_at, removido na 0007): as somas globais saem da janela
  // (`OVER ()` vale para todas as linhas do WHERE, antes do LIMIT) junto das 1000 cartas mais recentes.
  const list = await db
    .prepare(
      `SELECT deal_id, impressions, holds, passes, clicks,
         SUM(impressions) OVER () AS t_imp, SUM(holds) OVER () AS t_holds, SUM(passes) OVER () AS t_passes, SUM(clicks) OVER () AS t_clicks
       FROM deal_stats WHERE updated_at > ? ORDER BY updated_at DESC LIMIT 1000`,
    )
    .bind(since)
    .all<{ deal_id: string; impressions: number; holds: number; passes: number; clicks: number; t_imp: number; t_holds: number; t_passes: number; t_clicks: number }>()
  const first = list.results[0]
  const holds = Number(first?.t_holds ?? 0)
  const passes = Number(first?.t_passes ?? 0)
  const imp = Number(first?.t_imp ?? 0)
  const clicks = Number(first?.t_clicks ?? 0)
  const rows = new Map<string, Row>()
  for (const r of list.results) rows.set(r.deal_id, { holds: r.holds, passes: r.passes, clicks: r.clicks, impressions: r.impressions })
  // Coocorrência não é mais gravada (#102: /api/events não escreve linha por evento no D1). Sem vizinhos, os sinais
  // `co`/`nb` ficam ausentes e o ranker segue só com as taxas `h`/`c`.
  const nb = new Map<string, { id: string; co: number }[]>()
  return {
    at: now,
    p0: holds + passes > 0 ? holds / (holds + passes) : 0.18,
    c0: imp > 0 ? clicks / imp : 0.03,
    rows,
    nb,
  }
}

/** Dispara a atualização dos agregados em segundo plano. Barato: sem D1, ou com memória fresca, não faz nada. */
export function refreshStats(env: Env, ctx: Ctx, now = Date.now()): void {
  if (!env.DB || (memo && now - memo.at < STATS_TTL_MS) || inflight) return
  const job = loadStats(env, now)
    .then((s) => {
      if (s) memo = s
    })
    .catch(() => undefined)
    .finally(() => {
      inflight = null
    })
  inflight = job
  if (ctx.waitUntil) ctx.waitUntil(job)
}

/** Só para testes. */
export function __setStats(s: Stats | null) {
  memo = s
  inflight = null
}
export function __resetStats() {
  memo = null
  inflight = null
}
export type { Stats }
