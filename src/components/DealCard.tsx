import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { outboundHref, trackOutbound } from '../lib/clicks'
import { trackHistory } from '../lib/events'
import type { PublicDeal } from '../../shared/types'
import { displayTitle } from '../../shared/title'
import { ago, money, savedOf } from '../lib/format'
import { flyOut } from '../lib/fling'
import { COMMIT_FRACTION, FLICK_MAX_IDLE_MS, swipeCue, swipeDecision } from '../lib/swipe'
import { useCouponDeal } from '../lib/coupons'
import { CouponPriceLabel, OriginalPrice, SavedAmount, priceDisplay } from './DealPrice'
import { DealDetailsSheet } from './DealDetailsSheet'
import { PriceHistorySheet } from './PriceHistorySheet'
import { ProductPhoto } from './ProductPhoto'
import { CouponChip, Icon, OriginBadge, PriceBadge, PriceCondition, StoreBadge } from './ui'
import { PriceHistoryLine } from './PriceHistory'

/**
 * Foto: SEMPRE `contain` num palco branco — nunca corta tampa, base ou laterais do produto (garrafas altas,
 * TVs largas e airfryers quadradas). O respiro de cima deixa a faixa dos selos livre; o de baixo, o botão ↗.
 */
/**
 * Face da carta: foto em primeiro lugar, UM selo (desconto ou calor da comunidade) e uma hierarquia quieta —
 * loja, título, preço. Detalhes de segunda ordem ficam numa única linha de meta.
 */
export function CardFace({ deal: offer, holds, interactive = true }: { deal: PublicDeal; holds?: number; interactive?: boolean }) {
  const deal = useCouponDeal(offer)
  const { original, couponLabel, couponTone, badge } = priceDisplay(deal)
  const showCouponRow = !!couponLabel && !!(original || deal.couponCode)
  const saved = savedOf(deal)
  const when = ago(deal.postedAt)
  const title = displayTitle(deal.title)
  const [details, setDetails] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const openDetails = () => { if (interactive) setDetails(true) }
  const openHistory = () => { if (interactive) setHistoryOpen(true) }
  const StoreAction = interactive ? 'a' : 'span'
  return (
    <article className="relative isolate grid h-full grid-cols-1 grid-rows-[minmax(0,1fr)_auto_auto] [@media(min-width:640px)_and_(max-height:640px)]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] overflow-hidden rounded-2xl border border-line bg-card shadow-card">
      <div className="relative col-start-1 row-start-1 min-h-0 bg-white [@media(min-width:640px)_and_(max-height:640px)]:row-span-3">
        <ProductPhoto src={deal.imageUrl} alt={title} store={deal.store} sizes="(min-width: 64rem) 24rem, 90vw" padClassName="pl-3 pr-14 pb-14 pt-10" eager={interactive} trim className="select-none" />
        {interactive && (
          <div
            data-card-details
            onClick={openDetails}
            className="absolute inset-0 z-10 cursor-pointer"
          />
        )}
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5">
          {/* Origem primeiro (Catálogo / Na loja agora / Comunidade), desconto depois; o calor só aparece sem desconto. */}
          <OriginBadge deal={offer} withTemp={!badge} />
          <PriceBadge badge={badge} />
        </div>
      </div>
      <div className={`col-start-1 row-start-2 flex min-w-0 flex-col gap-1 p-4 [@media(min-width:640px)_and_(max-height:640px)]:col-start-2 [@media(min-width:640px)_and_(max-height:640px)]:row-span-2 [@media(min-width:640px)_and_(max-height:640px)]:row-start-1 [@media(min-width:640px)_and_(max-height:640px)]:justify-center${showCouponRow ? ' pb-0' : ''}`}>
        <div className="flex items-center gap-2 text-xs text-muted">
          <StoreBadge brand={deal.store.brand} name={deal.store.name} size={16} />
          <span className="truncate font-medium text-ink">{deal.store.name}</span>
          {when && <span className="shrink-0">· {when}</span>}
          {deal.freeShipping && <span className="shrink-0">· Frete grátis</span>}
          {typeof holds === 'number' && holds >= 2 && <span className="shrink-0">· {holds} seguraram</span>}
        </div>
        <h2 className={`${interactive ? '' : 'line-clamp-2 '}min-h-11 text-base font-semibold leading-snug tracking-tight`}>
          {interactive ? (
            <button
              type="button"
              data-card-details
              className="line-clamp-2 block min-h-11 w-full rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              onClick={openDetails}
            >
              {title}
            </button>
          ) : title}
        </h2>
        <div>
          <div
            {...(interactive ? { 'data-card-details': '', onClick: openDetails, className: 'cursor-pointer' } : {})}
          >
            {/* Uma linha só (quebra apenas em valores muito grandes): preço, preço antigo riscado e economia. */}
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0">
              <span data-card-price className="text-xl font-bold leading-6 tabular-nums tracking-[-0.03em]">{money(deal.price)}</span>
              <CouponPriceLabel label={couponLabel} tone={couponTone} />
              <OriginalPrice value={original} size="text-xs" compact />
              {saved > 0 ? <SavedAmount value={saved} className="text-[13px] font-semibold tabular-nums tracking-tight text-accent" /> : null}
            </div>
          </div>
          <PriceHistoryLine
            history={offer.priceHistory}
            interactive={interactive}
            onOpen={interactive ? () => { trackHistory(offer); openHistory() } : undefined}
          />
          <PriceCondition deal={deal} compact omitCoupon={!!couponLabel} />
        </div>
      </div>
      <StoreAction
        {...(interactive ? {
          'data-nodrag': '',
          href: outboundHref(deal, 'card'),
          onClick: () => trackOutbound(deal, 'card'),
          target: '_blank',
          rel: 'noopener noreferrer sponsored',
          'aria-label': `Ver na loja: ${deal.store.name}`,
          title: 'Ver na loja',
        } : { 'aria-hidden': true })}
        className="relative z-20 col-start-1 row-start-1 [@media(min-width:640px)_and_(max-height:640px)]:col-start-2 [@media(min-width:640px)_and_(max-height:640px)]:row-span-3 mr-3 mb-3 grid h-11 w-11 place-items-center self-end justify-self-end rounded-full border border-black/10 bg-white/90 text-neutral-900 shadow-sm backdrop-blur transition hover:bg-white active:scale-95"
      >
        <Icon.out className="h-5 w-5" />
      </StoreAction>
      {showCouponRow && (
        <div className="col-start-1 row-start-3 [@media(min-width:640px)_and_(max-height:640px)]:col-start-2 mx-4 mt-1 mb-2 flex flex-wrap items-center gap-x-2">
          <CouponChip code={deal.couponCode} className="relative z-20 ml-auto" />
        </div>
      )}
      {interactive && <DealDetailsSheet deal={offer} open={details} onClose={() => setDetails(false)} />}
      {interactive && <PriceHistorySheet deal={deal} history={offer.priceHistory} open={historyOpen} onClose={() => setHistoryOpen(false)} />}
    </article>
  )
}

