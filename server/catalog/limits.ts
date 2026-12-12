import type { Env } from '../env'

/**
 * Todos os limites do catálogo num lugar só. A chave é `PLAN_TIER` (`paid` | `free`; ausente = `free`, o lado seguro):
 * se a conta do Cloudflare voltar ao plano grátis, trocar a variável basta. Nada fora deste arquivo lê `PLAN_TIER`
 * nem carrega número de limite.
 *  - free: 100k linhas escritas/dia no D1 (dividido com o Keepa BR), 10 ms de CPU e 50 subrequests por invocação.
 *  - paid: Workers Paid (CPU de 30 s, 1.000 subrequests, D1 com franquia mensal grande).
 */
export type CatalogLimits = {
  plan: 'free' | 'paid'
  /** Linhas escritas por dia no D1 que o catálogo pode usar (conta já inclui o índice). */
  writeBudget: number
  /** Fatias (de 200 cartas) publicadas numa só chamada de `publish`. */
  publishShardsPerCall: number
  /** Máximo de cartas publicadas no KV. */
  maxCards: number
  /** Itens por lote de ingest. */
  ingestBatch: number
  /** Dias de histórico guardados por produto. */
  histDays: number
  /** Dias sem alterar uma linha parada (reavaliar o degrau e marcar "visto"). */
  touchDays: number
  /** Linhas enriquecidas com o histórico externo (Keepa BR) por chamada de `enrich`. */
  enrichPerCall: number
  /** Guardar também as linhas sem desconto (linha de base para promover a A mais rápido). */
  keepBaseline: boolean
}

const TABLE: Record<'free' | 'paid', CatalogLimits> = {
  free: { plan: 'free', writeBudget: 30_000, publishShardsPerCall: 1, maxCards: 8_000, ingestBatch: 150, histDays: 45, touchDays: 3, enrichPerCall: 30, keepBaseline: false },
  paid: { plan: 'paid', writeBudget: 600_000, publishShardsPerCall: 40, maxCards: 40_000, ingestBatch: 400, histDays: 90, touchDays: 1, enrichPerCall: 200, keepBaseline: true },
}

export const SHARD_SIZE = 200

export function catalogLimits(env: Pick<Env, 'PLAN_TIER' | 'CATALOG_WRITE_BUDGET'>): CatalogLimits {
  const plan = String(env.PLAN_TIER ?? '').trim().toLowerCase() === 'paid' ? 'paid' : 'free'
  const base = TABLE[plan]
  const override = Number(env.CATALOG_WRITE_BUDGET)
  return Number.isFinite(override) && override > 0 ? { ...base, writeBudget: Math.floor(override) } : { ...base }
}

/** `CATALOG_DECK=off` tira o catálogo do deck sem apagar nada. */
export const catalogDeckOn = (env: Pick<Env, 'CATALOG_DECK'>) => String(env.CATALOG_DECK ?? '').trim().toLowerCase() !== 'off'
