import { useCallback, useEffect, useRef, useState } from 'react'
import type { Chip } from '../shared/chips'
import type { DealFilter, PublicDeal, SharedPackPayload } from '../shared/types'
import { Deck } from './components/Deck'
import { DealerDrawer, type DealerApply } from './components/DealerDrawer'
import { BottomNav } from './components/BottomNav'
import { SavedToast, type NoticeKind } from './components/SavedToast'
import { Home } from './components/Home'
import { PackView } from './components/PackView'
import { SharedPackView } from './components/SharedPackView'
import { AuthModal } from './components/AuthModal'
import { CookieSheet } from './components/CookieNotice'
import { LegalPageView } from './components/LegalPageView'
import { DealLoader } from './components/ui'
import { legalKeyFromPath, LEGAL_PAGES, type LegalKey } from './content/legal'
import { fetchD1Pack, fetchSharedPack, getDeals, prefetch } from './lib/api'
import { installCartSync, refreshAuth } from './lib/auth'
import { hand, useHand } from './lib/hand'
import { deleteHold, postHold } from './lib/holds'
import { depthOf, dockVisibleIn, newSessionId, ownsEntry, pushedState, replacedState, viewFromHistory, type View } from './lib/nav'
import { cartCount, packEntryTab, type PackTab } from './lib/pack'
import { decodeInline } from './lib/share'
import { tasteStore } from './lib/tasteProfile'
import { createViewTracker, trackDeal, trackSearch, trackVisit } from './lib/events'
import { createTabQueue } from './lib/tabQueue'
import { useDeck } from './lib/useDeck'

function initialView(): View {
  if (location.pathname.startsWith('/pack/') || location.pathname.startsWith('/p/') || location.hash.startsWith('#p=')) return 'shared'
  return legalKeyFromPath(location.pathname) ? 'legal' : 'home'
}

const DEFAULT_TITLE = typeof document !== 'undefined' ? document.title : ''

