import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { couponPricingForPack } from '../../shared/couponPricing'
import type { PackItem, SharedPackPayload } from '../../shared/types'
import { createSharedPack } from '../lib/api'
import { trackShare } from '../lib/events'
import { coupons, dealWithCoupon } from '../lib/coupons'
import { money, plural } from '../lib/format'
import { groupByStore, packTotals } from '../lib/packGroup'
import { hand } from '../lib/hand'
import type { PackTab } from '../lib/pack'
import { openWhenReady } from '../lib/popup'
import { createPackLinkResolver, forSig, whatsappMessage, whatsappUrl } from '../lib/share'
import { CartItemRow } from './CartItemRow'
import { Icon, StoreBadge } from './ui'
import { SavedAmount } from './DealPrice'

const UNDO_MS = 5000
/** “Limpar” tira vários itens de uma vez: o desfazer fica um pouco mais na tela. */
export const CLEAR_UNDO_MS = 6000

type Undo = { kind: 'one'; item: PackItem } | { kind: 'all'; tab: PackTab; items: PackItem[]; before: PackItem[] }

function packShareSnapshot(items: PackItem[]) {
  const payload = items.map(({ deal, qty }) => ({ deal: couponPricingForPack(dealWithCoupon(deal)), qty }))
  const sig = JSON.stringify(payload.map(({ deal, qty }) => [
    deal.id, qty, deal.price, deal.originalPrice, deal.originalPriceSource, deal.discountPercentage, deal.couponCode, deal.couponDiscountAmount,
  ]))
  return { payload, sig }
}

