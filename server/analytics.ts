import type { Env } from './env'

/**
 * Workers Analytics Engine (dataset `mdo_events`, binding `ANALYTICS`): um ponto por evento, sem D1 e sem cookie novo.
 *
 * Layout FIXO (as consultas de `server/analyticsQueries.ts` dependem dele; nunca reordene, só acrescente no fim):
 *
 *   blob1  evento         visit | view | hold | pass | click | dwell | search | similar | history | share | buy | heartbeat | tap
 *   blob2  loja           chave estável (`shared/analytics.ts` storeKeyOf: marca local ou slug)
 *   blob3  categoria      taxonomia fixa de `shared/categories.ts`
 *   blob4  id da carta    `cat:…`, `shopee:…`, id da Pelando…
 *   blob5  origem         catalogo | comunidade | busca
 *   blob6  tier           degrau do catálogo da carta: A | B (vazio fora do catálogo). Não é o PLAN_TIER.
 *   blob7  referrer       só o host (visit: document.referrer; buy: cabeçalho Referer)
 *   blob8  utm_source
 *   blob9  utm_medium
 *   blob10 utm_campaign
 *   blob11 país           request.cf.country (ISO-2)
 *   blob12 dispositivo    m | d
 *   blob13 rota/landing   visit: pathname de entrada (sem query nem hash); buy: `go:<s>` (card, cart, grid…)
 *   double1 preço (R$)    0 = ausente
 *   double2 desconto %    0 = ausente
 *   double3 dwell ms      só em `dwell`
 *   double4 posição na Mesa (quantas cartas a pessoa já decidiu nesta mão quando esta apareceu)
 *   double5 X do toque (tap), coordenada normalizada de 0 a 1000
 *   double6 Y do toque (tap), coordenada normalizada de 0 a 1000
 *   index1 hash da sessão SHA-256 do cookie `mdo_sid` (o cookie nunca sai do servidor)
 *
 * Texto vazio = ausente. `track` nunca lança e não faz nada sem o binding (testes e dev).
 */
export const ANALYTICS_DATASET = 'mdo_events'
/** Limite do Analytics Engine por invocação do Worker. */
export const MAX_POINTS_PER_INVOCATION = 250

export const ANALYTICS_EVENTS = ['visit', 'view', 'hold', 'pass', 'click', 'dwell', 'search', 'similar', 'history', 'share', 'buy', 'heartbeat', 'tap'] as const
export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number]

export type AnalyticsEvent = {
  event: AnalyticsEventName
  session: string
  store?: string | null
  category?: string | null
  dealId?: string | null
  origin?: string | null
  tier?: string | null
  referrer?: string | null
  utmSource?: string | null
  utmMedium?: string | null
  utmCampaign?: string | null
  country?: string | null
  device?: 'm' | 'd' | null
  route?: string | null
  price?: number | null
  discount?: number | null
  dwell?: number | null
  position?: number | null
  x?: number | null
  y?: number | null
}

export type AnalyticsDataPoint = { blobs?: string[]; doubles?: number[]; indexes?: string[] }
export interface AnalyticsEngineLike {
  writeDataPoint(p: AnalyticsDataPoint): void
}

/** Orçamento de pontos de UMA invocação. Crie um por requisição (nunca no módulo: o isolate atende várias). */
export type AnalyticsBudget = { left: number }
export const newAnalyticsBudget = (): AnalyticsBudget => ({ left: MAX_POINTS_PER_INVOCATION })

const s = (v: string | null | undefined, max = 96) => (typeof v === 'string' ? v.slice(0, max) : '')
const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function toDataPoint(e: AnalyticsEvent): AnalyticsDataPoint {
  return {
    blobs: [
      e.event, s(e.store, 60), s(e.category, 40), s(e.dealId, 80), s(e.origin, 16), s(e.tier, 4), s(e.referrer, 120),
      s(e.utmSource, 60), s(e.utmMedium, 60), s(e.utmCampaign, 80), s(e.country, 4), s(e.device, 1), s(e.route, 96),
    ],
    doubles: [n(e.price), n(e.discount), n(e.dwell), n(e.position), n(e.x), n(e.y)],
    indexes: [s(e.session, 64)],
  }
}

/**
 * Grava um ou vários eventos. Devolve quantos pontos foram escritos. Sem binding: 0, sem erro.
 * Passe o MESMO `budget` em todas as chamadas da requisição para respeitar o teto de 250 pontos.
 */
export function track(env: Pick<Env, 'ANALYTICS'>, ev: AnalyticsEvent | AnalyticsEvent[], budget: AnalyticsBudget = newAnalyticsBudget()): number {
  const ae = env.ANALYTICS
  if (!ae || typeof ae.writeDataPoint !== 'function') return 0
  let written = 0
  for (const e of Array.isArray(ev) ? ev : [ev]) {
    if (budget.left <= 0) break
    try {
      ae.writeDataPoint(toDataPoint(e))
      budget.left--
      written++
    } catch {
      /* telemetria nunca derruba a requisição */
    }
  }
  return written
}

/** País do Cloudflare (`request.cf.country`), quando existe. */
export function countryOf(request: Request): string | null {
  const c = (request as Request & { cf?: { country?: unknown } }).cf?.country
  return typeof c === 'string' && /^[A-Z]{2}$/.test(c) ? c : null
}

/** Dispositivo pelo User-Agent (fallback quando o cliente não mandou a largura da tela). */
export function deviceOfUa(request: Request): 'm' | 'd' {
  return /Mobi|Android|iPhone|iPad|iPod/i.test(request.headers.get('user-agent') ?? '') ? 'm' : 'd'
}

/** Host de uma URL (sem www), ou null. Nunca caminho nem query. */
export function refHost(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const h = new URL(raw).hostname.toLowerCase().replace(/^www\./, '')
    return /^[a-z0-9.-]{1,120}$/.test(h) ? h : null
  } catch {
    return null
  }
}
