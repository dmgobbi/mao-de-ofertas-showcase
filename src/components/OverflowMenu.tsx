import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { Icon } from './ui'

const ITEM_CLASS = 'flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition hover:bg-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink'

type MenuEntry = { label: string; icon?: React.ReactNode }
type MenuAction = MenuEntry & { onSelect: () => void }
export type MenuLink = MenuEntry & { href: string; description?: string; onSelect?: () => void }
export type MenuItem = MenuLink | (MenuAction & { checked?: boolean })

function isPlainLinkClick(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

export function followMenuLink(event: MouseEvent<HTMLAnchorElement>, onSelect?: () => void) {
  if (!onSelect || !isPlainLinkClick(event)) return
  event.preventDefault()
  onSelect()
}

/**
 * Menu “⋯” compacto da barra de topo: agrupa as ações secundárias para a barra caber em 3 controles.
 * É um painel de links e botões (Tab percorre, Esc fecha e devolve o foco ao botão que o abriu) — sem fingir o
 * padrão ARIA `menu`, que exigiria navegação por setas. `onOpenChange` avisa quem escuta atalhos globais.
 */
export function OverflowMenu({ items, onOpenChange, alignPanelToContainer = false }: {
  items: MenuItem[]
  onOpenChange?: (open: boolean) => void
  alignPanelToContainer?: boolean
}) {
  const [open, setOpenState] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const notify = useRef(onOpenChange)
  useEffect(() => {
    notify.current = onOpenChange
  })

  const setOpen = (next: boolean, restoreFocus = false) => {
    setOpenState(next)
    notify.current?.(next)
    if (!next && restoreFocus) opener.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLElement>('a, button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false, true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Se o menu sumir com a tela aberta (ex.: troca de aba), o Deck não pode ficar achando que ele está aberto.
  useEffect(() => () => notify.current?.(false), [])

  return (
    <div
      className={alignPanelToContainer ? 'shrink-0' : 'relative shrink-0'}
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={opener}
        type="button"
        onClick={() => setOpen(!open, true)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label="Mais opções"
        className="grid h-11 w-11 place-items-center rounded-full transition hover:bg-soft active:scale-95"
      >
        <Icon.more />
      </button>
      {open && (
        <>
          <button type="button" aria-label="Fechar opções" tabIndex={-1} onClick={() => setOpen(false, true)} className="fixed inset-0 z-30 cursor-default" />
          <div
            ref={panel}
            id={panelId}
            role="group"
            aria-label="Mais opções"
            className={`anim-fade absolute top-14 z-40 max-h-[calc(100dvh-4rem)] w-60 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-line bg-card p-1 shadow-card ${alignPanelToContainer ? 'right-4' : 'right-0'}`}
          >
            {items.map((item) => {
              const select = () => {
                setOpen(false, true)
                item.onSelect?.()
              }
              const contents = (
                <>
                  {item.icon && <span className="text-muted">{item.icon}</span>}
                  <span className="min-w-0 flex-1">
                    {item.label}
                    {'description' in item && item.description && (
                      <span className="block break-words text-xs font-normal text-muted">{item.description}</span>
                    )}
                  </span>
                  {'checked' in item && item.checked && <Icon.check className="h-4 w-4" />}
                </>
              )
              return 'href' in item ? (
                <a key={item.label} href={item.href} onClick={(event) => {
                  if (item.onSelect) followMenuLink(event, select)
                  else if (isPlainLinkClick(event)) setOpen(false, true)
                }} className={ITEM_CLASS}>
                  {contents}
                </a>
              ) : (
                <button key={item.label} type="button" onClick={select} aria-pressed={item.checked} className={ITEM_CLASS}>
                  {contents}
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
