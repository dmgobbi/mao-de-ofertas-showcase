import { useEffect, useRef, useState } from 'react'
import { outboundHref, trackOutbound } from '../lib/clicks'
import { displayTitle } from '../../shared/title'
import type { PackItem } from '../../shared/types'
import { money, savedOf } from '../lib/format'
import { hand } from '../lib/hand'
import {
  CART_INTENT_PX,
  cartSwipeDecision,
  cartUnderlay,
  clampCartDx,
  lockCartAxis,
  type CartSwipeDir,
} from '../lib/cartSwipe'
import { useCouponDeal } from '../lib/coupons'
import { reducedMotion } from '../lib/theme'
import { CouponPriceLabel, OriginalPrice, SavedAmount, priceDisplay } from './DealPrice'
import { CouponChip, Icon, originTag, PriceBadge, PriceCondition, StoreBadge } from './ui'
import { ProductPhoto } from './ProductPhoto'

type Drag = {
  id: number
  x: number
  y: number
  dx: number
  lx: number
  lt: number
  vx: number
  axis: 'h' | 'v' | null
}

const CART_SLIDE_MS = 180
const AT_REST = { phase: 'rest', dx: 0 } as const
type SwipeMotion =
  | typeof AT_REST
  | { phase: 'drag'; dx: number }
  | { phase: 'return'; dx: 0; from: number }
  | { phase: 'commit'; dx: number; dir: CartSwipeDir }

/**
 * Item do carrinho com gesto estilo Hold'em:
 * arrastar para a esquerda revela “Remover”; para a direita, “Comprado” / “Voltar”.
 * O eixo trava depois de ~10px para não roubar a rolagem vertical.
 */
