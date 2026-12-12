import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type CSSProperties, type PointerEvent } from 'react'
import { displayTitle } from '../../../shared/title'
import type { PublicDeal } from '../../../shared/types'
import { prefetchCoupons, useCouponDeal } from '../../lib/coupons'
import { holdDeal, passDeal, undoDecision } from '../../lib/decide'
import { flyOut } from '../../lib/fling'
import { money, savedOf } from '../../lib/format'
import { HERO_MIN_EDGE } from '../../../shared/productImage'
import { arrowKeysBlocked } from '../../lib/globalKeys'
import { hintSeen, markHintSeen } from '../../lib/hint'
import { FLICK_MAX_IDLE_MS, swipeCue, swipeDecision } from '../../lib/swipe'
import { reducedMotion } from '../../lib/theme'
import type { Profile } from '../../lib/tasteProfile'
import { SwipeBadge, SwipeEdge } from '../DealCard'
import { CouponPriceLabel, OriginalPrice, SavedAmount, priceDisplay } from '../DealPrice'
import { ProductPhoto } from '../ProductPhoto'
import { CouponChip, Icon, PriceBadge, ShuffleStage, StoreBadge, useMinimumShuffle } from '../ui'

type Props = {
  profile: Profile
  /** `null` = carregando; `[]` = nada para mostrar. */
  deals: PublicDeal[] | null
  /** A 1ª carta veio mesmo do gosto: só então o rótulo “Pra você” e o motivo valem. */
  leaned: boolean
  onOpen: (d: PublicDeal) => void
  onNeedMore: () => void
  more: boolean
  paging: boolean
  /** “Salvo no carrinho” → abre o carrinho. */
  onCart: () => void
}

/* Poses do leque: 0 = topo, 1 e 2 = cartas atrás, que espiam pelas bordas. Interpolam enquanto a de cima sai. */
const POSE = [
  { x: 0, y: 0, r: 0, s: 1 },
  { x: 11, y: -9, r: 3.2, s: 0.965 },
  { x: -12, y: -17, r: -3.6, s: 0.93 },
]
const mix = (a: number, b: number, t: number) => a + (b - a) * t
/** Volta ao centro e subida das cartas de trás: ease-out (nunca ease-in) e nada durante o arrasto. */
const SETTLE = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
/** Graus de inclinação por px de arrasto: proporcional ao deslocamento, como na Mesa. */
const TILT_PER_PX = 0.055
const NOTICE_MS = 4000

type Phase = 'idle' | 'drag' | 'settle'

const topTransform = (dx: number) => `translate3d(${dx}px, 0px, 0) rotate(${dx * TILT_PER_PX}deg) scale(1)`

function poseStyle(role: number, p: number, dx: number, phase: Phase, still: boolean): CSSProperties {
  const here = POSE[role]
  const dest = POSE[Math.max(0, role - 1)]
  const t = role === 0 ? 0 : p
  const x = role === 0 ? dx : mix(here.x, dest.x, t)
  const y = mix(here.y, dest.y, t)
  const r = role === 0 ? dx * TILT_PER_PX : mix(here.r, dest.r, t)
  const s = mix(here.s, dest.s, t)
  return {
    transform: `translate3d(${x}px, ${y}px, 0) rotate(${r}deg) scale(${s})`,
    transition: still || phase === 'drag' ? 'none' : SETTLE,
    zIndex: 3 - role,
  }
}

type Decision = { deal: PublicDeal; dir: 'left' | 'right'; cycle: number }
type Ghost = { n: number; deal: PublicDeal; dir: 'left' | 'right'; from: string; vx: number }
type Gesture = { id: number; x: number; y: number; w: number; dx: number; lx: number; lt: number; vx: number; intent: 'pending' | 'swipe' | 'scroll' }

/**
 * Vitrine viva da Home: 3 cartas em leque, a de cima é uma oferta REAL e funciona como a Mesa. Arrastar para a direita
 * (ou →) põe no carrinho; para a esquerda (ou ←) passa; Desfazer (ou Z) volta atrás. Tocar abre
 * a Mesa nesta carta. Funciona sem conta: o carrinho é local. Leve de propósito (não é a DealCard).
 */
