/** Regras puras de confirmação do swipe (separadas do componente para serem testáveis). */

/** Fração da largura da carta que, ao ser ultrapassada, confirma o swipe. */
export const COMMIT_FRACTION = 0.3
/** Deslocamento mínimo (px) para um arremesso (flick) valer. */
export const FLICK_MIN_PX = 40
/** Velocidade mínima (px/ms) para um arremesso. */
export const FLICK_MIN_VX = 0.65
/** A última amostra de movimento precisa ser tão recente quanto isto; depois de uma pausa a velocidade já não vale. */
export const FLICK_MAX_IDLE_MS = 90

export type SwipeInput = {
  /** Deslocamento horizontal atual em px. */
  dx: number
  /** Velocidade suavizada da última amostra (px/ms). */
  vx: number
  /** Largura da carta em px. */
  width: number
  /** Tempo (ms) entre a última amostra de movimento e a soltura. */
  idleMs: number
}

/** `left`/`right` confirma o swipe; `null` volta a carta para o centro. */
export function swipeDecision({ dx, vx, width, idleMs }: SwipeInput): 'left' | 'right' | null {
  const dir = dx > 0 ? 'right' : 'left'
  if (Math.abs(dx) > width * COMMIT_FRACTION) return dir
  const fresh = idleMs <= FLICK_MAX_IDLE_MS
  const flick = fresh && Math.abs(dx) > FLICK_MIN_PX && Math.abs(vx) > FLICK_MIN_VX && Math.sign(vx) === Math.sign(dx)
  return flick ? dir : null
}

/** Deslocamento (px) a partir do qual o sinal de direção começa a aparecer (abaixo disso é ruído do dedo). */
export const CUE_FROM_PX = 16

export type SwipeCue = {
  /** 0..1 — opacidade do selo e da borda. Curva suave (smoothstep): nada de “piscar” num arremesso rápido. */
  p: number
  /** Passou do limiar: soltar agora confirma. */
  armed: boolean
}

/**
 * Sinal de direção durante o arrasto (ícone, não palavra): cresce suave entre `CUE_FROM_PX` e o limiar de confirmação
 * e "trava" (armed) ao cruzá-lo. Pura, para ser testável sem DOM.
 */
export function swipeCue(dx: number, width: number): SwipeCue {
  const ax = Math.abs(dx)
  const limit = Math.max(CUE_FROM_PX + 1, width * COMMIT_FRACTION)
  const t = Math.max(0, Math.min(1, (ax - CUE_FROM_PX) / (limit - CUE_FROM_PX)))
  return { p: t * t * (3 - 2 * t), armed: ax > width * COMMIT_FRACTION }
}
