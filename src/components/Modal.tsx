import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './ui'

/**
 * Folha modal do Hold'em: no celular sobe do rodapé, no desktop fica centralizada. Esc ou toque fora fecham;
 * o foco entra na folha e volta para quem abriu.
 */
export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    panel.current?.querySelector<HTMLElement>('button, input, a')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null
  // Portal: dentro da carta (transform/perspective) o `fixed` prende a folha à caixa da carta e o X sai da tela.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button type="button" aria-label="Fechar" tabIndex={-1} onClick={onClose} className="anim-fade absolute inset-0 cursor-default bg-black/40 backdrop-blur-sm" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="anim-slide-up relative m-3 mb-[max(0.75rem,env(safe-area-inset-bottom))] max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-line bg-card p-5 shadow-card"
      >
        <button type="button" onClick={onClose} aria-label="Fechar" className="absolute right-2 top-2 grid h-12 w-12 place-items-center rounded-full text-muted transition hover:text-ink active:scale-95">
          <Icon.x className="h-4 w-4" />
        </button>
        {children}
      </div>
    </div>,
    document.body,
  )
}