export default function App() {
  const items = useHand()
  const deck = useDeck()
  const [view, setView] = useState<View>(initialView)
  const [packTab, setPackTab] = useState<PackTab>('buy')
  const sid = useRef(newSessionId()).current
  // Abertura direta de /privacidade (etc.): não há Home atrás no histórico, então a
  // barra inferior não pode usar history.go e ressuscitar a URL legal.
  const openedDirectLegal = useRef(!ownsEntry(history.state, sid) && !!legalKeyFromPath(location.pathname))
  const scroller = useRef<HTMLElement>(null)
  const tabs = useRef(createTabQueue()).current
  const [dealer, setDealer] = useState(false)
  const [hotCount, setHotCount] = useState<number | null>(null)
  const [shared, setShared] = useState<SharedPackPayload | null | 'loading' | 'missing'>('loading')
  const [toast, setToast] = useState(0)
  const [toastKind, setToastKind] = useState<NoticeKind>('held')
  const [legal, setLegal] = useState<LegalKey>(() => legalKeyFromPath(location.pathname) ?? 'sobre')
  const [authOpen, setAuthOpen] = useState(false)
  const [cookiesOpen, setCookiesOpen] = useState(false)
  const busy = deck.state.status === 'loading'

  const enterHistory = useCallback((next: View, path: string) => {
    history.pushState(pushedState(next, history.state, sid), '', path)
  }, [sid])

  // Navegação: o botão “voltar” do celular fecha Pack/Deck em vez de sair do app.
  // Entradas de histórico criadas antes de um reload não têm deck/pack em memória: caem na home.
  const go = useCallback(
    (v: View, push = true) => {
      setView(v)
      if (push && v !== 'home') enterHistory(v, '/')
      scroller.current?.scrollTo(0, 0)
    },
    [enterHistory],
  )

  /**
   * Troca de aba na barra inferior sem inflar o histórico:
   * - para Mesa/Carrinho: substitui a entrada desta sessão (ou empilha a primeira);
   * - para Descobrir: VOLTA até a entrada inicial (history.go(-profundidade)) em vez de gravar outra cópia de Descobrir por cima.
   * Cliques rápidos Descobrir → Carrinho entram na fila até o popstate assentar.
   */
  const tab = useCallback(
    (v: Exclude<View, 'shared'>) => {
      setDealer(false)
      const fromLegal = openedDirectLegal.current || !!legalKeyFromPath(location.pathname)
      if (v === 'home') {
        const depth = fromLegal ? 0 : depthOf(history.state, sid)
        setView('home')
        if (tabs.beginHome(depth)) history.go(-depth)
        else if (depth <= 0) history.replaceState(null, '', '/')
        scroller.current?.scrollTo(0, 0)
        return
      }
      const apply = tabs.request(v)
      if (!apply) return
      setView(apply)
      const depth = depthOf(history.state, sid)
      if (fromLegal || depth > 0) history.replaceState(replacedState(apply, history.state, sid), '', '/')
      else history.pushState(pushedState(apply, history.state, sid), '', '/')
      scroller.current?.scrollTo(0, 0)
    },
    [sid, tabs],
  )
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      setDealer(false)
      const queued = tabs.settle()
      if (queued && queued !== 'home') {
        setView(queued)
        const depth = depthOf(history.state, sid)
        if (depth > 0) history.replaceState(replacedState(queued, history.state, sid), '', '/')
        else history.pushState(pushedState(queued, history.state, sid), '', '/')
        scroller.current?.scrollTo(0, 0)
        return
      }
      const v = viewFromHistory(e.state, sid)
      // Páginas legais: a URL manda (/privacidade). Vale também para a entrada inicial de quem abriu o link direto.
      const direct = v === 'legal' || v === 'home' ? legalKeyFromPath(location.pathname) : null
      if (direct) {
        setLegal(direct)
        setView('legal')
        return
      }
      setView(v === 'legal' ? 'home' : v)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [sid, tabs])

  /** “Voltar” sem armadilhas: só usa o histórico se a entrada atual é desta sessão; senão vai para a home. */
  const back = useCallback(() => {
    if (ownsEntry(history.state, sid)) return history.back()
    history.replaceState(null, '', '/')
    setDealer(false)
    setView('home')
    scroller.current?.scrollTo(0, 0)
  }, [sid])

  /** Abre uma página de texto (Sobre, Privacidade, Termos) com URL própria e botão voltar funcionando. */
  const openLegal = useCallback(
    (key: LegalKey) => {
      setLegal(key)
      setView('legal')
      enterHistory('legal', LEGAL_PAGES[key].path)
      scroller.current?.scrollTo(0, 0)
    },
    [enterHistory],
  )

  // Título da aba acompanha a página legal; ao sair, volta ao padrão.
  useEffect(() => {
    document.title = view === 'legal' ? LEGAL_PAGES[legal].metaTitle : DEFAULT_TITLE
    // Página fora dos buscadores (/dados): o HTML pré-renderizado já traz o meta; a SPA espelha ao navegar até ela.
    const noindex = view === 'legal' && !!LEGAL_PAGES[legal].noindex
    let robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"][data-legal]')
    if (noindex && !robots) {
      robots = Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex' })
      robots.setAttribute('data-legal', '')
      document.head.appendChild(robots)
    } else if (!noindex) robots?.remove()
  }, [view, legal])

  // Conta (opcional): descobre quem está logado e mantém o carrinho em dia quando houver login.
  useEffect(() => {
    void refreshAuth()
    return installCartSync()
  }, [])

  // Visita (#102): uma por sessão do navegador, sem cookie novo. Referrer só pelo host; landing sem query nem hash.
  useEffect(() => trackVisit(), [])

  // Carta vista (#102): a do topo da Mesa, só com a Mesa na tela. Posição = cartas já decididas nesta mão.
  const viewTracker = useRef(createViewTracker())
  const topCard = view === 'deck' && deck.state.status === 'ready' ? deck.state.queue[0] : undefined
  const decided = deck.state.undoable ?? 0
  useEffect(() => viewTracker.current(topCard, decided), [topCard, decided])

  const onUndo = () => {
    const ok = deck.undo()
    if (ok) setToast(0)
    return ok
  }
  const dismissSavedToast = useCallback(() => setToast(0), [])
  useEffect(() => {
    if (view !== 'deck') dismissSavedToast()
  }, [view, dismissSavedToast])
  /** Abre o carrinho: direto nos comprados quando não há pendentes. Consome o toast. */
  const openPack = useCallback(
    (initial: PackTab = packEntryTab(hand.get())) => {
      setToast(0)
      setPackTab(initial)
      go('pack')
    },
    [go],
  )
  /** Carrinho pela barra inferior: abre em “Para comprar”, ou direto nos comprados quando não há pendentes. */
  const cartTab = () => {
    setToast(0)
    setPackTab(packEntryTab(hand.get()))
    tab('pack')
  }

  // Holds da comunidade: sincroniza com a mão local, sem disparar no carregamento inicial.
  const holdsReady = useRef(false)
  const heldKeys = useRef(new Set<string>())
  useEffect(() => {
    const now = new Set(items.map((i) => i.deal.id))
    if (!holdsReady.current) {
      holdsReady.current = true
      heldKeys.current = now
      return
    }
    for (const id of now) if (!heldKeys.current.has(id)) postHold(id)
    for (const id of heldKeys.current) if (!now.has(id)) deleteHold(id)
    heldKeys.current = now
  }, [items])

  // “Em alta” sai instantâneo: pré-busca no primeiro paint.
  useEffect(() => {
    if (view !== 'home') return
    getDeals({}).then((r) => setHotCount(r.deals.length)).catch(() => undefined)
  }, [view])

  // Pack compartilhado (/p/:code, /pack/:id ou #p=…)
  const loaded = useRef(false)
  useEffect(() => {
    if (view !== 'shared' || loaded.current) return
    loaded.current = true
    ;(async () => {
      const short = /^\/p\/([A-Za-z0-9]+)/.exec(location.pathname)
      const kv = /^\/pack\/([A-Za-z0-9]+)/.exec(location.pathname)
      try {
        const pack = short ? await fetchD1Pack(short[1]) : kv ? await fetchSharedPack(kv[1]) : await decodeInline(location.hash)
        setShared(pack ?? 'missing')
      } catch {
        setShared('missing')
      }
    })()
  }, [view])

  const startChip = (c: Chip) => {
    tasteStore.recordChip(c.id)
    go('deck')
    void deck.dealFilter({ chip: c.id, max: c.maxPrice })
  }
  const startPrompt = (text: string) => {
    if (text) {
      tasteStore.recordSearch(text)
      trackSearch(text)
    }
    go('deck')
    if (!text) void deck.dealFilter({})
    else void deck.dealPrompt(text)
  }
  /** Busca recente reaberta pela aba: repete a busca sem inflar o gosto. */
  const startRecent = (text: string) => {
    go('deck')
    void deck.dealPrompt(text)
  }
  /** “Pra você” e o toque na vitrine: a Mesa abre na mesma oferta que a Home mostrava. */
  const startFilter = (filter: DealFilter) => {
    go('deck')
    void deck.dealFilter(filter)
  }
  const startShowcase = (d: PublicDeal, filter: DealFilter) => {
    go('deck')
    void deck.dealStartingAt(filter, d)
  }
  /** “Só com desconto” vive na Mesa: refaz a mão atual com (ou sem) o filtro. */
  const toggleDisc = () => {
    const f = deck.state.filter
    const next: DealFilter = { ...f, disc: f.disc ? undefined : true }
    if (!next.disc) delete next.disc
    // O filtro atual (q, chip, teto, loja…) é preservado; só `disc` muda.
    void deck.dealFilter(next)
  }
  /** Mesa: volta à mão em andamento; se ainda não houve mão, dá as cartas de “Em alta”. */
  const tableTab = () => {
    if (deck.state.status === 'idle') void deck.dealFilter({})
    tab('deck')
  }
  const onSwipe = (d: PublicDeal, dir: 'left' | 'right', surface: 'deck' | 'grid' = 'deck') => {
    const onTable = deck.state.status === 'ready' && deck.state.queue.some((q) => q.id === d.id)
    deck.swipe(d, dir)
    // Um aviso só: cada nova ação substitui o anterior e reinicia o prazo (o `stamp` remonta o aviso).
    if (dir === 'left' && surface === 'grid' && onTable) {
      setToastKind('passed')
      setToast((stamp) => stamp + 1)
    }
    if (dir === 'right' && hand.has(d.id)) {
      setToastKind('held')
      setToast((stamp) => stamp + 1)
      try {
        navigator.vibrate?.(10)
      } catch {
        /* sem suporte a vibração */
      }
    }
  }
  const showRelated = () => void deck.dealFilter({ ...deck.state.filter, related: true })
  const similar = (term: string, from?: PublicDeal) => {
    // “Parecidos” é pedido explícito de mais disso (+1,5 no gosto) e vira evento.
    if (from) {
      tasteStore.event('similar', from)
      trackDeal('similar', from)
    }
    const f = deck.state.filter
    // Troca só o termo; preserva loja, frete, desconto e teto de preço.
    void deck.dealFilter({ q: term, max: f.max, store: f.store, free: f.free, disc: f.disc }, from)
  }

  const applyDealer = (a: DealerApply) => {
    const f = deck.state.filter
    setDealer(false)
    if (a.text) return void deck.dealPrompt(a.text, { max: f.max, free: f.free, disc: f.disc })
    const next: DealFilter = a.replace ? { ...a.replace } : { ...f, ...a.patch }
    delete next.related // “parecidas” vale só para a busca em que o usuário clicou
    for (const k of Object.keys(next) as (keyof DealFilter)[]) if (next[k] === undefined) delete next[k]
    if (a.patch?.q || a.patch?.store || a.patch?.chip) {
      // Atalhos “com base na sua mão” trocam o assunto, mas preservam teto de preço.
      if (a.patch.q) delete next.chip
      if (a.patch.chip) delete next.q
    }
    void deck.dealFilter(next)
  }

  if (view === 'shared') {
    return (
      <div className="h-dvh overflow-y-auto">
        {shared === 'loading' ? (
          <DealLoader label="Abrindo a mão de ofertas…" />
        ) : shared === 'missing' || !shared ? (
          <div className="grid min-h-full place-items-center px-6 text-center">
            <div>
              <div className="text-5xl text-muted" aria-hidden>♣</div>
              <h1 className="mt-4 text-xl font-semibold">Não encontramos essa mão de ofertas.</h1>
              <p className="mt-1 text-sm text-muted">O link pode ter expirado ou estar incompleto.</p>
              <button type="button" onClick={() => { history.replaceState(null, '', '/'); setView('home') }} className="mt-6 rounded-full bg-ink px-5 py-3 text-sm font-semibold text-bg">Ver ofertas</button>
            </div>
          </div>
        ) : (
          <SharedPackView
            pack={shared}
            onAddAll={() => {
              shared.items.forEach((i) => hand.add(i.deal, i.qty))
              history.replaceState(null, '', '/')
              setPackTab('buy')
              go('pack', false)
            }}
            onHome={() => { history.replaceState(null, '', '/'); setView('home') }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="relative flex h-dvh flex-col">
      {/* Só esta área rola; a barra inferior é reservada e nunca flutua. Em telas normais a mesa cabe inteira (só a carta se move); em telas baixas ou deitadas ela rola para manter Passar, Segurar e Desfazer ao alcance. */}
      <main ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {view === 'home' && (
          <Home
            onChip={startChip}
            onPrompt={startPrompt}
            onRecent={startRecent}
            onForYou={startFilter}
            onShowcase={startShowcase}
            onCart={cartTab}
            onChipHover={(c) => prefetch({ chip: c.id, max: c.maxPrice })}
            hotCount={hotCount}
            onEnter={() => setAuthOpen(true)}
            onLegal={openLegal}
            onCookies={() => setCookiesOpen(true)}
          />
        )}
        {view === 'legal' && <LegalPageView pageKey={legal} onBack={back} onOpen={openLegal} onEnter={() => setAuthOpen(true)} onCookies={() => setCookiesOpen(true)} />}
        {view === 'deck' && (
          <Deck
            deck={deck.state}
            items={items}
            paused={dealer}
            noticeActive={toast > 0}
            notice={<SavedToast stamp={toast} kind={toastKind} count={cartCount(items)} onOpen={() => openPack()} onUndo={onUndo} onDismiss={dismissSavedToast} />}
            onRecycle={deck.recycleSeen}
            actions={{
              onBack: back,
              onSwipe,
              onUndo,
              onRefine: () => setDealer(true),
              onSimilar: similar,
              onRetry: deck.retry,
              onOpenPack: () => openPack(),
              onRelated: showRelated,
              onHot: () => void deck.dealFilter({}),
              onLoadMore: () => void deck.loadMore(),
              onToggleDisc: toggleDisc,
            }}
          />
        )}
        {view === 'pack' && <PackView items={items} initialTab={packTab} onBack={back} onMore={back} />}
      </main>
      {dockVisibleIn(view) && (
        <BottomNav
          view={view}
          count={cartCount(items)}
          onDiscover={() => tab('home')}
          onTable={tableTab}
          onCart={cartTab}
        />
      )}

      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
      <CookieSheet open={cookiesOpen} onClose={() => setCookiesOpen(false)} onPrivacy={() => openLegal('privacidade')} />
      <DealerDrawer open={dealer} onClose={() => setDealer(false)} filter={deck.state.filter} pitch={deck.state.pitch} hand={items} busy={busy} onApply={applyDealer} />
    </div>
  )
}
