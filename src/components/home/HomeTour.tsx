import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { markHintSeen } from '../../lib/hint'
import { markOnboardingSeen } from '../../lib/onboarding'

const STEPS = [
  {
    title: 'Busque o que você quer',
    body: 'Toque na busca e digite um produto, uma marca ou quanto quer gastar. Ou escolha uma categoria e comece a passar as cartas.',
    selectors: ['[data-tour="search"]', 'input[aria-label="Buscar ofertas"]', 'input[aria-label="O que você está caçando?"]'],
    padding: 4,
    radius: 999,
  },
  {
    title: 'Segura ou passa',
    body: 'Arraste a carta para a direita para segurar a oferta. Para a esquerda, ela segue embora.',
    keyboardHint: ' No teclado, use as setas.',
    selectors: ['[data-tour="stack"]'],
    padding: 8,
    radius: 22,
  },
  {
    title: 'Na sua mão',
    body: 'Tudo o que você segura fica na Mão, aqui embaixo. De lá você compara e vai até a loja.',
    selectors: ['[data-tour="nav-hand"]', 'nav[aria-label="Navegação principal"]'],
    padding: 8,
    radius: 22,
  },
] as const

type Rect = { left: number; top: number; width: number; height: number; radius: number }

function roundedRectPath(rect: Rect) {
  const r = Math.min(rect.radius, rect.width / 2, rect.height / 2)
  const x = rect.left
  const y = rect.top
  const right = x + rect.width
  const bottom = y + rect.height
  return `M${x + r},${y}H${right - r}Q${right},${y} ${right},${y + r}V${bottom - r}Q${right},${bottom} ${right - r},${bottom}H${x + r}Q${x},${bottom} ${x},${bottom - r}V${y + r}Q${x},${y} ${x + r},${y}Z`
}

