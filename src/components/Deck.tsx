import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { broaderTerm } from '../../shared/relevance'
import { displayQuery, similarTerm } from '../../shared/text'
import type { PackItem, PublicDeal } from '../../shared/types'
import { timeBR } from '../lib/format'
import { prefetchCoupons } from '../lib/coupons'
import { fetchHoldCounts } from '../lib/holds'
import { hand } from '../lib/hand'
import { hintSeen, markHintSeen } from '../lib/hint'
import { isDark, reducedMotion, toggleTheme } from '../lib/theme'
import type { DeckActions } from '../lib/deckActions'
import { describe } from '../lib/deckCopy'
import { refillPending, type DeckState } from '../lib/useDeck'
import { displayTitle } from '../../shared/title'
import { CardFace, ExitGhost, StackCard, type StackHandle } from './DealCard'
import { DealGrid } from './DealGrid'
import { OverflowMenu } from './OverflowMenu'
import { relatedBanner, relaxedBanner, similarBanner, tailBanner } from '../lib/searchCopy'
import { StoreSearchRow } from './StoreSearchRow'
import { DealLoader, Icon, ShuffleStage, useMinimumShuffle } from './ui'

type Props = {
  deck: DeckState
  items: PackItem[]
  paused: boolean
  actions: DeckActions
  /** Aviso de oferta salva/passada (SavedToast). Mora numa faixa reservada perto das ações, nunca sobre a carta. */
  notice?: ReactNode
  /** Há um aviso na faixa agora: o conteúdo de repouso da faixa (a dica da Mesa) fica invisível por baixo. */
  noticeActive?: boolean
  onRecycle?: () => void
}

export { describe } from '../lib/deckCopy'

type Ghost = { n: number; deal: PublicDeal; dir: 'left' | 'right'; from: string; vx: number }

