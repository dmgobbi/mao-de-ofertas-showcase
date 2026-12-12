import { useCallback, useEffect, useState } from 'react'
import { chipById, type Chip } from '../../shared/chips'
import type { DealFilter, PublicDeal } from '../../shared/types'
import { CONTACT_EMAIL, LEGAL_PAGES, type LegalKey } from '../content/legal'
import { buildTabs } from '../lib/categories'
import { hasLearned, tasteStore, useTasteProfile, useTasteState } from '../lib/tasteProfile'
import { useShowcase } from '../lib/useShowcase'
import { markOnboardingSeen, onboardingSeen } from '../lib/onboarding'
import { CategoryRail } from './home/CategoryRail'
import { DealShowcase } from './home/DealShowcase'
import { HomeHeader } from './home/HomeHeader'
import { HomeHero } from './home/HomeHero'
import { HomeSearch } from './home/HomeSearch'
import { HomeTour } from './home/HomeTour'
import type { MenuItem, MenuLink } from './OverflowMenu'

type Props = {
  onChip: (c: Chip) => void
  /** Busca digitada (conta como sinal de gosto). */
  onPrompt: (text: string) => void
  /** Busca recente reaberta pela aba (não conta de novo). */
  onRecent: (text: string) => void
  /** “Pra você”: a mão de ofertas que a vitrine está mostrando. */
  onForYou: (filter: DealFilter) => void
  /** Toque na carta da vitrine: abre a Mesa começando nela. */
  onShowcase: (deal: PublicDeal, filter: DealFilter) => void
  /** “Salvo no carrinho” (vitrine): abre o carrinho. */
  onCart: () => void
  onChipHover: (c: Chip) => void
  hotCount: number | null
  onEnter: () => void
  onLegal: (k: LegalKey) => void
  onCookies: () => void
}

const CONTACT_LABEL = 'Fale com a gente'
const contact: MenuLink = {
  label: CONTACT_LABEL,
  href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(CONTACT_LABEL)}`,
  description: CONTACT_EMAIL,
}

export function Home({ onChip, onPrompt, onRecent, onForYou, onShowcase, onCart, onChipHover, hotCount, onEnter, onLegal, onCookies }: Props) {
  const profile = useTasteProfile()
  const { deals, leaned, filterFor, live, loadMore, more, paging } = useShowcase(profile)
  const tasteState = useTasteState()
  const storedSeen = onboardingSeen()
  const canTour = storedSeen !== null
  const replay = canTour && new URLSearchParams(location.search).get('tour') === '1'
  const firstVisit = canTour && (storedSeen === false || replay)
  const [landing, setLanding] = useState(firstVisit)
  const [tourOpen, setTourOpen] = useState(false)
  const openTour = useCallback(() => {
    if (!canTour) return
    setLanding(true)
    setTourOpen(false)
    window.setTimeout(() => setTourOpen(true), 400)
  }, [canTour])
  useEffect(() => {
    if (!firstVisit) return
    const timer = window.setTimeout(() => setTourOpen(true), 400)
    return () => window.clearTimeout(timer)
  }, [firstVisit])
  const closeLanding = useCallback(() => {
    markOnboardingSeen()
    setTourOpen(false)
    setLanding(false)
  }, [])
  const cookies = { label: 'Cookies', onSelect: onCookies }
  const menu: MenuItem[] = [
    { label: 'Sobre', href: LEGAL_PAGES.sobre.path, onSelect: () => onLegal('sobre') },
    ...(canTour ? [{ label: 'Ver o guia', onSelect: openTour }] : []),
    cookies,
    contact,
    ...(hasLearned(tasteState) ? [{ label: 'Limpar meu gosto', onSelect: tasteStore.reset }] : []),
  ]
  const topChip = profile.stage === 'cold' ? undefined : profile.preferred[0]
  const [searchDraft, setSearchDraft] = useState('')
  const searchField = {
    text: searchDraft,
    onTextChange: setSearchDraft,
    onPrompt: (text: string) => { if (landing) closeLanding(); onPrompt(text) },
  }
  const chooseChip = (chip: Chip) => { if (landing) closeLanding(); onChip(chip) }
  const chooseRecent = (text: string) => { if (landing) closeLanding(); onRecent(text) }

  return (
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col lg:max-w-6xl lg:px-10">
      <div data-home-content className="flex flex-1 flex-col gap-3 max-md:gap-1 lg:gap-0">
        <HomeHeader menu={menu} onEnter={() => { if (!landing) onEnter() }} />
        <div data-home-layout className="flex flex-1 flex-col gap-3 max-md:gap-2 lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center lg:gap-12 lg:py-6">
          <div className="flex min-w-0 flex-col gap-3 max-md:gap-1 lg:gap-7 lg:pt-10">
            <HomeHero hotCount={hotCount} />
            <HomeSearch {...searchField} />
            <CategoryRail
              tabs={buildTabs(profile, live, tasteState.vec)}
              onForYou={() => { if (landing) closeLanding(); onForYou(topChip ? { chip: topChip, max: chipById(topChip)?.maxPrice } : {}) }}
              onChip={chooseChip}
              onRecent={chooseRecent}
              onChipHover={onChipHover}
            />
          </div>
          {landing ? <CardBackStack /> : <DealShowcase profile={profile} deals={deals} leaned={leaned} onOpen={(d) => onShowcase(d, filterFor(d))} onNeedMore={loadMore} more={more} paging={paging} onCart={onCart} />}
        </div>
      </div>
      {tourOpen && landing && <HomeTour onClose={() => closeLanding()} />}
    </div>
  )
}

function CardBackStack() {
  return (
    <div data-tour="stack" aria-label="Três cartas fechadas" className="relative mx-auto my-4 h-[18rem] w-[15rem] max-w-[70vw] lg:my-0 lg:h-[24rem] lg:w-[20rem]">
      {[
        { suit: '♣', style: { transform: 'translate(-13px, -13px) rotate(-6deg)' } },
        { suit: '♥', style: { transform: 'translate(12px, -5px) rotate(5deg)' } },
        { suit: '♠', style: { transform: 'rotate(-1deg)' } },
      ].map(({ suit, style }, index) => (
        <div key={suit} aria-hidden className="absolute inset-0 grid place-items-center rounded-2xl border border-line bg-card text-5xl text-muted shadow-card" style={{ ...style, zIndex: index + 1 }}>
          <span>{suit}</span>
        </div>
      ))}
    </div>
  )
}
