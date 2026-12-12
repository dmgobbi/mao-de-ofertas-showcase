import { originOf, type DealOrigin } from '../../shared/analytics'
import { classifyCategory } from '../../shared/categories'
import type { PublicDeal } from '../../shared/types'
import { featuresOf, type DealLike } from './ranker'

/**
 * Eventos de primeira mão (#47): cada gesto — inclusive Passar — vira um evento anônimo, em lote, por sendBeacon.
 * Dispara e esquece: nunca lança, nunca atrasa o gesto. O id da sessão é o cookie httpOnly `mdo_sid` (o servidor só guarda o hash).
 */
export type EventAction = 'hold' | 'pass' | 'click' | 'dwell' | 'search' | 'similar' | 'visit' | 'view' | 'history' | 'share' | 'heartbeat' | 'tap'
export type WireEvent = {
  action: EventAction
  dealId?: string
  category?: string | null
  store?: string | null
  brand?: string | null
  price?: number
  value?: number
  origin?: DealOrigin
  tier?: 'A' | 'B'
  discount?: number
  /** `view`: quantas cartas a pessoa já decidiu nesta mão. */
  position?: number
  /** Só em `visit` (uma por sessão): host do referrer, UTMs, pathname de entrada e largura da tela. */
  referrer?: string
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  landing?: string
  viewport?: number
  route?: string
  x?: number
  y?: number
  ts: number
}

export const FLUSH_AT = 10
export const MAX_BUFFER = 100
const ENDPOINT = '/api/events'

type Sender = (body: string) => void
let buffer: WireEvent[] = []
let sender: Sender = defaultSend
let listening = false
let lastTapAt = 0

const currentRoute = () => location.pathname.slice(0, 80)
const isPanel = () => location.pathname === '/painel' || location.pathname === '/painel.html'
const heartbeat = () => {
  if (document.visibilityState !== 'visible' || isPanel()) return
  track({ action: 'heartbeat', route: currentRoute(), viewport: Math.round(window.innerWidth) })
  flushEvents()
}

function trackTap(event: PointerEvent) {
  if (document.visibilityState !== 'visible' || isPanel() || Date.now() - lastTapAt < 300) return
  const target = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null
  if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) return
  lastTapAt = Date.now()
  const width = Math.max(1, document.documentElement.clientWidth || window.innerWidth)
  const height = Math.max(1, document.documentElement.clientHeight || window.innerHeight)
  track({
    action: 'tap', route: currentRoute(), viewport: Math.round(window.innerWidth),
    x: Math.round(Math.max(0, Math.min(1000, event.clientX / width * 1000))),
    y: Math.round(Math.max(0, Math.min(1000, event.clientY / height * 1000))),
  })
  flushEvents()
}

function defaultSend(body: string) {
  try {
    // Em testes (vitest/jsdom) não há rede de verdade: nada de beacon nem fetch perdidos.
    if ((import.meta as { env?: { MODE?: string } }).env?.MODE === 'test') return
    const nav = typeof navigator !== 'undefined' ? navigator : undefined
    if (nav?.sendBeacon && nav.sendBeacon(ENDPOINT, body)) return
    if (typeof fetch === 'function') void fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(() => {})
  } catch {
    /* telemetria nunca quebra o gesto */
  }
}

export function flushEvents(): void {
  if (!buffer.length) return
  const events = buffer.splice(0, 50)
  const rest = buffer
  try {
    sender(JSON.stringify({ events }))
  } catch {
    /* ignora */
  }
  buffer = rest
  if (buffer.length >= FLUSH_AT) flushEvents()
}

function listen() {
  if (listening || typeof document === 'undefined') return
  listening = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushEvents()
    else heartbeat()
  })
  window.addEventListener('pagehide', flushEvents)
  document.addEventListener('pointerdown', trackTap, { passive: true })
  if (!isPanel()) window.setInterval(heartbeat, 45_000)
}

export function track(e: Omit<WireEvent, 'ts'> & { ts?: number }): void {
  listen()
  buffer.push({ ...e, ts: e.ts ?? Date.now() })
  if (buffer.length > MAX_BUFFER) buffer = buffer.slice(-MAX_BUFFER)
  if (buffer.length >= FLUSH_AT) flushEvents()
}