export function Deck({ deck, items, paused, actions, notice, noticeActive = false, onRecycle }: Props) {
  const { onBack, onSwipe, onUndo, onRefine, onSimilar, onRetry, onOpenPack, onRelated, onHot, onLoadMore, onToggleDisc } = actions
  const [grid, setGrid] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const ghostN = useRef(0)
  const top = useRef<StackHandle>(null)
  const { queue } = deck
  const heldIds = new Set(items.map((i) => i.deal.id))
  const [hint, setHint] = useState(() => !hintSeen())
  const [holdCounts, setHoldCounts] = useState<Record<string, number>>({})
  const dismissHint = () => {
    setHint(false)
    markHintSeen()
  }
  const swipe = (d: PublicDeal, dir: 'left' | 'right', surface: 'deck' | 'grid' = 'deck') => {
    if (hint) dismissHint()
    onSwipe(d, dir, surface)
  }
  /** Confirma o gesto NA HORA (carrinho e selo atualizam já) e deixa a saída animada para uma carta fantasma. */
  const commit = (d: PublicDeal, dir: 'left' | 'right', from: string, vx = 0) => {
    swipe(d, dir)
    if (!reducedMotion()) setGhosts((g) => [...g, { n: ++ghostN.current, deal: d, dir, from, vx }])
  }

  const undo = useCallback(() => {
    // Desfazer na grade continua na grade: a oferta volta para o início da lista, perto de onde a ação aconteceu.
    if (!onUndo()) return false
    setGhosts([])
    return true
  }, [onUndo])

  // Teclado: → / L segura · ← / H / A passa · Z desfaz
  useEffect(() => {
    // Com o menu ⋯ (ou a gaveta do Dealer) aberto, → e ← não podem segurar/passar cartas por baixo dele.
    if (paused || menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if ((t instanceof Element && t.closest('input, textarea, select, [contenteditable]')) || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'z' || k === 'backspace') {
        if (!undo()) return
      } else {
        if (grid || !top.current) return
        if (k === 'arrowright' || k === 'l') top.current.fling('right')
        else if (k === 'arrowleft' || k === 'h' || k === 'a') top.current.fling('left')
        else return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [paused, grid, menuOpen, undo])

  // Cupom das próximas cartas chega antes delas subirem para o topo (as primeiras já vêm com o código).
  useEffect(() => {
    void prefetchCoupons(queue.slice(0, 8))
  }, [queue])

  useEffect(() => {
    const ids = queue.slice(0, 8).map((d) => d.id)
    if (!ids.length) return
    const sig = ids.join(',')
    let alive = true
    void fetchHoldCounts(ids).then((c) => {
      if (alive) setHoldCounts((prev) => (Object.keys(c).length ? { ...prev, ...c } : prev))
    })
    return () => {
      alive = false
      void sig
    }
  }, [queue])

  const current = queue[0]
  // Beco sem saída só quando NÃO há nada: nem exata nem parecida. Havendo parecidas, elas já estão na mesa (com aviso).
  const noExact = deck.status === 'ready' && !queue.length && !!deck.filter.q && !deck.filter.related && deck.matchQuality === 'none'
  const noAlternatives = deck.fromSimilar && !deck.total && !queue.length
  const related = deck.relatedMatches ?? 0
  const broader = broaderTerm(deck.filter.q ?? '')
  const loadMore = deck.next && (
    <button type="button" onClick={onLoadMore} className="min-h-12 rounded-full border border-line px-6 text-sm font-medium">Buscar nas próximas páginas</button>
  )
  // Fila vazia com o reabastecimento ainda por tentar (parecidas, consulta mais ampla, categoria) é carregando, nunca tela de fim.
  const hasAutomaticPage = !!deck.next && !deck.pagingPaused
  const hasAutomaticRefill = refillPending(deck) && !(deck.next && deck.pagingPaused)
  const homeSeenEnd = deck.status === 'ready' && !deck.filter.q && !queue.length && !!deck.recyclePool?.length && !deck.more && !deck.next && !hasAutomaticRefill
  const traversedEnd = deck.status === 'ready' && !queue.length && !deck.more && !deck.next && !hasAutomaticRefill && (
    (!!deck.total && !!deck.undoable) || homeSeenEnd
  )
  const refilling = deck.status === 'ready' && !queue.length && (
    deck.more || hasAutomaticPage || hasAutomaticRefill || (!grid && traversedEnd)
  )
  useEffect(() => {
    if (!grid && traversedEnd) onRecycle?.()
  }, [grid, traversedEnd, onRecycle])
  const refillStage = useMinimumShuffle(refilling)
  const loading = deck.status === 'loading' || refillStage
  const lastCard = !queue.length && !loading && deck.status === 'ready' ? deck.lastCard : undefined
  const showingDock = !loading && deck.status !== 'error' && (!!queue.length && !grid || !!lastCard)
  const showingGrid = grid && !loading && deck.status !== 'error' && queue.length > 0
  const label = describe(deck.filter, deck.queryText, deck.fromSimilar)
  const shownQuery = deck.queryText ?? deck.filter.q
  // Parecidas entregues de cara (sem exata): um aviso curto e honesto acima da carta.
  const showingRelated = deck.matchQuality === 'related' && !deck.exactMatches && !deck.filter.related && !!shownQuery && queue.length > 0
  // Continuação automática: o aviso segue a carta do topo (depois de um “desfazer” para uma exata, ele some sozinho).
  const inTail = !!current && !!deck.tail?.includes(current.id)
  // Carta da escada de consulta: diz qual busca está na mesa (“puff” no lugar de “kit puff de costura”).
  const relaxedTo = current ? deck.relaxedFrom?.[current.id] : undefined
  const relaxedNote = relaxedTo && shownQuery ? relaxedBanner(relaxedTo, shownQuery, (deck.exactMatches ?? 0) > 0) : null
  const similarNote = !!current && !!shownQuery && !!deck.similar?.includes(current.id) ? similarBanner(shownQuery, (deck.exactMatches ?? 0) > 0) : null
  const relatedNote = inTail
    ? tailBanner()
    : showingRelated ? relatedBanner(shownQuery!, broader ? displayQuery(shownQuery!, broader).toLocaleLowerCase('pt-BR') : null) : null
  // As parecidas já foram emendadas na mesa: o botão “Ver ofertas parecidas” no fim seria repetição.
  const canRequestRelated = related > 0 && !deck.filter.related && (!deck.tail || deck.relatedFailed)
  const offerRelated = canRequestRelated && deck.matchQuality === 'exact'
  const retryRelated = canRequestRelated && deck.relatedFailed
  const broaderEnd = !!broader && !!deck.filter.q
  const endMessage = retryRelated ? 'Não conseguimos carregar as ofertas parecidas.' : deck.next ? 'Ainda há páginas para buscar.' : 'Você viu todas as opções desta busca.'
  // Primeira ação = principal (botão cheio); as outras, secundárias (no máximo duas) com o mesmo alvo de 44px.
  const endActions = [
    deck.next && { key: 'more', label: 'Buscar mais', run: onLoadMore },
    canRequestRelated && (deck.pagingPaused || retryRelated) && { key: 'related', label: `Ver ofertas parecidas (${related})`, run: onRelated },
    broader && { key: 'broader', label: `Buscar só “${displayQuery(shownQuery ?? '', broader)}”`, run: () => onSimilar(broader) },
    !deck.next && { key: 'dealer', label: 'Refinar com o Dealer', run: onRefine },
    !deck.next && { key: 'hot', label: 'Ver Em alta', run: onHot },
  ].filter((a) => !!a) as { key: string; label: string; run: () => void }[]
  // Busca vazia ou fina: o servidor manda os links de saída; só aparecem sem carta à frente (vazio, fim da mesa, grade).
  const storeSearch = deck.storeSearch?.length && shownQuery ? <StoreSearchRow links={deck.storeSearch} query={shownQuery} /> : null
  let emptyTitle = `Nenhuma oferta ativa de “${shownQuery}” na Black Friday agora.`
  let emptyText = 'Pode ser que esse produto simplesmente não esteja com desconto neste momento.'
  if (deck.hiddenNoDiscount && !queue.length) {
    emptyTitle = `Achamos “${shownQuery}”, mas nenhuma oferta está com desconto confirmado agora.`
    emptyText = 'Só mostramos o que está mais barato de verdade. Tente um termo mais amplo ou volte pra Em alta.'
  }
  if (noAlternatives) {
    emptyTitle = deck.next ? 'Ainda há páginas para buscar outras ofertas.' : `Nenhuma outra oferta encontrada para “${shownQuery}”.`
    emptyText = deck.next ? 'Continue a busca com os mesmos filtros.' : 'Tente uma busca mais ampla ou ajuste os filtros.'
    if (deck.relatedFailed) {
      emptyTitle = 'Não conseguimos carregar as ofertas parecidas.'
      emptyText = 'Tente novamente para ver as outras ofertas.'
    }
  }

  return (
    <div className="relative flex min-h-full flex-col">
      {/* Barra de topo de 48px: voltar · consulta (abre o Dealer) · menu ⋯. Fica fixa no topo se a tela for baixa e a mesa rolar. */}
      <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 bg-bg px-2">
        <button type="button" onClick={onBack} aria-label="Voltar ao início" className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition hover:bg-soft active:scale-95">
          <Icon.back className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={onRefine}
          aria-label={`Refinar a busca: ${label}`}
          title={label}
          className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full border border-line bg-card px-4 text-sm font-medium transition hover:border-ink active:scale-95"
        >
          <Icon.sliders className="h-4 w-4 shrink-0 text-muted" />
          <span className="truncate">{label}</span>
        </button>
        <OverflowMenu
          onOpenChange={setMenuOpen}
          items={[
            { label: 'Refinar com o Dealer', icon: <Icon.sliders />, onSelect: onRefine },
            { label: 'Só com desconto', icon: <Icon.percent />, onSelect: onToggleDisc, checked: !!deck.filter.disc },
            { label: grid ? 'Ver como cartas' : 'Ver em grade', icon: grid ? <Icon.deck /> : <Icon.grid />, onSelect: () => setGrid((g) => !g) },
            { label: isDark() ? 'Modo claro' : 'Modo escuro', icon: <Icon.moon />, onSelect: () => void toggleTheme() },
          ]}
        />
      </header>

      {deck.stale && (
        <p className="mx-auto max-w-full shrink-0 truncate rounded-full bg-soft px-4 py-2 text-center text-xs text-muted">Mostrando últimas ofertas salvas às {timeBR(deck.stale)}</p>
      )}
      {deck.relaxed && (
        <p className="mx-auto max-w-sm shrink-0 truncate px-4 text-center text-xs text-muted">
          {deck.relaxed === 'disc' ? 'Poucas ofertas com desconto informado — incluímos as mais quentes da comunidade.' : 'Poucas ofertas com frete grátis informado — mostrando as mais relevantes primeiro.'}
        </p>
      )}
      {relaxedNote ? (
        // Quebra em duas linhas em 360px (mais, se a busca for longa): a consulta fica legível inteira, sem reticências.
        <p role="status" data-relaxed-note className="mx-auto max-w-[calc(100%-2rem)] shrink-0 text-balance text-center text-xs font-medium text-muted sm:max-w-sm">{relaxedNote}</p>
      ) : similarNote ? (
        <p role="status" data-similar-note className="mx-auto max-w-[calc(100%-2rem)] shrink-0 text-balance text-center text-xs font-medium text-muted sm:max-w-sm">{similarNote}</p>
      ) : relatedNote && inTail ? (
        // Continuação automática: um selo discreto, do tamanho do texto, no mesmo lugar do aviso (nada de faixa nova que empurre a carta).
        <p role="status" data-more-like className="mx-auto max-w-[calc(100%-2rem)] shrink-0 truncate rounded-full bg-soft px-3 py-1 text-center text-xs font-medium text-muted">{relatedNote}</p>
      ) : relatedNote ? (
        <p role="status" className="mx-auto max-w-sm shrink-0 truncate px-4 text-center text-xs text-muted">{relatedNote}</p>
      ) : null}
      {deck.source === 'gatry' && !deck.stale && <p className="mx-auto shrink-0 text-center text-xs text-muted">Ofertas de uma fonte reserva.</p>}

      {loading ? (
        refillStage && !grid ? (
          <div className="relative mx-auto min-h-64 w-full max-w-sm flex-1 self-stretch">
            <ShuffleStage label="Embaralhando mais ofertas…" className="absolute inset-0 h-full w-full" />
          </div>
        ) : <DealLoader label="Embaralhando as cartas…" />
      ) : deck.status === 'error' ? (
        <Empty title="Não conseguimos dar as cartas agora." text={deck.error ?? 'Tente de novo em instantes.'}>
          <button type="button" onClick={onRetry} className="min-h-12 rounded-full bg-ink px-6 text-sm font-semibold text-bg">Tentar de novo</button>
        </Empty>
      ) : (noExact || noAlternatives) && !lastCard ? (
        <Empty title={emptyTitle} text={emptyText} footer={storeSearch}>
          {canRequestRelated && <button type="button" onClick={onRelated} className="min-h-12 rounded-full bg-ink px-6 text-sm font-semibold text-bg">Ver ofertas parecidas ({related})</button>}
          {broader && <button type="button" onClick={() => onSimilar(broader)} className={`min-h-12 rounded-full px-6 text-sm font-medium ${canRequestRelated ? 'border border-line' : 'bg-ink font-semibold text-bg'}`}>Buscar só “{displayQuery(shownQuery ?? '', broader)}”</button>}
          {loadMore}
          <button type="button" onClick={onHot} className="min-h-12 rounded-full border border-line px-6 text-sm font-medium">Voltar para Em alta</button>
        </Empty>
      ) : !queue.length && !lastCard ? (
        <Empty title="Acabaram as cartas dessa busca." text="Peça outra mão ao Dealer." footer={storeSearch}>
          {loadMore}
          {offerRelated && <button type="button" onClick={onRelated} className="min-h-12 rounded-full bg-ink px-6 text-sm font-semibold text-bg">Ver ofertas parecidas ({related})</button>}
          {/* A busca mais ampla é o próximo passo natural depois das parecidas (ex.: “perfume malbec” → “perfume”). */}
          {broaderEnd && <button type="button" onClick={() => onSimilar(broader!)} className={`min-h-12 rounded-full px-6 text-sm ${offerRelated ? 'border border-line font-medium' : 'bg-ink font-semibold text-bg'}`}>Buscar só “{displayQuery(shownQuery ?? '', broader!)}”</button>}
          <button type="button" onClick={onRefine} className={`min-h-12 rounded-full px-6 text-sm font-semibold ${offerRelated || broaderEnd ? 'border border-line font-medium' : 'bg-ink text-bg'}`}>Falar com o Dealer</button>
          {items.some((i) => !i.bought) && <button type="button" onClick={onOpenPack} className="min-h-12 rounded-full border border-line px-6 text-sm font-medium">Abrir sua mão</button>}
        </Empty>
      ) : grid && !lastCard ? (
        <div className="flex flex-1 flex-col">
          <div className="mx-auto w-full max-w-5xl flex-1 px-4 pb-14 pt-2">
            {deck.pitch && <p className="mb-4 text-center text-sm text-muted">“{deck.pitch}”</p>}
            <DealGrid
              deals={queue}
              heldIds={heldIds}
              onHold={(d) => {
                if (!hand.has(d.id)) swipe(d, 'right', 'grid')
              }}
              onFold={(d) => swipe(d, 'left', 'grid')}
            />
            {storeSearch && <div className="pb-6 pt-2">{storeSearch}</div>}
          </div>
          {/* Âncora sem altura colada acima da barra inferior: o aviso (Segurar/Passar · Desfazer) surge perto da ação sem
              ocupar espaço nem empurrar a grade. A grade reserva folga no fim para a última fileira nunca ficar por baixo. */}
          <div data-grid-notice className="pointer-events-none sticky bottom-0 z-10 h-0">
            <div className="absolute inset-x-0 bottom-2 h-12">{notice}</div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center px-4 pb-3 pt-2">
          {/* Na continuação, a frase do Dealer (“Fechei uma mão de…”) já não descreve a carta: fica só o aviso de parecidas. */}
          {deck.pitch && current && !inTail && <p className="mb-2 max-w-sm shrink-0 truncate text-xs text-muted [@media(max-height:699px)]:hidden">“{deck.pitch}”</p>}
          {/* Só a carta se move: a área é elástica (100dvh − barra − dock) e o resto da tela fica parado. */}
          {/* Fim da mesa com os links das lojas: a carta já decidida cede altura (nunca os alvos de 44px) para o dock caber em 360×608. */}
          <div className={`relative w-full max-w-sm [@media(min-width:640px)_and_(max-height:640px)]:max-w-2xl flex-1 ${lastCard ? (storeSearch ? 'min-h-40' : 'min-h-56') : 'min-h-64'}`}>
            {/* Carta já decidida: sem ↗, apagada e sem toque. */}
            {lastCard && <div className="absolute inset-0 opacity-60 saturate-50 [&>article>div:first-child]:bg-card [&>article>span]:hidden"><CardFace deal={lastCard} holds={holdCounts[lastCard.id]} interactive={false} /></div>}
            {queue
              .slice(0, 3)
              .map((d, i) => <StackCard key={d.id} ref={i === 0 ? top : undefined} deal={d} holds={holdCounts[d.id]} index={i} onCommit={(dir, from, vx) => commit(d, dir, from, vx)} />)
              .reverse()}
            {ghosts.map((g) => (
              <ExitGhost key={g.n} deal={g.deal} holds={holdCounts[g.deal.id]} dir={g.dir} from={g.from} vx={g.vx} onDone={() => setGhosts((all) => all.filter((x) => x.n !== g.n))} />
            ))}
          </div>

          {/* Faixa reservada entre a carta e a dock: em repouso mostra a dica; depois de segurar, o aviso ocupa o mesmo lugar (nada se move). */}
          <NoticeLane notice={notice} active={noticeActive} className="max-w-sm [@media(min-width:640px)_and_(max-height:640px)]:max-w-2xl">
            {current && hint && (
              <p role="note" className="flex h-full items-end justify-center pb-1.5 text-center text-xs text-muted">
                <span>Arraste para o lado: <span className="font-medium text-ink">← passar</span> · <span className="font-medium text-ink">segurar →</span></span>
              </p>
            )}
          </NoticeLane>

          {lastCard && (
            <div className="mb-3 flex w-full max-w-sm shrink-0 flex-col items-stretch gap-2">
              <p role="status" className="text-center text-sm text-muted">{endMessage}</p>
              {endActions.slice(0, 1).map((a) => (
                <button key={a.key} type="button" onClick={a.run} className="min-h-11 rounded-full bg-ink px-5 text-sm font-semibold text-bg">{a.label}</button>
              ))}
              {endActions.length > 1 && (
                <div className={`grid gap-2 ${endActions.length > 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {endActions.slice(1, 3).map((a) => (
                    <button key={a.key} type="button" onClick={a.run} className="min-h-11 whitespace-nowrap rounded-full border border-line px-2 text-sm font-medium">{a.label}</button>
                  ))}
                </div>
              )}
              {deck.storeSearch?.length && shownQuery ? <StoreSearchRow links={deck.storeSearch} query={shownQuery} compact /> : null}
            </div>
          )}

          {/* Dock de uma fileira (Hold'em): círculo + micro-rótulo dentro do mesmo botão; alvo >= 48px de largura. */}
          <div className="flex w-full max-w-sm shrink-0 items-start justify-center gap-4">
            <DockButton label="Desfazer" aria="Desfazer (Z)" onClick={undo} size="sm" disabled={!deck.undoable}>
              <Icon.undo className="h-5 w-5" />
            </DockButton>
            <DockButton label="Passar" aria="Passar (←)" title="Passar (←)" onClick={() => top.current?.fling('left')} size="lg" disabled={!current} circle="border-[1.5px] border-ink bg-card">
              <Icon.x className="h-6 w-6" />
            </DockButton>
            <DockButton label="Segurar" aria="Segurar (→)" title="Segurar (→)" onClick={() => top.current?.fling('right')} size="lg" disabled={!current} circle="bg-ink text-bg" strong>
              <Icon.check className="h-6 w-6" />
            </DockButton>
            <DockButton
              label="Parecidos"
              aria="Ver mais parecidos"
              onClick={() => current && onSimilar(similarTerm(displayTitle(current.title)) || displayTitle(current.title).split(' ').slice(0, 2).join(' '), current)}
              size="sm"
              disabled={!current}
            >
              <Icon.sparkle className="h-5 w-5" />
            </DockButton>
          </div>
          <p className="mt-2 hidden shrink-0 text-xs text-muted md:block">
            <kbd className="font-mono">←</kbd> passar · <kbd className="font-mono">→</kbd> segurar · <kbd className="font-mono">Z</kbd> desfazer
          </p>
          <p className="sr-only" aria-live="polite">{queue.length} {queue.length === 1 ? 'carta' : 'cartas'} na mesa</p>
        </div>
      )}

      {!showingDock && !showingGrid && (
        <div className="mt-auto flex w-full max-w-sm shrink-0 flex-col self-center">
          {/* Segurar a última carta pode cair no carregando: o aviso tem a mesma faixa reservada, acima do Desfazer. */}
          <NoticeLane notice={notice} active={noticeActive} />
          <div data-undo-bar className="flex w-full items-start justify-center px-4 pb-3 pt-1">
            <DockButton label="Desfazer" aria="Desfazer (Z)" onClick={undo} size="sm" disabled={!deck.undoable}>
              <Icon.undo className="h-5 w-5" />
            </DockButton>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Faixa de 52px reservada para o aviso (44px de alvo + respiro). Existe sempre, com ou sem aviso, para que nada se mova
 * quando ele surge ou some; em repouso mostra `children` (a dica da Mesa).
 */
function NoticeLane({ notice, active, className = '', children }: { notice: ReactNode; active: boolean; className?: string; children?: ReactNode }) {
  return (
    <div data-notice-lane className={`relative h-13 w-full shrink-0 ${className}`}>
      <div aria-hidden={active || undefined} inert={active} className={`h-full ${active ? 'invisible' : ''}`}>{children}</div>
      {notice}
    </div>
  )
}

function Empty({ title, text, children, footer }: { title: string; text: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="anim-fade grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 py-8 text-center">
      <div>
        <div className="text-5xl text-muted" aria-hidden>♦</div>
        <h2 className="mt-4 text-xl font-semibold tracking-tight">{title}</h2>
        <p className="mt-2 text-sm text-muted">{text}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
        {footer && <div className="mt-6">{footer}</div>}
      </div>
    </div>
  )
}

function DockButton({ label, aria, title, onClick, size, circle, strong, disabled, children }: { label: string; aria: string; title?: string; onClick: () => void; size: 'sm' | 'lg'; circle?: string; strong?: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={aria}
      disabled={disabled}
      title={title}
      className="group flex min-w-12 flex-col items-center gap-1 rounded-2xl outline-none transition-transform active:scale-95 disabled:active:scale-100 focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
    >
      {/* Todos os círculos dividem um slot de 56px: os rótulos ficam na mesma linha de base. */}
      <span className="grid h-14 place-items-center">
        <span className={`grid place-items-center rounded-full ${size === 'lg' ? 'h-14 w-14' : 'h-11 w-11'} ${disabled ? 'border border-line bg-transparent text-muted opacity-60' : circle ?? 'border border-ink/25 bg-card'}`}>{children}</span>
      </span>
      <span aria-hidden className={`text-[11px] leading-none ${strong && !disabled ? 'font-semibold text-ink' : 'font-medium text-muted'}${disabled ? ' opacity-60' : ''}`}>{label}</span>
    </button>
  )
}