/**
 * Selo de direção do swipe: só o ícone, igual ao botão do dock (segurar = círculo cheio ✓, passar = círculo vazado ✕).
 * Fica do lado de TRÁS do movimento (segurar → esquerda, passar → direita), que é o lado que continua visível na tela.
 */
export const SwipeBadge = forwardRef<HTMLDivElement, { hold: boolean; armed?: boolean; style?: React.CSSProperties }>(function SwipeBadge({ hold, armed, style }, ref) {
  return (
    <div ref={ref} aria-hidden data-armed={armed ? 'true' : undefined} className={`stamp ${hold ? 'stamp-hold left-4' : 'stamp-fold right-4'}`} style={style}>
      {hold ? <Icon.check className="h-[30px] w-[30px]" /> : <Icon.x className="h-[30px] w-[30px]" />}
    </div>
  )
})

export const SwipeEdge = forwardRef<HTMLDivElement, { hold: boolean; style?: React.CSSProperties }>(function SwipeEdge({ hold, style }, ref) {
  return <div ref={ref} aria-hidden className={`swipe-edge ${hold ? 'swipe-edge-hold' : 'swipe-edge-fold'}`} style={style} />
})

/**
 * Carta “fantasma” que sai da mesa: nasce na posição exata em que o gesto largou a carta e voa a partir dali, com a
 * velocidade do dedo (`vx`), e vai sumindo no fim (ver `flyOut`). O estado (carrinho, fila) já mudou — esta carta é só movimento.
 */
