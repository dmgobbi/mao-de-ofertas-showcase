import { useEffect, useRef, useState } from 'react'
import type { Chip } from '../../../shared/chips'
import type { Tab } from '../../lib/tasteProfile'

type Props = {
  tabs: Tab[]
  onForYou: () => void
  onChip: (c: Chip) => void
  onRecent: (q: string) => void
  onChipHover: (c: Chip) => void
}

/**
 * UMA fileira de abas de texto (sem quebra de linha): rola de lado com snap, esconde a barra e esmaece a borda que
 * ainda tem conteúdo. “Pra você” é a aba de partida e leva o traço de tinta. Cada aba abre a Mesa.
 */
export function CategoryRail({ tabs, onForYou, onChip, onRecent, onChipHover }: Props) {
  const ref = useRef<HTMLUListElement>(null)
  const [edge, setEdge] = useState({ left: false, right: false })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 })
    update()
    el.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [tabs])

  const fade = edge.left && edge.right ? 'rail-fade-both' : edge.right ? 'rail-fade-right' : edge.left ? 'rail-fade-left' : ''
  return (
    <nav aria-label="Categorias" className="border-b border-line">
      <ul ref={ref} className={`scrollbar-none flex snap-x snap-proximity overflow-x-auto overscroll-x-contain pl-1 pr-4 lg:-ml-3 lg:pl-0 ${fade}`}>
        {tabs.map((t, i) => {
          const key = t.kind === 'chip' ? t.chip.id : t.kind === 'search' ? `q:${t.q}` : 'foryou'
          const label = t.kind === 'foryou' ? 'Pra você' : t.kind === 'search' ? t.q : t.chip.label
          const act = () => (t.kind === 'foryou' ? onForYou() : t.kind === 'search' ? onRecent(t.q) : onChip(t.chip))
          return (
            <li key={key} className="shrink-0 snap-start">
              <button
                type="button"
                onClick={act}
                onPointerEnter={t.kind === 'chip' ? () => onChipHover(t.chip) : undefined}
                aria-current={i === 0 ? 'true' : undefined}
                className={`relative flex h-11 max-w-[11rem] items-center whitespace-nowrap px-3 text-[15px] tracking-[-0.01em] outline-none transition-colors focus-visible:rounded-md focus-visible:outline-2 focus-visible:-outline-offset-4 ${
                  i === 0 ? 'font-semibold text-ink' : 'font-medium text-muted hover:text-ink'
                }`}
              >
                <span className="truncate">{label}</span>
                {i === 0 && <span aria-hidden className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-ink" />}
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