export function CartItemRow({
  item,
  showStore,
  onRemove,
}: {
  item: PackItem
  showStore?: boolean
  /** Chamado no lugar de `hand.remove` para o toast de desfazer poder restaurar o item. */
  onRemove: (item: PackItem) => void
}) {
  const { qty, bought } = item
  const d = useCouponDeal(item.deal)
  const { original, couponLabel, couponTone, badge } = priceDisplay(d)
  const saved = savedOf(d) * qty
  const origin = originTag(item.deal)
  const face = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [motion, setMotion] = useState<SwipeMotion>(AT_REST)
  const committed = useRef(false)
  const side = cartUnderlay({
    dx: motion.phase === 'return' ? motion.from : motion.dx,
    committed: motion.phase === 'commit' ? motion.dir : undefined,
  })
  const animated = motion.phase === 'return' || motion.phase === 'commit'

  function settleReturn() {
    setMotion((current) => current === motion ? AT_REST : current)
  }

  useEffect(() => {
    if (motion.phase !== 'return') return
    // Se o navegador omitir transitionend, a camada também termina quando a transição já teve tempo de acabar.
    const timer = window.setTimeout(settleReturn, CART_SLIDE_MS * 2)
    return () => window.clearTimeout(timer)
  }, [motion])

  function releasePointer(id: number) {
    const n = face.current
    if (n?.hasPointerCapture(id)) n.releasePointerCapture(id)
  }

  function down(e: React.PointerEvent) {
    if (committed.current || drag.current) return
    if ((e.target as HTMLElement).closest('[data-nodrag]')) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      lx: e.clientX,
      lt: performance.now(),
      vx: 0,
      axis: null,
    }
  }

  function move(e: React.PointerEvent) {
    const s = drag.current
    if (!s || e.pointerId !== s.id || committed.current) return
    const ax = Math.abs(e.clientX - s.x)
    const ay = Math.abs(e.clientY - s.y)
    if (!s.axis) {
      const axis = lockCartAxis(ax, ay, CART_INTENT_PX)
      if (!axis) return
      if (axis === 'v') {
        drag.current = null
        return
      }
      s.axis = 'h'
      s.x = s.lx = e.clientX
      s.y = e.clientY
      s.lt = performance.now()
      face.current?.setPointerCapture(e.pointerId)
    }
    const now = performance.now()
    s.dx = clampCartDx(e.clientX - s.x)
    s.vx = 0.6 * ((e.clientX - s.lx) / Math.max(1, now - s.lt)) + 0.4 * s.vx
    s.lx = e.clientX
    s.lt = now
    setMotion({ phase: 'drag', dx: s.dx })
  }

  function finish(e: React.PointerEvent, cancelled: boolean) {
    const s = drag.current
    if (!s || e.pointerId !== s.id) return
    drag.current = null
    releasePointer(e.pointerId)
    if (s.axis !== 'h' || committed.current) return
    const dir = cancelled ? null : cartSwipeDecision({ dx: s.dx, vx: s.vx, idleMs: performance.now() - s.lt })
    if (!dir) {
      setMotion(s.dx === 0 || reducedMotion() ? AT_REST : { phase: 'return', dx: 0, from: s.dx })
      return
    }
    commit(dir)
  }

  function commit(dir: CartSwipeDir) {
    if (committed.current) return
    committed.current = true
    const apply = () => {
      if (dir === 'left') onRemove(item)
      else hand.setBought(d.id, !bought)
    }
    if (reducedMotion()) {
      setMotion(AT_REST)
      apply()
      return
    }
    const width = face.current?.offsetWidth ?? 360
    setMotion({ phase: 'commit', dx: dir === 'left' ? -width : width, dir })
    window.setTimeout(apply, CART_SLIDE_MS)
  }

  return (
    <li className="relative overflow-hidden" data-cart-item={d.id} data-side={side ?? 'none'}>
      {side && (
        <div
          aria-hidden
          data-cart-underlay={side}
          className={`pointer-events-none absolute inset-0 flex items-center text-sm font-semibold tracking-wide text-white ${side === 'buy' ? 'justify-start bg-emerald-600 pl-5' : 'justify-end bg-red-600 pr-5'}`}
        >
          {side === 'buy' ? (bought ? 'Voltar' : 'Comprado') : 'Remover'}
        </div>
      )}
      <div
        ref={face}
        data-cart-face
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onPointerLeave={(e) => { if (!drag.current?.axis) finish(e, true) }}
        onLostPointerCapture={(e) => { if (e.target === e.currentTarget) finish(e, true) }}
        onTransitionEnd={(e) => {
          if (motion.phase === 'return' && e.target === e.currentTarget && e.propertyName === 'transform') settleReturn()
        }}
        className="relative bg-card touch-pan-y select-none will-change-transform"
        style={{
          transform: `translate3d(${motion.dx}px, 0, 0)`,
          transition: animated ? `transform ${CART_SLIDE_MS}ms var(--ease)` : 'none',
        }}
      >
        <div className="p-4">
          <div className="flex gap-3">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-line bg-white">
              <ProductPhoto src={d.imageUrl} alt="" store={d.store} fallbackSize={28} sizes="5rem" padClassName="p-1.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  {(showStore || origin) && (
                    <div className="mb-0.5 flex min-w-0 items-center gap-2 text-xs text-muted">
                      {showStore && <><StoreBadge brand={d.store.brand} name={d.store.name} size={14} /><span className="min-w-0 truncate">{d.store.name}</span></>}
                      {origin && <span data-origin-tag className="shrink-0">{showStore ? '· ' : ''}{origin}</span>}
                    </div>
                  )}
                  <h3 className="line-clamp-2 text-sm font-medium leading-snug">{displayTitle(d.title)}</h3>
                </div>
                <button
                  type="button"
                  data-nodrag
                  aria-label="Remover"
                  onClick={() => onRemove(item)}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted transition hover:bg-soft hover:text-ink"
                >
                  <Icon.trash className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-mono text-sm font-semibold leading-none">{money(d.price * qty)}</span>
                {badge?.kind !== 'amount' && <CouponPriceLabel label={couponLabel} tone={couponTone} />}
                <PriceBadge badge={badge} compact />
                {qty > 1 && <span className="font-mono text-xs text-muted">{qty} × {money(d.price)}</span>}
                <OriginalPrice value={original} />
                {saved > 0 && <SavedAmount value={saved} className="text-sm font-semibold tabular-nums tracking-tight text-accent" />}
              </div>
              <PriceCondition deal={d} omitCoupon={!!couponLabel} />
              {/* Cupom à mão na hora de ir para a loja: 1 toque copia. */}
              {couponLabel && d.couponCode && (
                <div className="flex flex-wrap items-center gap-x-2">
                  <CouponChip code={d.couponCode} className="-my-1.5" />
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex shrink-0 items-center gap-2">
              <div className="flex h-9 items-center rounded-full border border-line" role="group" aria-label="Quantidade">
                <button type="button" data-nodrag aria-label="Diminuir quantidade" onClick={() => hand.setQty(d.id, qty - 1)} className="grid h-9 w-8 place-items-center text-lg leading-none">−</button>
                <span className="w-5 text-center font-mono text-sm leading-none" aria-live="polite">{qty}</span>
                <button type="button" data-nodrag aria-label="Aumentar quantidade" onClick={() => hand.setQty(d.id, qty + 1)} className="grid h-9 w-8 place-items-center text-lg leading-none">+</button>
              </div>
              <button
                type="button"
                data-nodrag
                aria-label={bought ? 'Voltar para comprar' : 'Marcar como comprado'}
                aria-pressed={bought}
                onClick={() => hand.setBought(d.id, !bought)}
                className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border transition ${bought ? 'border-ink bg-ink text-bg' : 'border-line text-muted hover:border-ink hover:text-ink'}`}
              >
                <Icon.check className="h-4 w-4" />
              </button>
            </div>
            <a
              href={outboundHref(d, 'cart')}
              onClick={() => trackOutbound(d, 'cart')}
              target="_blank"
              rel="noopener noreferrer sponsored"
              data-nodrag
              className="flex h-11 min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full bg-ink px-3.5 text-[13px] font-semibold leading-none text-bg transition active:scale-95"
            >
              Ir para a loja <Icon.out className="ml-1 h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </li>
  )
}