export function ExitGhost({ deal, holds, dir, from, vx = 0, onDone }: { deal: PublicDeal; holds?: number; dir: 'left' | 'right'; from: string; vx?: number; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  useLayoutEffect(() => {
    const el = ref.current
    return el ? flyOut(el, { dir, vx, from, onDone: () => done.current() }) : undefined
  }, [dir, vx, from])
  const hold = dir === 'right'
  return (
    <div ref={ref} data-card-exit-ghost aria-hidden inert className="pointer-events-none absolute inset-0 z-20 will-change-transform" style={{ transform: from, transformOrigin: '50% 100%' }}>
      <CardFace deal={deal} holds={holds} interactive={false} />
      <SwipeEdge hold={hold} style={{ opacity: 1 }} />
      <SwipeBadge hold={hold} armed style={{ opacity: 1, transform: 'scale(1)' }} />
    </div>
  )
}

export type StackHandle = { fling: (dir: 'left' | 'right') => void }

type Props = {
  deal: PublicDeal
  holds?: number
  /** 0 = carta do topo (arrastável); 1 e 2 = cartas espiando atrás. */
  index: number
  /**
   * Chamado NA HORA em que o gesto confirma (toque, tecla ou arrasto): o estado (carrinho, fila) muda de forma
   * síncrona e a saída animada fica por conta do ExitGhost. `from` é o transform em que a carta foi largada.
   */
  onCommit: (dir: 'left' | 'right', from: string, vx: number) => void
}

const PEEK = [
  'translate3d(0,0,0) scale(1) rotate(0deg)',
  'translate3d(0,10px,0) scale(0.96) rotate(-1.6deg)',
  'translate3d(0,18px,0) scale(0.92) rotate(1.4deg)',
]

/** Movimento mínimo (px) para decidir a intenção do gesto (horizontal = arrastar, vertical = rolar a página). */
const INTENT_PX = 8
const TAP_MAX_MS = 500
/** Inclinação máxima (graus) e quanto do deslocamento a produz: a carta “pende” proporcionalmente ao arrasto. */
const MAX_TILT = 15
const TILT_PER_WIDTH = 20

type Drag = {
  id: number; x: number; y: number; startedAt: number; dx: number; lx: number; lt: number; vx: number
  intent: 'pending' | 'swipe' | 'scroll'; armed: boolean; capture: Element | null
}

/**
 * Carta da pilha com física de arrasto (Pointer Events), sem biblioteca.
 * - O mouse começa capturado no alvo original para acompanhar a borda sem mudar o alvo do clique.
 * - O toque só passa para a carta depois do limiar horizontal. Toques verticais deixam a página rolar.
 * - A inclinação acompanha o deslocamento; um selo com ícone (✓ / ✕) e a borda da carta acendem com a distância.
 * - Soltou abaixo do limiar: volta com a curva compartilhada. Passou (ou arremesso): confirma na hora.
 */
export const StackCard = forwardRef<StackHandle, Props>(function StackCard({ deal, holds, index, onCommit }, ref) {
  const el = useRef<HTMLDivElement>(null)
  const stampR = useRef<HTMLDivElement>(null)
  const stampL = useRef<HTMLDivElement>(null)
  const edgeR = useRef<HTMLDivElement>(null)
  const edgeL = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const validTap = useRef(false)
  const blockedClickFrame = useRef<number | null>(null)
  const committed = useRef(false)
  const commitRef = useRef(onCommit)
  useEffect(() => {
    commitRef.current = onCommit
  })

  function cue(badge: HTMLDivElement | null, edge: HTMLDivElement | null, p: number, armed: boolean, mode: 'drag' | 'spring') {
    // Soltou sem confirmar: o sinal some com a mesma curva da volta da carta (nada de corte seco).
    const fade = mode === 'drag' ? 'none' : 'opacity 200ms var(--ease), transform 200ms var(--ease)'
    if (badge) {
      badge.style.transition = fade
      badge.style.opacity = String(p)
      badge.style.transform = `scale(${armed ? 1.08 : 0.6 + 0.4 * p})`
      if (armed) badge.dataset.armed = 'true'
      else delete badge.dataset.armed
    }
    if (edge) {
      edge.style.transition = fade
      edge.style.opacity = String(p * 0.9)
    }
  }

  function paint(dx: number, dy: number, mode: 'drag' | 'spring') {
    const n = el.current
    if (!n) return
    const w = n.offsetWidth || 360
    const tilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, (dx / w) * TILT_PER_WIDTH))
    n.style.transition = mode === 'drag' ? 'none' : 'transform 320ms var(--ease)'
    n.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${tilt}deg)`
    const { p, armed } = swipeCue(dx, w)
    cue(stampR.current, edgeR.current, dx > 0 ? p : 0, dx > 0 && armed, mode)
    cue(stampL.current, edgeL.current, dx < 0 ? p : 0, dx < 0 && armed, mode)
  }

  function commit(dir: 'left' | 'right', vx = 0) {
    if (committed.current) return
    committed.current = true
    commitRef.current(dir, el.current?.style.transform || PEEK[0], vx)
  }

  useImperativeHandle(ref, () => ({ fling: (d) => commit(d) }))

  function blockPointerClick() {
    if (blockedClickFrame.current !== null) cancelAnimationFrame(blockedClickFrame.current)
    blockedClickFrame.current = requestAnimationFrame(() => { blockedClickFrame.current = null })
  }

  function down(e: React.PointerEvent) {
    if (index !== 0 || committed.current || drag.current || e.button !== 0 || e.isPrimary === false) return
    if (e.target instanceof Element && e.target.closest('[data-nodrag]')) return
    validTap.current = false
    const now = performance.now()
    const capture = e.pointerType === 'mouse' && e.target instanceof Element ? e.target : null
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, startedAt: e.timeStamp, dx: 0, lx: e.clientX, lt: now, vx: 0, intent: 'pending', armed: false, capture }
    capture?.setPointerCapture(e.pointerId)
  }

  function move(e: React.PointerEvent) {
    const d = drag.current
    if (!d || e.pointerId !== d.id || d.intent === 'scroll') return
    const now = performance.now()
    if (d.intent === 'pending') {
      const ax = Math.abs(e.clientX - d.x)
      const ay = Math.abs(e.clientY - d.y)
      if (Math.hypot(ax, ay) < INTENT_PX) return
      if (e.pointerType !== 'mouse' && ax <= ay * 1.2) {
        d.intent = 'scroll'
        return
      }
      d.intent = 'swipe'
      if (e.pointerType !== 'mouse') {
        d.x = d.lx = e.clientX
        d.y = e.clientY
        d.lt = now
      }
      if (el.current) {
        el.current.dataset.dragging = 'true'
        el.current.setPointerCapture(e.pointerId)
        d.capture = el.current
      }
    }
    d.dx = e.clientX - d.x
    d.vx = 0.6 * ((e.clientX - d.lx) / Math.max(1, now - d.lt)) + 0.4 * d.vx
    d.lx = e.clientX
    d.lt = now
    const w = el.current?.offsetWidth ?? 360
    const armed = Math.abs(d.dx) > w * COMMIT_FRACTION
    if (armed && !d.armed) navigator.vibrate?.(8) // “estalo” ao cruzar o limiar
    d.armed = armed
    paint(d.dx, (e.clientY - d.y) * 0.25, 'drag')
  }

  function release(d: Drag) {
    drag.current = null
    if (el.current) delete el.current.dataset.dragging
    if (d.capture?.hasPointerCapture(d.id)) d.capture.releasePointerCapture(d.id)
  }

  function up(e: React.PointerEvent) {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    release(d)
    validTap.current = d.intent === 'pending' && e.timeStamp - d.startedAt < TAP_MAX_MS
      && Math.hypot(e.clientX - d.x, e.clientY - d.y) < INTENT_PX
      && (e.pointerType !== 'mouse' || d.capture?.contains(e.currentTarget.ownerDocument.elementFromPoint(e.clientX, e.clientY)) === true)
    if (!validTap.current) blockPointerClick()
    if (d.intent !== 'swipe') return
    const idleMs = performance.now() - d.lt
    const dir = swipeDecision({ dx: d.dx, vx: d.vx, width: el.current?.offsetWidth ?? 360, idleMs })
    // A velocidade só vale se o dedo ainda estava em movimento ao soltar; depois de uma pausa o voo parte do repouso.
    if (dir) commit(dir, idleMs <= FLICK_MAX_IDLE_MS ? d.vx : 0)
    else paint(0, 0, 'spring')
  }

  function cancel(e?: React.PointerEvent) {
    const d = drag.current
    if (!d || (e && e.pointerId !== d.id)) return
    release(d)
    blockPointerClick()
    if (d.intent === 'swipe') paint(0, 0, 'spring')
  }

  useEffect(() => {
    if (index !== 0) return
    const blur = () => cancel()
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('blur', blur)
      if (drag.current) release(drag.current)
      if (blockedClickFrame.current !== null) {
        cancelAnimationFrame(blockedClickFrame.current)
        blockedClickFrame.current = null
      }
    }
  }, [index])

  function clickCapture(e: React.MouseEvent) {
    const details = e.target instanceof Element && e.target.closest('[data-card-details]')
    const blockPointer = e.detail > 0 && (blockedClickFrame.current !== null || (details && !validTap.current))
    if (e.detail > 0) validTap.current = false
    if (index === 0 && !committed.current && !blockPointer) return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      ref={el}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onPointerLeave={(e) => { if (e.pointerType !== 'mouse' && drag.current?.intent !== 'swipe') cancel(e) }}
      onLostPointerCapture={(e) => { if (e.target === drag.current?.capture) cancel(e) }}
      onClickCapture={clickCapture}
      aria-hidden={index !== 0}
      inert={index !== 0}
      className={`anim-deal-in absolute inset-0 touch-pan-y touch-pinch-zoom select-none will-change-transform${index !== 0 ? ' [&>article>span]:hidden' : ''}`}
      style={{
        transform: PEEK[Math.min(index, 2)],
        transformOrigin: '50% 100%',
        transition: 'transform 360ms var(--ease)',
        zIndex: 10 - index,
        pointerEvents: index === 0 ? 'auto' : 'none',
      }}
    >
      <CardFace deal={deal} holds={holds} interactive={index === 0} />
      {index === 0 && (
        <>
          <SwipeEdge ref={edgeR} hold />
          <SwipeEdge ref={edgeL} hold={false} />
          <SwipeBadge ref={stampR} hold />
          <SwipeBadge ref={stampL} hold={false} />
        </>
      )}
    </div>
  )
})
