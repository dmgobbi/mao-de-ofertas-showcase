/** Regras puras do swipe nos itens do carrinho (separadas do componente para serem testáveis). */

/** Deslocamento horizontal (px) que, ao ser ultrapassado, confirma o gesto. */
export const CART_COMMIT_PX = 90
/** Movimento mínimo (px) para travar o eixo (horizontal vs. vertical). */
export const CART_INTENT_PX = 10
/** Deslocamento mínimo (px) para um arremesso (flick) valer. */
export const CART_FLICK_MIN_PX = 40
/** Velocidade mínima (px/ms) para um arremesso. */
export const CART_FLICK_MIN_VX = 0.65
/** A última amostra precisa ser tão recente quanto isto; depois de uma pausa a velocidade já não vale. */
export const CART_FLICK_MAX_IDLE_MS = 90
/** Quão longe o cartão pode acompanhar o dedo, em px (evita voar para fora da tela). */
export const CART_DRAG_MAX_PX = 160

export type CartSwipeDir = 'left' | 'right'

export function cartUnderlay({ dx, committed }: { dx: number; committed?: CartSwipeDir }): 'buy' | 'remove' | null {
  if (committed) return committed === 'right' ? 'buy' : 'remove'
  if (dx > 0) return 'buy'
  if (dx < 0) return 'remove'
  return null
}

export type CartSwipeInput = {
  /** Deslocamento horizontal atual em px (positivo = direita). */
  dx: number
  /** Velocidade suavizada da última amostra (px/ms). */
  vx: number
  /** Tempo (ms) entre a última amostra de movimento e a soltura. */
  idleMs: number
}

/**
 * Trava o eixo depois de ~10px: horizontal inicia o swipe; vertical deixa a lista rolar.
 * `null` = ainda não deu para decidir.
 */
export function lockCartAxis(ax: number, ay: number, intentPx = CART_INTENT_PX): 'h' | 'v' | null {
  if (ax < intentPx && ay < intentPx) return null
  return ax > ay ? 'h' : 'v'
}

/** `left`/`right` confirma o swipe; `null` volta o cartão para o centro. */
export function cartSwipeDecision({ dx, vx, idleMs }: CartSwipeInput): CartSwipeDir | null {
  const dir: CartSwipeDir = dx > 0 ? 'right' : 'left'
  if (Math.abs(dx) >= CART_COMMIT_PX) return dir
  const fresh = idleMs <= CART_FLICK_MAX_IDLE_MS
  const flick =
    fresh && Math.abs(dx) >= CART_FLICK_MIN_PX && Math.abs(vx) >= CART_FLICK_MIN_VX && Math.sign(vx) === Math.sign(dx)
  return flick ? dir : null
}

export function clampCartDx(dx: number, max = CART_DRAG_MAX_PX): number {
  return Math.max(-max, Math.min(max, dx))
}