export function HomeTour({ onClose }: { onClose: (completed?: boolean) => void }) {
  const [step, setStep] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const primary = useRef<HTMLButtonElement>(null)

  const measure = useCallback(() => {
    const target = STEPS[step].selectors.map((selector) => document.querySelector<HTMLElement>(selector)).find((candidate) => {
      if (!candidate) return false
      const bounds = candidate.getBoundingClientRect()
      const viewport = window.visualViewport
      const width = viewport?.width ?? window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      return bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < height && bounds.right > 0 && bounds.left < width
    })
    if (!target) {
      setRect(null)
      setPosition(null)
      return
    }
    const bounds = target.getBoundingClientRect()
    const viewport = window.visualViewport
    const width = viewport?.width ?? window.innerWidth
    const height = viewport?.height ?? window.innerHeight
    const visible = bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < height && bounds.right > 0 && bounds.left < width
    if (!visible) {
      setRect(null)
      setPosition(null)
      return
    }
    const padding = STEPS[step].padding
    const next = {
      left: Math.max(8, bounds.left - padding),
      top: Math.max(8, bounds.top - padding),
      width: Math.min(width - 16, bounds.width + padding * 2),
      height: Math.min(height - 16, bounds.height + padding * 2),
      radius: STEPS[step].radius,
    }
    setRect(next)
    const card = dialog.current?.getBoundingClientRect()
    if (!card) return
    const margin = 8
    const gap = 20
    const safeTop = margin + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-top')) || 0)
    const maxTop = height - card.height - margin
    const clampTop = (value: number) => Math.max(safeTop, Math.min(maxTop, value))
    const clampLeft = (value: number) => Math.max(margin, Math.min(width - card.width - margin, value))
    const centeredLeft = clampLeft(bounds.left + bounds.width / 2 - card.width / 2)
    const midTop = clampTop(bounds.top + bounds.height / 2 - card.height / 2)
    const below = bounds.bottom + gap
    const above = bounds.top - card.height - gap
    const leftOf = bounds.left - card.width - gap
    const rightOf = bounds.right + gap
    let top: number
    let left: number
    if (below + card.height <= height - margin) {
      top = below
      left = centeredLeft
    } else if (above >= margin) {
      top = above
      left = centeredLeft
    } else if (leftOf >= margin) {
      top = midTop
      left = leftOf
    } else if (rightOf + card.width <= width - margin) {
      top = midTop
      left = rightOf
    } else {
      top = clampTop((height - card.height) / 2)
      left = centeredLeft
    }
    setPosition({ top, left })
  }, [step])

  useLayoutEffect(() => {
    measure()
    const viewport = window.visualViewport
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    viewport?.addEventListener('resize', measure)
    viewport?.addEventListener('scroll', measure)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      viewport?.removeEventListener('resize', measure)
      viewport?.removeEventListener('scroll', measure)
    }
  }, [measure])

  useEffect(() => {
    primary.current?.focus()
  }, [step])

  const close = useCallback((completed = false) => {
    markOnboardingSeen()
    if (completed) markHintSeen()
    onClose(completed)
  }, [onClose])

  useEffect(() => {
    const outside = (event: PointerEvent) => {
    if (event.target instanceof Element && STEPS[step].selectors.some((selector) => event.target instanceof Element && event.target.closest(selector))) {
        if (step === 0) return // a busca continua utilizável enquanto a pessoa digita
        if (step === 2) close() // seguir para a Mão encerra o guia antes da navegação
        return
      }
      if (dialog.current && !dialog.current.contains(event.target as Node)) close()
    }
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        setStep((current) => Math.max(0, Math.min(STEPS.length - 1, current + (event.key === 'ArrowRight' ? 1 : -1))))
        return
      }
      if (event.key !== 'Tab' || !dialog.current) return
      const controls = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled])')]
      const first = controls[0]
      const last = controls.at(-1)
      if (!dialog.current.contains(document.activeElement)) {
        event.preventDefault()
        primary.current?.focus()
        return
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', keys, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', keys, true)
    }
  }, [close, step])

  const current = STEPS[step]
  const hole = rect ? roundedRectPath(rect) : ''
  const fullPath = `M0,0H${window.innerWidth}V${window.innerHeight}H0Z${hole}`

  return (
    <>
      <svg aria-hidden className="pointer-events-none fixed inset-0 z-[70] h-full w-full" viewBox={`0 0 ${window.innerWidth} ${window.innerHeight}`} preserveAspectRatio="none">
        <path d={fullPath} fill="rgb(12 16 24 / 0.68)" fillRule="evenodd" />
      </svg>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-live="polite"
        aria-label={`Guia da Mão de Ofertas, passo ${step + 1} de 3: ${current.title}`}
        className="fixed z-[80] w-[min(28rem,calc(100vw-16px))] overflow-y-auto rounded-2xl border border-line bg-card p-5 text-ink shadow-card motion-reduce:animate-none"
        style={{ maxHeight: 'calc(100dvh - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))', ...(position ? { top: position.top, left: position.left } : { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }) }}
      >
        <div className="flex items-start justify-between gap-3">
          <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">{step + 1} de 3</span>
          <button type="button" aria-label="Pular o guia" onClick={() => close()} className="grid h-11 w-11 -mr-2 -mt-2 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-ink">×</button>
        </div>
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {STEPS.map((_, index) => <span key={index} className={`h-1.5 flex-1 rounded-full ${index <= step ? 'bg-ink' : 'bg-soft'}`} />)}
        </div>
        <h2 className="mt-4 text-lg font-semibold leading-tight">{current.title}</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          {current.body}
          {'keyboardHint' in current && current.keyboardHint ? (
            <span data-keyboard-hint className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline">{current.keyboardHint}</span>
          ) : null}
        </p>

        <div className="mt-5 flex items-center justify-between gap-2">
          {step === 0 ? (
            <button type="button" onClick={() => close()} className="min-h-11 rounded-full px-3 text-sm font-medium text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-ink">Pular</button>
          ) : (
            <button type="button" onClick={() => setStep((n) => Math.max(0, n - 1))} className="min-h-11 rounded-full px-3 text-sm font-medium text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-ink">Voltar</button>
          )}
          <button ref={primary} type="button" onClick={() => step === 2 ? close(true) : setStep((n) => n + 1)} className="min-h-11 rounded-full bg-ink px-5 text-sm font-semibold text-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
            {step === 2 ? 'Ver as ofertas' : 'Continuar'}
          </button>
        </div>
      </div>
    </>
  )
}
