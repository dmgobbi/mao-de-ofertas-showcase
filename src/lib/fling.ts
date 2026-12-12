/**
 * Saída da carta depois do arrasto: UMA animação, que nasce da posição e da velocidade do dedo.
 *
 * O voo antigo era uma transição CSS de duração fixa e curva ease-in, que parte de velocidade zero: a carta, que vinha a
 * ~3 px/ms, parava no ar por ~50 ms e só então acelerava (e na Home ainda era desmontada antes do fim). Aqui a curva é
 * ease-out com inclinação inicial conhecida (SLOPE) e a duração é calculada para a velocidade inicial da carta
 * igualar a do dedo; no fim a carta some (fade) em vez de ser cortada.
 */

export type FlingDir = 'left' | 'right'

/** Curva do voo (a mesma família que o Hold'em usa hoje). Inclinação inicial = y1 / x1. */
export const FLING_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
const SLOPE = 0.72 / 0.32
export const FLING_MIN_MS = 150
export const FLING_MAX_MS = 300
/** Sem velocidade (botão, tecla): duração fixa. */
export const FLING_REST_MS = 240
/** Inclinação final (graus) e queda (px): a carta "pende" e cai um pouco enquanto sai. */
export const FLING_TILT = 18
export const FLING_DROP = 22
/** Até onde a carta voa, em larguras da própria carta. */
export const FLING_REACH = 1.3

export type FlingPlan = { toX: number; dy: number; rot: number; duration: number }

/** `x`: deslocamento atual (px); `vx`: velocidade horizontal do dedo (px/ms, com sinal). Pura. */
export function flingPlan({ x, vx, dir, width }: { x: number; vx: number; dir: FlingDir; width: number }): FlingPlan {
  const sign = dir === 'right' ? 1 : -1
  const toX = sign * width * FLING_REACH
  const remaining = Math.max(24, (toX - x) * sign)
  const v = Math.max(0, vx * sign)
  const duration = v > 0.05 ? Math.min(FLING_MAX_MS, Math.max(FLING_MIN_MS, Math.round((SLOPE * remaining) / v))) : FLING_REST_MS
  return { toX, dy: FLING_DROP, rot: sign * FLING_TILT, duration }
}

/** Velocidade (px/ms) com que a carta começa o voo, dado o plano: o que a curva entrega no instante 0. */
export const initialSpeed = (plan: FlingPlan, x: number) => (SLOPE * Math.abs(plan.toX - x)) / plan.duration

type FlyOptions = {
  dir: FlingDir
  /** Velocidade do dedo ao soltar (px/ms). 0 = saiu do repouso (tecla, botão). */
  vx?: number
  /** Transform em que a carta foi solta (a mesma lista de funções do destino, para interpolar direto). */
  from?: string
  /** Funções extras no fim do transform (ex.: ` scale(1)`), iguais no início e no destino. */
  suffix?: string
  onDone: () => void
}

const read = (el: HTMLElement) => {
  try {
    const m = new DOMMatrix(getComputedStyle(el).transform)
    return { x: m.m41, y: m.m42 }
  } catch {
    return { x: 0, y: 0 }
  }
}

/**
 * Voa a carta para fora a partir de onde ela está. Devolve o cancelamento. `onDone` roda uma vez, no fim do voo.
 * Sem Web Animations (ambiente antigo/jsdom), cai numa transição CSS com a mesma curva e duração.
 */
export function flyOut(el: HTMLElement, { dir, vx = 0, from, suffix = '', onDone }: FlyOptions): () => void {
  const width = el.offsetWidth || 360
  const { x, y } = read(el)
  const plan = flingPlan({ x, vx, dir, width })
  const to = `translate3d(${plan.toX}px, ${y + plan.dy}px, 0) rotate(${plan.rot}deg)${suffix}`
  let finished = false
  const done = () => {
    if (finished) return
    finished = true
    onDone()
  }
  const safety = window.setTimeout(done, plan.duration + 160)

  if (typeof el.animate !== 'function') {
    el.style.transition = `transform ${plan.duration}ms ${FLING_EASING}, opacity ${Math.round(plan.duration * 0.8)}ms ease-out`
    el.style.transform = to
    el.style.opacity = '0'
    const t = window.setTimeout(done, plan.duration + 25)
    return () => {
      window.clearTimeout(t)
      window.clearTimeout(safety)
    }
  }

  const move = el.animate([{ transform: from ?? getComputedStyle(el).transform }, { transform: to }], { duration: plan.duration, easing: FLING_EASING, fill: 'forwards' })
  // A carta só some no último trecho: o voo é visto, não cortado.
  const fade = el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], { duration: plan.duration, easing: 'ease-in', fill: 'forwards' })
  void move.finished.then(done, () => undefined)
  return () => {
    window.clearTimeout(safety)
    move.cancel()
    fade.cancel()
  }
}
