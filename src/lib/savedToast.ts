import { FLICK_MAX_IDLE_MS } from './swipe'

export const SAVED_TOAST_MS = 4_000
const INTENT_PX = 8
const DISMISS_FRACTION = 0.35
const DISMISS_SPEED = 0.5
const MAX_TAP_MS = 500

export type ToastAxis = 'horizontal' | 'down' | 'blocked'

export function toastAxis(dx: number, dy: number): ToastAxis | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < INTENT_PX) return null
  if (Math.abs(dx) >= Math.abs(dy)) return 'horizontal'
  return dy > 0 ? 'down' : 'blocked'
}

export function toastDismissal(axis: ToastAxis | null, distance: number, speed: number, width: number, idleMs: number, cancelled: boolean) {
  if (!axis || axis === 'blocked' || cancelled || (axis === 'down' && distance <= 0)) return null
  const far = Math.abs(distance) >= width * DISMISS_FRACTION
  const fast = idleMs <= FLICK_MAX_IDLE_MS && Math.abs(distance) >= INTENT_PX
    && Math.abs(speed) >= DISMISS_SPEED && Math.sign(speed) === Math.sign(distance)
  if (!far && !fast) return null
  return axis === 'down' ? 'down' : distance < 0 ? 'left' : 'right'
}

export function toastRemaining(deadline: number, now: number) {
  return Math.max(0, deadline - now)
}

export function suppressToastClick(axis: ToastAxis | null, cancelled: boolean, heldMs: number) {
  return cancelled || axis !== null || heldMs >= MAX_TAP_MS
}
