import { AccountButton } from '../AccountButton'
import { OverflowMenu, type MenuItem } from '../OverflowMenu'
import { Logo } from '../ui'

export function HomeHeader({ menu, onEnter }: { menu: MenuItem[]; onEnter: () => void }) {
  return (
    <header className="relative flex h-12 shrink-0 items-center justify-between gap-2 pl-4 pr-1 lg:-ml-2.5 lg:-mr-3 lg:h-16 lg:px-0">
      <div className="-ml-2.5 flex shrink-0 items-center lg:ml-0">
        <Logo />
        <span className="whitespace-nowrap text-[13px] font-semibold tracking-tight">Mão de Ofertas</span>
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2 lg:flex-none">
        <OverflowMenu items={menu} alignPanelToContainer />
        <AccountButton onEnter={onEnter} />
      </div>
    </header>
  )
}
