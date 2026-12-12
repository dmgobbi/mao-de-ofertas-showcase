import type { View } from '../lib/nav'
import { plural } from '../lib/format'
import { Icon } from './ui'

type Props = {
  view: View
  /** Itens pendentes no carrinho (soma das quantidades). */
  count: number
  onDiscover: () => void
  onTable: () => void
  onCart: () => void
}

/**
 * Barra inferior RESERVADA (não flutua sobre o conteúdo): Descobrir · Mesa · Carrinho.
 * O selo do carrinho mostra a contagem ao vivo e dá um pulinho a cada mudança (ex.: ao segurar uma carta).
 * Respeita a área segura do iPhone (`env(safe-area-inset-bottom)`).
 */
export function BottomNav({ view, count, onDiscover, onTable, onCart }: Props) {
  return (
    <nav aria-label="Navegação principal" className="relative shrink-0 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex h-12 max-w-md items-stretch">
        <Tab label="Descobrir" active={view === 'home'} onClick={onDiscover} icon={<Icon.discover className="h-[22px] w-[22px]" />} />
        <Tab label="Mesa" active={view === 'deck'} onClick={onTable} icon={<Icon.table className="h-[22px] w-[22px]" />} />
        <Tab
          label="Mão"
          active={view === 'pack'}
          onClick={onCart}
          aria={count > 0 ? `Mão, ${plural(count, 'oferta', 'ofertas')}` : 'Mão'}
          dataTour="nav-hand"
          icon={
            <span className="relative">
              <Icon.hand className="h-[22px] w-[22px]" />
              {count > 0 && (
                <span
                  key={count}
                  data-cart-badge
                  className="anim-bump absolute -right-3 -top-2 grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 text-xs font-semibold leading-none tabular-nums text-bg"
                >
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </span>
          }
        />
      </div>
    </nav>
  )
}

function Tab({ label, aria, active, icon, onClick, dataTour }: { label: string; aria?: string; active: boolean; icon: React.ReactNode; onClick: () => void; dataTour?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={aria ?? label}
      aria-current={active ? 'page' : undefined}
      data-tour={dataTour}
      className={`flex min-w-12 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition active:scale-95 ${active ? 'font-semibold text-ink' : 'font-medium text-muted'}`}
    >
      {icon}
      <span aria-hidden>{label}</span>
    </button>
  )
}