export function PackView({ items, initialTab = 'buy', onBack, onMore }: { items: PackItem[]; initialTab?: PackTab; onBack: () => void; onMore: () => void }) {
  const [tab, setTab] = useState<PackTab>(initialTab)
  const [mode, setMode] = useState<'store' | 'all'>('store')
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [copiedSig, setCopiedSig] = useState<string | null>(null)
  const copyAttempt = useRef(0)
  const linkAttempt = useRef(0)
  const whatsappAttempt = useRef(0)
  /** Aviso de truncamento do link inline — vinculado à assinatura do Pack em que o link foi criado. */
  const [truncation, setTruncation] = useState<{ sig: string; note: string } | null>(null)
  /** Aviso pontual (ex.: pop-up bloqueado), também vinculado à assinatura. */
  const [hint, setHint] = useState<{ sig: string; text: string } | null>(null)
  /** Cache + criação em andamento: Compartilhar e WhatsApp reaproveitam o mesmo link (uma única gravação). */
  const resolverRef = useRef<ReturnType<typeof createPackLinkResolver> | null>(null)
  resolverRef.current ??= createPackLinkResolver({ createShared: createSharedPack, origin: () => location.origin })
  const [waHref, setWaHref] = useState<{ sig: string; href: string } | null>(null)
  const [undo, setUndo] = useState<Undo | null>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const undoNotice = useRef<HTMLDivElement>(null)
  const undoHovered = useRef(false)
  const headerRef = useRef<HTMLElement>(null)

  const buy = items.filter((i) => !i.bought)
  const done = items.filter((i) => i.bought)
  const shown = tab === 'buy' ? buy : done
  const groups = useMemo(() => groupByStore(shown), [shown])
  const t = packTotals(shown)

  const getShareSig = () => packShareSnapshot(buy).sig
  const sig = useSyncExternalStore(coupons.subscribe, getShareSig, getShareSig)
  const copied = copiedSig === sig

  useEffect(() => () => {
    if (undoTimer.current) clearTimeout(undoTimer.current)
    copyAttempt.current++
    linkAttempt.current++
    whatsappAttempt.current++
  }, [])

  function holdUndo() {
    if (undoTimer.current) clearTimeout(undoTimer.current)
  }

  function scheduleUndoExpiry(ms: number, focused = undoNotice.current?.contains(document.activeElement) ?? false) {
    holdUndo()
    if (undoHovered.current || focused) return
    undoTimer.current = setTimeout(() => setUndo(null), ms)
  }

  function armUndo(u: Undo, ms: number) {
    if (!undo) undoHovered.current = false
    setUndo(u)
    scheduleUndoExpiry(ms)
  }

  function removeWithUndo(item: PackItem) {
    hand.remove(item.deal.id)
    armUndo({ kind: 'one', item }, UNDO_MS)
  }

  /** Limpa só a aba aberta (Comprar ou Comprados) — sem confirmação: o desfazer devolve tudo como estava. */
  function clearTab() {
    if (!shown.length) return
    const before = hand.get()
    hand.removeMany(shown.map((i) => i.deal.id))
    armUndo({ kind: 'all', tab, items: shown, before }, CLEAR_UNDO_MS)
    // O botão some com a lista: devolve o foco para a aba aberta em vez de largá-lo no <body>.
    requestAnimationFrame(() => headerRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus())
  }

  function undoRemove() {
    if (!undo) return
    holdUndo()
    if (undo.kind === 'one') hand.restore(undo.item)
    else hand.restoreMany(undo.items, undo.before)
    setUndo(null)
  }

  /** Cria (ou reaproveita) o link do Pack: KV curto quando disponível, senão payload no hash. */
  async function shareLink({ payload, sig } = packShareSnapshot(buy)) {
    const attempt = ++linkAttempt.current
    setHint(null)
    if (!payload.length) return null
    const r = await resolverRef.current!.resolve(payload, sig)
    if (attempt === linkAttempt.current) setTruncation(r.note ? { sig, note: r.note } : null)
    return { link: r.link.link, payload: payload.slice(0, r.link.included), sig }
  }

  async function share() {
    const attempt = ++copyAttempt.current
    setCopiedSig(null)
    const r = await shareLink()
    if (!r || attempt !== copyAttempt.current) return
    trackShare()
    try {
      await navigator.clipboard.writeText(r.link)
      if (attempt !== copyAttempt.current) return
      setCopiedSig(r.sig)
      setTimeout(() => {
        if (attempt === copyAttempt.current) setCopiedSig(null)
      }, 2500)
    } catch {
      if (attempt === copyAttempt.current) window.prompt('Copie o link da sua mão:', r.link)
    }
  }

  const waFor = (r: { link: string; payload: SharedPackPayload['items'] }) => whatsappUrl(whatsappMessage({ url: r.link, items: r.payload }))

  /**
   * Primeiro toque: a aba nasce sincronamente no gesto (sem tropeçar no bloqueador de pop-ups) e recebe o
   * link do WhatsApp quando ele fica pronto. Se o navegador bloquear mesmo assim, o <a> passa a ter o href
   * final e um aviso pede um novo toque — que navega nativamente.
   */
  async function shareWhatsApp(e: React.MouseEvent<HTMLAnchorElement>) {
    const snapshot = packShareSnapshot(buy)
    if (snapshot.payload.length) trackShare()
    if (waHref?.sig === sig && sig === snapshot.sig) return // href pronto: navegação nativa (target=_blank, noopener)
    e.preventDefault()
    const attempt = ++whatsappAttempt.current
    const result = await openWhenReady(async () => {
      const r = await shareLink(snapshot)
      if (!r) return null
      const href = waFor(r)
      if (attempt === whatsappAttempt.current) setWaHref({ sig: r.sig, href })
      return href
    })
    if (result === 'blocked' && attempt === whatsappAttempt.current) {
      setHint({ sig: snapshot.sig, text: 'Link pronto. Toque em WhatsApp novamente para abrir.' })
    }
  }

  const rows = (list: PackItem[], showStore?: boolean) => list.map((i) => <CartItemRow key={i.deal.id} item={i} showStore={showStore} onRemove={removeWithUndo} />)

  return (
    <div className="anim-fade mx-auto flex min-h-full w-full max-w-2xl flex-col px-4 pb-20">
      {/* Cabeçalho compacto e fixo: barra de 48px (voltar · título · ações) + faixa de 36px (abas · visão). */}
      <header ref={headerRef} className="sticky top-0 z-20 -mx-4 border-b border-line bg-bg px-4">
        <div className="grid h-12 grid-cols-[1fr_auto_1fr] items-center gap-2">
          <button type="button" onClick={onBack} aria-label="Voltar" className="-ml-2 flex h-10 items-center gap-1 justify-self-start rounded-full px-2 text-sm text-muted transition hover:text-ink active:scale-95">
            <Icon.back /> Voltar
          </button>
          <h1 className="text-base font-semibold tracking-tight">Sua mão</h1>
          <div className="-mr-2 flex items-center gap-1 justify-self-end">
            <button
              type="button"
              onClick={share}
              disabled={!buy.length}
              aria-label={copied ? 'Copiado!' : 'Compartilhar'}
              title="Compartilhar"
              className="flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2 text-sm font-medium transition hover:bg-soft active:scale-95 disabled:opacity-30 disabled:hover:bg-transparent"
            >
              {copied ? <><Icon.check className="h-4 w-4" /> Copiado!</> : <Icon.share className="h-5 w-5" />}
            </button>
            {buy.length ? (
              <a
                href={waHref?.sig === sig ? waHref.href : 'https://wa.me/'}
                target="_blank"
                rel="noopener noreferrer"
                onClick={shareWhatsApp}
                aria-label="Enviar minha mão de ofertas pelo WhatsApp"
                title="WhatsApp"
                className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-soft active:scale-95"
              >
                <Icon.whatsapp className="h-5 w-5" />
              </a>
            ) : (
              <button type="button" disabled aria-label="Enviar minha mão de ofertas pelo WhatsApp" title="WhatsApp" className="grid h-10 w-10 place-items-center rounded-full opacity-30">
                <Icon.whatsapp className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
        <div data-cart-strip className="flex h-9 items-center justify-between gap-2">
          <div role="tablist" aria-label="Status" className="flex min-w-0 items-center gap-2.5 text-[13px] leading-none">
            {([['buy', `Comprar (${buy.length})`], ['done', `Comprados (${done.length})`]] as const).map(([k, l]) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap border-b-2 px-0 font-medium leading-none transition ${tab === k ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink'}`}
              >{l}</button>
            ))}
          </div>
          <div role="tablist" aria-label="Agrupamento" className="flex h-8 shrink-0 items-center rounded-full bg-soft p-0.5 text-xs leading-none">
            {([['store', 'Lojas'], ['all', 'Lista']] as const).map(([k, l]) => (
              <button
                key={k}
                role="tab"
                aria-selected={mode === k}
                onClick={() => setMode(k)}
                className={`inline-flex h-full shrink-0 items-center whitespace-nowrap rounded-full px-2.5 font-medium leading-none transition ${mode === k ? 'bg-ink text-bg' : 'text-muted'}`}
              >{l}</button>
            ))}
          </div>
        </div>
      </header>
      {buy.length > 0 && <p className="mt-2 text-xs text-muted">Ofertas que você segurou.</p>}
      {forSig(truncation, sig) && <p className="mt-2 text-xs text-muted">{truncation!.note}</p>}
      {forSig(hint, sig) && <p role="status" className="mt-2 text-xs text-muted">{hint!.text}</p>}

      {shown.length > 0 && (
        <div className="mt-3 rounded-2xl border border-line bg-card p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 truncate text-xs font-semibold uppercase tracking-widest text-muted">{plural(t.count, 'carta', 'cartas')} · {plural(groups.length, 'loja', 'lojas')}</div>
            {/* Ação destrutiva quieta: visível, mas sem peso; um toque limpa e o desfazer segura o erro. */}
            <button
              type="button"
              data-clear-tab
              onClick={clearTab}
              aria-label={tab === 'buy' ? `Limpar mão (${plural(shown.length, 'oferta', 'ofertas')})` : `Limpar comprados (${plural(shown.length, 'carta', 'cartas')})`}
              className="relative -my-2 -mr-2 inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium leading-none text-muted transition hover:bg-soft hover:text-ink active:scale-95 after:absolute after:-inset-x-1 after:-inset-y-1 after:content-['']"
            >
              <Icon.trash className="h-3.5 w-3.5" /> {tab === 'buy' ? 'Limpar mão' : 'Limpar'}
            </button>
          </div>
          {/* Total e economia nunca quebram por dentro: se não couberem lado a lado, a economia desce inteira. */}
          <div data-cart-total className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <div className="whitespace-nowrap font-mono text-3xl font-semibold tabular-nums tracking-tight">{money(t.subtotal)}</div>
            {t.saved > 0 && <SavedAmount value={t.saved} className="whitespace-nowrap text-sm font-semibold tabular-nums tracking-tight text-accent" />}
          </div>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="grid flex-1 place-items-center py-24 text-center">
          <div>
            <div className="text-5xl text-muted" aria-hidden>♣</div>
            <p className="mt-4 text-base font-medium">{tab === 'buy' ? (done.length ? 'Tudo comprado por aqui.' : 'Sua mão está vazia.') : 'Nada comprado ainda.'}</p>
            <p className="mt-1 text-sm text-muted">{tab === 'buy' ? (done.length ? 'Suas cartas compradas continuam na aba Comprados.' : 'Segure ofertas da mesa e elas aparecem aqui.') : 'Marque as cartas como compradas e elas aparecem aqui.'}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              {tab === 'buy' && done.length > 0 && <button type="button" onClick={() => setTab('done')} className="rounded-full border border-ink px-5 py-3 text-sm font-semibold">Ver comprados</button>}
              <button type="button" onClick={onMore} className="rounded-full bg-ink px-5 py-3 text-sm font-semibold text-bg">Voltar às ofertas</button>
            </div>
          </div>
        </div>
      ) : mode === 'all' ? (
        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {rows(shown, true)}
        </ul>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {groups.map((g) => {
            const gt = packTotals(g.items)
            const isClosed = closed.has(g.key)
            return (
              <section key={g.key} className="overflow-hidden rounded-2xl border border-line bg-card">
                <button
                  type="button"
                  aria-expanded={!isClosed}
                  onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n })}
                  className="flex w-full items-center gap-3 p-4 text-left"
                >
                  <StoreBadge brand={g.brand} name={g.name} size={34} />
                  <div className="min-w-0 flex-1">
                    <div data-store-group-name className="line-clamp-2 break-words font-semibold leading-tight">{g.name}</div>
                    <div className="truncate font-mono text-xs text-muted">{g.domain} · {plural(g.items.length, 'carta', 'cartas')}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="whitespace-nowrap font-mono text-sm font-semibold">{money(gt.subtotal)}</div>
                    {/* Compacto (“−R$ 134,10”) para o nome da loja caber inteiro em 360px; o texto completo fica no rótulo acessível. */}
                    {gt.saved > 0 && <div data-group-saved title={`${money(gt.saved)} a menos`} aria-label={`${money(gt.saved)} a menos`} className="whitespace-nowrap text-xs font-semibold tabular-nums text-accent">−{money(gt.saved)}</div>}
                  </div>
                  <Icon.chevron className={`h-4 w-4 shrink-0 text-muted transition ${isClosed ? '-rotate-90' : ''}`} />
                </button>
                {!isClosed && <ul className="divide-y divide-line border-t border-line">{rows(g.items)}</ul>}
              </section>
            )
          })}
        </div>
      )}

      {shown.length > 0 && (
        <p className="mt-3 px-1 text-center text-xs leading-snug text-muted">
          Arraste pro lado para remover ou marcar comprado
        </p>
      )}

      {undo && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--dock-h)+0.75rem)] z-40 flex justify-center px-4" role="status" aria-live="polite">
          <div
            ref={undoNotice}
            onPointerEnter={(event) => {
              if (event.pointerType === 'touch') return
              undoHovered.current = true
              holdUndo()
            }}
            onPointerLeave={(event) => {
              if (event.pointerType === 'touch') return
              undoHovered.current = false
              scheduleUndoExpiry(UNDO_MS)
            }}
            onFocus={holdUndo}
            onBlur={(event) => scheduleUndoExpiry(UNDO_MS, event.currentTarget.contains(event.relatedTarget))}
            className="pointer-events-auto flex min-h-11 items-center gap-1 rounded-full bg-ink pl-4 pr-1.5 text-sm font-medium text-bg shadow-card"
          >
            {undo.kind === 'one' ? 'Oferta removida' : `${undo.tab === 'buy' ? 'Ofertas removidas da sua mão' : 'Comprados limpos'} · ${plural(undo.items.length, undo.tab === 'buy' ? 'oferta' : 'carta', undo.tab === 'buy' ? 'ofertas' : 'cartas')}`}
            <button type="button" onClick={undoRemove} className="min-h-11 rounded-full px-3 font-semibold underline underline-offset-4">Desfazer</button>
          </div>
        </div>
      )}
    </div>
  )
}