export function DealShowcase({ profile, deals, leaned, onOpen, onNeedMore, more, paging, onCart }: Props) {
  const priceNoteId = useId()
  const [history, setHistory] = useState<Decision[]>([])
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const [returned, setReturned] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ stamp: number; title: string } | null>(null)
  const [hint, setHint] = useState(() => !hintSeen())
  const [dx, setDx] = useState(0)
  const [phase, setPhase] = useState<Phase>('idle')
  const [cycle, setCycle] = useState(0)
  const [shuffling, setShuffling] = useState(false)
  const gesture = useRef<Gesture | null>(null)
  const clickBlocked = useRef(false)
  const dxRef = useRef(0)
  const frame = useRef<number | null>(null)
  const ghostN = useRef(0)
  const topEl = useRef<HTMLDivElement>(null)
  const refocus = useRef(false)
  const shuffleTimer = useRef<number | null>(null)

  // Congela a ordem visível e só acrescenta ofertas novas ao fim. Segurar/passar aprende o gosto,
  // e páginas novas podem chegar durante o gesto sem trocar as cartas que já estão na vitrine.
  const frozen = useRef<PublicDeal[] | null>(null)
  if (deals?.length) {
    if (frozen.current === null) frozen.current = deals
    else {
      const known = new Set(frozen.current.map((deal) => deal.id))
      frozen.current = [...frozen.current, ...deals.filter((deal) => !known.has(deal.id))]
    }
  }
  const source = frozen.current ?? deals
  const decided = new Set(history.filter((h) => h.cycle === cycle).map((h) => h.deal.id))

  // Foto que não carrega (CDN fora do ar, bloqueio) sai da vitrine: a próxima oferta sobe em vez de uma placa cinza.
  // Se NENHUMA carrega, mostramos as ofertas mesmo assim, com a marca da loja no lugar da foto.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const recentCount = Math.min(3, Math.max(0, (source?.length ?? 0) - 1))
  const recent = recentCount ? new Set(history.slice(-recentCount).map((h) => h.deal.id)) : new Set<string>()
  const open = (source ?? []).filter((d) => !decided.has(d.id) && !(cycle > 0 && recent.has(d.id)))
  const usable = open.filter((d) => !failed.has(d.id))
  const list = usable.length ? usable : open
  const allFailed = !!open.length && !usable.length
  const n = list.length
  const cards = list.slice(0, 3).map((deal, role) => ({ deal, role }))
  const [first, second, third] = cards.map(({ deal }) => deal)
  const finished = !!source?.length && n === 0 && !more && !paging
  const pagingShuffle = useMinimumShuffle(deals !== null && n === 0 && (more || paging))
  const still = reducedMotion()
  const progress = Math.min(1, Math.abs(dx) / 140)

  useEffect(() => {
    void prefetchCoupons([first, second, third].filter((deal): deal is PublicDeal => !!deal))
  }, [first, second, third])
  useEffect(() => {
    if (n <= 3 && more && !paging) onNeedMore()
  }, [n, more, paging, onNeedMore])
  useEffect(() => {
    if (!finished || shuffleTimer.current !== null) return
    setShuffling(true)
    shuffleTimer.current = window.setTimeout(() => {
      shuffleTimer.current = null
      setCycle((value) => value + 1)
      setShuffling(false)
    }, still ? 0 : 1150)
  }, [finished, still])
  useEffect(() => {
    if (refocus.current) topEl.current?.focus({ preventScroll: true })
    refocus.current = false
  }, [first?.id])
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(t)
  }, [notice])
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    if (shuffleTimer.current !== null) window.clearTimeout(shuffleTimer.current)
  }, [])

  const dropIfOthersRemain = (id: string) => setFailed((f) => {
    if (f.has(id)) return f
    const next = new Set(f).add(id)
    const remaining = open.filter((d) => !next.has(d.id))
    return remaining.length ? next : f
  })
  const onImageError = (id: string) => setFailed((f) => (f.has(id) ? f : new Set(f).add(id)))

  const flushDx = (x: number) => {
    dxRef.current = x
    setDx(x)
  }
  const settle = () => {
    setPhase(still ? 'idle' : 'settle')
    flushDx(0)
  }

  /** Confirma NA HORA (carrinho e selo já mudam) e deixa a saída animada para uma carta fantasma. */
  const decide = (dir: 'left' | 'right', vx = 0, fromDx = dxRef.current) => {
    const deal = list[0]
    if (!deal) return
    if (hint) {
      setHint(false)
      markHintSeen()
    }
    if (document.activeElement === topEl.current) refocus.current = true
    if (dir === 'right') holdDeal(deal)
    else passDeal(deal)
    setHistory((h) => [...h, { deal, dir, cycle }])
    setReturned(null)
    setNotice(dir === 'right' ? { stamp: Date.now(), title: displayTitle(deal.title) } : null)
    if (!still) setGhosts((g) => [...g, { n: ++ghostN.current, deal, dir, from: topTransform(fromDx), vx }])
    gesture.current = null
    flushDx(0)
    setPhase('idle')
  }

  const undo = () => {
    const last = history.at(-1)
    if (!last) return
    undoDecision(last.deal, last.dir)
    setHistory((h) => h.slice(0, -1))
    setReturned(last.deal.id)
    setNotice(null)
    setGhosts([])
    flushDx(0)
    setPhase('idle')
  }

  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (e.isPrimary === false || gesture.current) return
    clickBlocked.current = false
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, w: e.currentTarget.getBoundingClientRect().width || 320, dx: 0, lx: e.clientX, lt: performance.now(), vx: 0, intent: 'pending' }
  }
  const move = (e: PointerEvent<HTMLElement>) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id || g.intent === 'scroll') return
    const now = performance.now()
    if (g.intent === 'pending') {
      const ax = Math.abs(e.clientX - g.x)
      const ay = Math.abs(e.clientY - g.y)
      if (Math.hypot(ax, ay) < 8) return
      if (e.pointerType !== 'mouse' && ax <= ay * 1.2) {
        g.intent = 'scroll'
        return
      }
      g.intent = 'swipe'
      clickBlocked.current = true
      // A carta começa a seguir o dedo sem salto, mas só descontamos a folga do toque (≤10 px): um primeiro
      // movimento grande (arremesso rápido) conta inteiro.
      const lead = e.clientX - g.x
      g.x += Math.sign(lead) * Math.min(Math.abs(lead), 10)
      g.lx = e.clientX
      g.lt = now
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId)
      } catch {
        /* alvo sem captura */
      }
      setPhase('drag')
    }
    g.dx = e.clientX - g.x
    g.vx = 0.6 * ((e.clientX - g.lx) / Math.max(1, now - g.lt)) + 0.4 * g.vx
    g.lx = e.clientX
    g.lt = now
    dxRef.current = g.dx
    if (frame.current === null) {
      frame.current = requestAnimationFrame(() => {
        frame.current = null
        setDx(dxRef.current)
      })
    }
  }
  const finish = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    gesture.current = null
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current)
      frame.current = null
    }
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId)
    } catch {
      /* já solto */
    }
    if (g.intent !== 'swipe') return
    // Cancelado (o navegador assumiu o gesto, a aba perdeu o foco) nunca confirma: a carta só volta.
    if (cancelled) return settle()
    const idleMs = performance.now() - g.lt
    const dir = swipeDecision({ dx: g.dx, vx: g.vx, width: g.w, idleMs })
    if (dir) decide(dir, idleMs <= FLICK_MAX_IDLE_MS ? g.vx : 0, g.dx)
    else settle()
  }

  // ← → e Z valem sem a carta focada (desktop), com o mesmo significado da Mesa.
  const keyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => {})
  keyRef.current = (e) => {
    if (arrowKeysBlocked(e)) return
    if (e.key === 'ArrowRight' && n) decide('right')
    else if (e.key === 'ArrowLeft' && n) decide('left')
    else if ((e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') && history.length) undo()
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const personal = profile.label === 'Pra você' && leaned
  const label = personal ? 'Pra você' : 'Em alta agora'
  const dragCue = swipeCue(dx, 320)
  const right = dx > 0
  const cueStyle = (side: 'right' | 'left', badge: boolean): CSSProperties => {
    const active = side === 'right' ? right : dx < 0
    const p = active ? dragCue.p : 0
    const fade = phase === 'drag' || still ? 'none' : 'opacity 200ms var(--ease), transform 200ms var(--ease)'
    return badge
      ? { opacity: p, transform: `scale(${active && dragCue.armed ? 1.08 : 0.6 + 0.4 * p})`, transition: fade }
      : { opacity: p * 0.9, transition: fade }
  }

  return (
    <section aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col lg:w-full lg:max-w-[26rem] lg:justify-self-end">
      <div className="relative flex min-h-7 items-center justify-between gap-3 px-4 lg:px-0">
        <h2 className="truncate text-[13px] font-semibold leading-5 tracking-[-0.005em]">
          {label}
          {personal && profile.reason && <span className="font-normal text-muted"> · {profile.reason}</span>}
        </h2>
        {hint && n > 0 && <span aria-hidden className="shrink-0 text-xs text-muted">← passar · segurar →</span>}
        <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-4 inset-y-0 grid place-items-center lg:inset-x-0">
          {notice && (
            <div key={notice.stamp} data-notice="held" className="anim-fade pointer-events-auto flex h-8 max-w-full items-center rounded-full border border-line bg-soft px-1 text-[13px] font-medium text-ink shadow-sm">
              <button type="button" onClick={onCart} aria-label={`Abrir sua mão: ${notice.title}`} className="flex h-8 min-w-0 items-center gap-1.5 rounded-full pl-2.5 pr-2">
                <Icon.check className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">Na sua mão</span>
              </button>
              <button type="button" onClick={undo} className="h-8 shrink-0 rounded-full px-2.5 font-semibold underline underline-offset-4">Desfazer</button>
            </div>
          )}
        </div>
      </div>

      <div className="relative mx-auto mt-1 min-h-64 w-full max-w-md flex-1 px-4 [perspective:1100px] lg:mx-0 lg:h-[clamp(22rem,54dvh,32rem)] lg:flex-none">
        <div className="absolute inset-0 mx-auto h-full max-w-sm">
          {deals === null && <Frame skeleton />}
          {pagingShuffle && <ShuffleStage label="Embaralhando mais ofertas…" className="absolute inset-0" />}
          {deals !== null && !source?.length && !paging && (
            <Frame>
              <p className="m-auto max-w-[14rem] px-4 text-center text-sm text-muted">As ofertas estão chegando. Toque numa categoria para começar.</p>
            </Frame>
          )}
          {(finished || shuffling) && <ShuffleStage label="Embaralhando mais ofertas…" className="absolute inset-0" />}
          {[...cards].reverse().map(({ deal, role }) => {
            const top = role === 0
            return (
              <div
                key={deal.id}
                aria-hidden={top ? undefined : true}
                style={poseStyle(role, progress, dx, phase, still)}
                className={`absolute inset-0 select-none ${top ? '' : 'pointer-events-none'}${top && returned === deal.id ? ' anim-deal-in' : ''}`}
              >
                {/* A carta de trás se revela conforme a de cima sai: o arrasto já mostra a próxima oferta de verdade. */}
                <DealFace
                  deal={deal}
                  priceNoteId={top ? priceNoteId : undefined}
                  noPhoto={allFailed}
                  onError={() => onImageError(deal.id)}
                  onSoft={() => dropIfOthersRemain(deal.id)}
                  reveal={top ? 1 : role === 1 ? progress : 0}
                  fade={phase !== 'drag'}
                  hasMore={n > 1}
                  interactive={top ? {
                    ref: topEl,
                    role: 'button',
                    tabIndex: 0,
                    onClick: () => {
                      if (clickBlocked.current) return void (clickBlocked.current = false)
                      onOpen(deal)
                    },
                    onPointerDown: down,
                    onPointerMove: move,
                    onPointerUp: (e) => finish(e, false),
                    onPointerCancel: (e) => finish(e, true),
                    // O toque nasce capturado pela foto e a captura passa para a carta ao travar o eixo: só a perda da CARTA cancela.
                    onLostPointerCapture: (e) => { if (e.target === e.currentTarget) finish(e, true) },
                    onKeyDown: (e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      onOpen(deal)
                    },
                  } : undefined}
                />
                {top && (
                  <>
                    <SwipeEdge hold style={cueStyle('right', false)} />
                    <SwipeEdge hold={false} style={cueStyle('left', false)} />
                    <SwipeBadge hold style={cueStyle('right', true)} armed={right && dragCue.armed} />
                    <SwipeBadge hold={false} style={cueStyle('left', true)} armed={dx < 0 && dragCue.armed} />
                  </>
                )}
              </div>
            )
          })}
          {ghosts.map((g) => (
            <ShowcaseGhost key={g.n} {...g} allFailed={allFailed} onDone={() => setGhosts((all) => all.filter((x) => x.n !== g.n))} />
          ))}
        </div>
      </div>

    </section>
  )
}

/** Carta que sai: nasce onde o gesto a largou, voa com a velocidade do dedo e some (ver `flyOut`). Só movimento. */
function ShowcaseGhost({ deal, dir, from, vx, allFailed, onDone }: Ghost & { allFailed: boolean; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  useLayoutEffect(() => {
    const el = ref.current
    return el ? flyOut(el, { dir, vx, from, onDone: () => done.current() }) : undefined
  }, [dir, vx, from])
  const hold = dir === 'right'
  return (
    <div ref={ref} aria-hidden data-showcase-ghost className="pointer-events-none absolute inset-0 select-none will-change-transform" style={{ transform: from, transformOrigin: '50% 100%', zIndex: 5 }}>
      <DealFace deal={deal} noPhoto={allFailed} onError={() => undefined} reveal={1} fade={false} hasMore />
      <SwipeEdge hold={hold} style={{ opacity: 1 }} />
      <SwipeBadge hold={hold} armed style={{ opacity: 1, transform: 'scale(1)' }} />
    </div>
  )
}

/** Moldura vazia (carregando / sem ofertas), com a mesma geometria da carta: nada pula quando a oferta chega. */
function Frame({ skeleton, children }: { skeleton?: boolean; children?: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col rounded-[22px] border border-line bg-card p-2 shadow-card">
      <div className={`flex min-h-0 flex-1 rounded-2xl bg-soft ${skeleton ? 'animate-pulse' : ''}`}>{children}</div>
      <div className="h-20" />
    </div>
  )
}

/** Rosto da carta: foto (única cor, junto do desconto), loja, preço. Monocromático em volta. */
function DealFace({ deal: offer, priceNoteId, noPhoto, onError, onSoft, reveal, fade, hasMore, interactive }: {
  deal: PublicDeal; priceNoteId?: string; noPhoto?: boolean; onError: () => void; onSoft?: () => void; reveal: number; fade: boolean; hasMore: boolean; interactive?: ComponentPropsWithRef<'div'>
}) {
  const deal = useCouponDeal(offer)
  const [ready, setReady] = useState(false)
  const { original, couponLabel, couponTone, badge } = priceDisplay(deal)
  const title = displayTitle(deal.title)
  const label = `Abrir a mesa começando em ${title}, ${money(deal.price)}${couponLabel ? ` ${couponLabel}` : ''}${hasMore ? '. Setas: ← passa, → segura.' : ''}`
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[22px] border border-line bg-card p-2 shadow-card">
      <div
        {...interactive}
        aria-label={interactive ? label : undefined}
        aria-describedby={priceNoteId}
        className={`flex min-h-0 flex-1 flex-col ${interactive ? 'cursor-pointer touch-pan-y rounded-2xl text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink' : ''}`}
      >
        {/* Cartas de trás ficam em branco (só a moldura espia); a foto já carrega escondida e aparece quando a carta sobe. */}
        <div className={`relative min-h-0 flex-1 overflow-hidden rounded-2xl bg-white`} style={{ opacity: reveal, transition: fade ? 'opacity 300ms' : 'none' }}>
          {!ready && !noPhoto && <div aria-hidden className="absolute inset-0 animate-pulse bg-soft" />}
          {noPhoto && <span aria-hidden className="absolute inset-0 grid place-items-center"><StoreBadge brand={deal.store.brand} name={deal.store.name} size={64} /></span>}
          {!noPhoto && (
            <div className={`absolute inset-0 transition-opacity duration-300 ${ready ? 'opacity-100' : 'opacity-0'}`}>
              <ProductPhoto
                src={deal.imageUrl}
                alt=""
                store={deal.store}
                sizes="(min-width: 64rem) 26rem, 21rem"
                eager={!!interactive}
                fetchPriority={interactive ? 'high' : 'low'}
                padClassName="px-1.5 pb-1.5 pt-9"
                trim
                onError={onError}
                onReady={(edge) => {
                  setReady(true)
                  if (interactive && edge < HERO_MIN_EDGE) onSoft?.()
                }}
              />
            </div>
          )}
          <PriceBadge badge={badge} className="absolute left-2.5 top-2.5 z-10 max-w-[calc(100%-4.5rem)] text-sm" />
          <span className="absolute right-2.5 top-2.5 rounded-md bg-white p-px shadow-[0_0_0_1px_rgb(0_0_0/0.08)]">
            <StoreBadge brand={deal.store.brand} name={deal.store.name} size={22} />
          </span>
        </div>
        <div className="flex min-h-16 shrink-0 items-center gap-3 px-2 py-1.5" style={{ opacity: reveal, transition: fade ? 'opacity 300ms' : 'none' }}>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs leading-4 text-muted">{title}</p>
            {/* Uma linha só (quebra apenas em valores muito grandes): preço, preço antigo riscado e economia. */}
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
              <span className="text-xl font-bold leading-6 tracking-[-0.03em] tabular-nums">{money(deal.price)}</span>
              <CouponPriceLabel label={couponLabel} tone={couponTone} />
              <OriginalPrice value={original} size="text-xs" compact />
              {savedOf(deal) > 0 ? <SavedAmount value={savedOf(deal)} className="text-[13px] font-semibold tabular-nums tracking-tight text-accent" /> : null}
            </p>
            <p id={priceNoteId} className="text-xs leading-4 text-muted">Confira o preço final na loja.</p>
          </div>
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink text-bg">
            <Icon.arrow />
          </span>
        </div>
      </div>
      {interactive && <CouponChip code={deal.couponCode} className="-my-1 self-start px-2" />}
    </div>
  )
}