type TrackedDeal = DealLike & Partial<Pick<PublicDeal, 'source' | 'catalog'>>

/** Evento de uma carta: categoria, loja, marca e preço (o que o recomendador agrega) + origem, degrau e desconto (analytics). */
export function trackDeal(action: EventAction, deal: TrackedDeal, value?: number, extra?: Pick<WireEvent, 'position'>): void {
  try {
    const f = featuresOf(deal)
    const origin = originOf(deal)
    const tier = deal.catalog?.tier
    const discount = deal.discountPercentage
    track({
      action, dealId: deal.id, category: f.category, store: f.store, brand: f.brand, price: deal.price,
      ...(value !== undefined ? { value } : {}),
      ...(origin ? { origin } : {}),
      ...(tier ? { tier } : {}),
      ...(typeof discount === 'number' && discount > 0 && discount < 100 ? { discount: Math.round(discount) } : {}),
      ...(action === 'dwell' ? { route: currentRoute() } : {}),
      ...extra,
    })
  } catch {
    /* telemetria nunca quebra o gesto */
  }
}

/** A carta chegou ao topo da Mesa. */
export const trackView = (deal: TrackedDeal, position: number) => trackDeal('view', deal, undefined, { position })

/**
 * `view` uma vez por chegada ao topo, e só com a Mesa à vista: carta pronta atrás do carrinho ou do Pack não conta,
 * e voltar para a Mesa com a mesma carta em cima não conta de novo. `top` ausente = Mesa fora da tela.
 */
export function createViewTracker(send: (deal: TrackedDeal, position: number) => void = trackView) {
  let last: string | null = null
  return (top: TrackedDeal | undefined, position: number) => {
    if (!top || top.id === last) return
    last = top.id
    send(top, position)
  }
}

/** Abriu o painel de histórico de preço da carta. */
export const trackHistory = (deal: TrackedDeal) => trackDeal('history', deal)

/** Compartilhou o Pack (link copiado ou WhatsApp). Só o gesto: o layout do Analytics Engine não tem campo para a contagem. */
export const trackShare = () => track({ action: 'share' })

const VISIT_KEY = 'mdo_visit'

/**
 * Visita: uma por sessão do navegador (sessionStorage; nenhum cookie novo). Só o host do referrer, as UTMs, o pathname
 * de entrada (sem query nem hash: `?q=` e o pack inline moram lá) e a largura da tela. Sai na hora, para contar quem
 * vai embora sem tocar em nada.
 */
export function trackVisit(): void {
  try {
    if (typeof window === 'undefined' || typeof location === 'undefined') return
    try {
      if (sessionStorage.getItem(VISIT_KEY)) return
      sessionStorage.setItem(VISIT_KEY, '1')
    } catch {
      /* sem sessionStorage (modo privado antigo): segue, no pior caso conta de novo */
    }
    const params = new URLSearchParams(location.search)
    const p = (k: string) => params.get(k)?.trim().slice(0, 60) || undefined
    let referrer: string | undefined
    try {
      const h = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''
      if (h && h !== location.hostname.replace(/^www\./, '')) referrer = h
    } catch {
      /* referrer inválido: direto */
    }
    const wire: Omit<WireEvent, 'ts'> = { action: 'visit', landing: location.pathname.slice(0, 80), viewport: Math.round(window.innerWidth) }
    if (referrer) wire.referrer = referrer
    const [source, medium, campaign] = [p('utm_source'), p('utm_medium'), p('utm_campaign')]
    if (source) wire.utmSource = source
    if (medium) wire.utmMedium = medium
    if (campaign) wire.utmCampaign = campaign
    track(wire)
    flushEvents()
  } catch {
    /* telemetria nunca quebra a página */
  }
}

/** Busca: só a categoria inferida sai do aparelho — o texto digitado nunca. */
export const trackSearch = (text: string) => track({ action: 'search', category: classifyCategory(text) })

export const trackSimilar = (deal: Pick<PublicDeal, 'id'> & DealLike) => trackDeal('similar', deal)

/** Só para testes. */
export function __configureEvents(s: Sender | null) {
  sender = s ?? defaultSend
  buffer = []
}
export const __pending = () => buffer
