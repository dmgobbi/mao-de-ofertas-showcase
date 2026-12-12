import { useEffect, useRef, type PointerEvent } from 'react'
import { SAVED_TOAST_MS, suppressToastClick, toastAxis, toastDismissal, toastRemaining, type ToastAxis } from '../lib/savedToast'
import { reducedMotion } from '../lib/theme'
import { Icon } from './ui'
import { plural } from '../lib/format'

type Gesture = {
  id: number
  startX: number
  startY: number
  startTime: number
  time: number
  axis: ToastAxis | null
  distance: number
  speed: number
}

function followPointer(drag: Gesture, event: PointerEvent<HTMLDivElement>) {
  const dx = event.clientX - drag.startX
  const dy = event.clientY - drag.startY
  drag.axis ??= toastAxis(dx, dy)
  if (!drag.axis || drag.axis === 'blocked') return
  const distance = drag.axis === 'down' ? Math.max(0, dy) : dx
  if (distance !== drag.distance) {
    drag.speed = (distance - drag.distance) / Math.max(1, event.timeStamp - drag.time)
    drag.distance = distance
    drag.time = event.timeStamp
  }
  const { style } = event.currentTarget
  style.transition = 'none'
  style.transform = `translate3d(${drag.axis === 'horizontal' ? distance : 0}px, ${drag.axis === 'down' ? distance : 0}px, 0)`
}

const EXIT_MS = 180

/** O que o aviso confirma: segurar (salvo no carrinho) ou passar (só na grade, onde a peça some da lista). */
export type NoticeKind = 'held' | 'passed'

type Props = {
  kind?: NoticeKind
  count: number
  onOpen: () => void
  onUndo: () => void
  onDismiss: () => void
}

/**
 * Aviso único da Mesa e da grade. Vive numa faixa reservada (`NoticeLane` no Deck) entre o conteúdo e as ações:
 * não cobre foto, título, preço, a dock nem a barra inferior, e nada se move quando ele surge ou some.
 * Um novo `stamp` substitui o aviso anterior (nunca empilha) e reinicia o prazo.
 */
export function SavedToast({ stamp, ...props }: Props & { stamp: number }) {
  return (
    <div role="status" aria-live="polite" className="pointer-events-none absolute inset-0 z-30 grid place-items-center overflow-x-clip px-4">
      {stamp > 0 && <SavedToastNotice key={stamp} {...props} />}
    </div>
  )
}

function SavedToastNotice({ kind = 'held', count, onOpen, onUndo, onDismiss }: Props) {
  const notice = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const remaining = useRef(SAVED_TOAST_MS)
  const deadline = useRef(0)
  const previousFocus = useRef<HTMLElement | null>(null)
  const suppressClick = useRef(false)
  const exiting = useRef(false)

  const stopTimer = () => {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  const resume = () => {
    if (notice.current?.querySelector(':focus-visible') || gesture.current || exiting.current || timer.current !== undefined) return
    deadline.current = performance.now() + remaining.current
    timer.current = setTimeout(onDismiss, remaining.current)
  }
  const pause = () => {
    if (timer.current === undefined || exiting.current) return
    remaining.current = toastRemaining(deadline.current, performance.now())
    stopTimer()
  }
  useEffect(() => {
    resume()
    return stopTimer
  }, [onDismiss])

  function restoreFocus() {
    if (notice.current?.contains(document.activeElement) && previousFocus.current?.isConnected) {
      previousFocus.current.focus({ preventScroll: true })
    }
  }

  function dismiss() {
    exiting.current = true
    stopTimer()
    restoreFocus()
    onDismiss()
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current || exiting.current) return
    suppressClick.current = false
    gesture.current = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY, startTime: event.timeStamp,
      time: event.timeStamp, axis: null, distance: 0, speed: 0,
    }
    pause()
    const target = event.target
    if (target instanceof Element) target.setPointerCapture?.(event.pointerId)
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current
    if (!drag || drag.id !== event.pointerId) return
    followPointer(drag, event)
  }

  function finishPointer(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const drag = gesture.current
    if (!drag || drag.id !== event.pointerId) return
    gesture.current = null
    if (!cancelled) followPointer(drag, event)
    suppressClick.current = suppressToastClick(drag.axis, cancelled, event.timeStamp - drag.startTime)
    const element = event.currentTarget
    const { style, offsetWidth } = element
    const direction = toastDismissal(drag.axis, drag.distance, drag.speed, offsetWidth, event.timeStamp - drag.time, cancelled)
    const still = reducedMotion()
    if (!direction) {
      style.transition = still ? 'none' : `transform ${EXIT_MS}ms var(--ease)`
      style.transform = ''
      resume()
      return
    }
    if (still) return dismiss()
    exiting.current = true
    restoreFocus()
    element.inert = true
    style.pointerEvents = 'none'
    style.transition = `transform ${EXIT_MS}ms var(--ease-exit), opacity ${EXIT_MS}ms var(--ease-exit)`
    style.transform = direction === 'down' ? 'translateY(100vh)' : `translateX(${direction === 'left' ? '-' : ''}100vw)`
    style.opacity = '0'
    timer.current = setTimeout(dismiss, EXIT_MS)
  }

  return (
    <div
      ref={notice}
      data-saved-toast
      data-notice-kind={kind}
      className="pointer-events-auto flex w-fit max-w-full touch-none select-none items-center rounded-full border border-line bg-soft px-1 text-[13px] font-medium text-ink shadow-sm"
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          previousFocus.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null
        }
        if (event.target.matches(':focus-visible')) pause()
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        resume()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || exiting.current) return
        event.stopPropagation()
        event.preventDefault()
        dismiss()
      }}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={(event) => finishPointer(event)}
      onPointerCancel={(event) => finishPointer(event, true)}
      onLostPointerCapture={(event) => finishPointer(event, true)}
      onClickCapture={(event) => {
        if (!exiting.current && (event.detail === 0 || !suppressClick.current)) return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {kind === 'held' ? (
        <button type="button" onClick={onOpen} aria-label={`Abrir sua mão, ${plural(count, 'oferta', 'ofertas')}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full pl-3 pr-2 text-left">
          <Icon.check className="h-4 w-4 shrink-0" /> <span>Na sua mão</span>
        </button>
      ) : (
        // Passar não abre nada: o texto é só a confirmação, e a área continua arrastável para dispensar.
        <span className="flex min-h-11 min-w-0 flex-1 items-center gap-2 pl-3 pr-2">
          <Icon.x className="h-4 w-4 shrink-0" /> <span>Oferta passada</span>
        </span>
      )}
      <button type="button" onClick={() => { restoreFocus(); onUndo() }} className="min-h-11 shrink-0 rounded-full px-3 font-semibold underline underline-offset-4">
        Desfazer
      </button>
    </div>
  )
}
