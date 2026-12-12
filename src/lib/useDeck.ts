import { useCallback, useEffect, useRef, useState } from 'react'
import type { DealFilter, DealSource, DealsResponse, MatchQuality, PublicDeal, StoreSearchLink } from '../../shared/types'
import { classifyCategory } from '../../shared/categories'
import { chipById } from '../../shared/chips'
import { hasVerifiableDiscount } from '../../shared/discount'
import { similarEnough } from '../../shared/relevance'
import { matchesRelaxationAnchor, relaxationLadder } from '../../shared/relaxQuery'
import { displayQuery } from '../../shared/text'
import { askDealer, getDeals } from './api'
import { dealKeys } from './deckOfferIdentity'
import { holdDeal, passDeal, undoDecision } from './decide'
import { folded, hand } from './hand'
import { trackDeal } from './events'
import { DWELL_MS, rerankQueue } from './ranker'
import { tasteStore } from './tasteProfile'
import { reducedMotion } from './theme'

export type DeckState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  filter: DealFilter
  pitch?: string
  /** A busca como a pessoa digitou (com acentos e caixa), só para exibir; o termo de busca em `filter.q` é normalizado. */
  queryText?: string
  fromSimilar?: boolean
  queue: PublicDeal[]
  /** Feed Em alta vazio porque todas as ofertas da resposta já foram decididas na Home. */
  recyclePool?: PublicDeal[]
  next: string | null
  more: boolean
  pagingPaused?: boolean
  stale?: string
  relaxed?: 'free' | 'disc' | null
  source?: DealSource
  error?: string
  total: number
  /** Só em buscas: o que o servidor achou (exatas / parecidas). */
  matchQuality?: MatchQuality
  exactMatches?: number
  relatedMatches?: number
  /** Só em buscas: cartas escondidas por falta de desconto comprovado (para o vazio explicar). */
  hiddenNoDiscount?: number
  /** Busca fina: ids das cartas parecidas (com desconto comprovado) emendadas depois das exatas; o aviso na mesa segue a carta do topo. */
  similar?: string[]
  /** Busca com desconto obrigatório: o reabastecimento (variações, categoria) também só aceita carta com desconto comprovado. */
  discountOnly?: boolean
  /**
   * Continuação automática: ids das “parecidas” emendadas no fim de uma busca com exatas (nada de parede no meio do swipe).
   * O aviso na mesa segue a carta do topo — se ela é da continuação, avisamos; depois de um “desfazer” volta a ser exata.
   */
  tail?: string[]
  /** Cartas da escada de consulta (`widen`): id → consulta alargada (ou categoria) que as trouxe, para o aviso na mesa. */
  relaxedFrom?: Record<string, string>
  /** Busca vazia ou fina: links de saída para a busca nas lojas grandes (vêm do servidor, nunca entram na fila). */
  storeSearch?: StoreSearchLink[]
  relatedFailed?: boolean
  /** Quantas jogadas o “Desfazer” ainda desfaz. Vive no estado (e não só no ref) para a mesa mostrar o botão em qualquer tela. */
  undoable?: number
  lastCard?: PublicDeal
  /**
   * Fim do reabastecimento automático (próxima página → consulta alargada → parecidas → categoria). Pegajoso: depois de `true`
   * a mesa não pede mais nada até começar outra mão. `false` com a fila vazia = ainda há o que buscar (mostra o carregando).
   */
  exhausted?: boolean
}

/** Teto de cada reabastecimento: parecidas são reforço, não um feed infinito de ruído. */
export const TAIL_MAX = 24
/** O deck pede mais cartas quando restam, no máximo, estas (3–5 cartas de folga cobrem a ida ao servidor). */
export const REFILL_AT = 5
const MAX_EMPTY_PAGES = 3
export const REFILL_MAX_HOPS = 4

/** Uma busca com parecidas ainda não mostradas (a janela inicial não era já a das parecidas) pode emendá-las. */
export function canContinueWithRelated(s: Pick<DeckState, 'filter' | 'matchQuality' | 'relatedMatches' | 'tail'>): boolean {
  return !!s.filter.q && !s.filter.related && !s.tail && (s.relatedMatches ?? 0) > 0 && s.matchQuality !== 'related'
}

/** Busca livre (fora de “Parecidos”): sem exatas, a consulta alarga sozinha (`shared/relaxQuery.ts`). */
export const canWiden = (s: Pick<DeckState, 'filter' | 'fromSimilar'>): boolean => !!s.filter.q && !s.filter.related && !s.fromSimilar

const refillApplies = (s: Pick<DeckState, 'filter' | 'fromSimilar' | 'matchQuality' | 'relatedMatches' | 'tail'>) =>
  canWiden(s) || canContinueWithRelated(s) || !s.filter.q && !!chipById(s.filter.chip)?.terms.length

/** Ainda há degrau de reabastecimento a tentar nesta mão? (`exhausted` só vira `true` pelo próprio reabastecimento; ausente = não se sabe, tratado como fim.) */
export const refillPending = (s: Pick<DeckState, 'filter' | 'fromSimilar' | 'matchQuality' | 'relatedMatches' | 'tail' | 'exhausted'>): boolean =>
  s.exhausted === false && (refillApplies(s) || !!s.tail)

type DeckSnapshot = DeckState & {
  seenKeys: ReadonlySet<string>
  pageProgress: { cursors: ReadonlySet<string>; emptyPages: number }
}

const initial: DeckSnapshot = {
  status: 'idle', filter: {}, queue: [], next: null, more: false, total: 0, undoable: 0, exhausted: true,
  seenKeys: new Set(), pageProgress: { cursors: new Set(), emptyPages: 0 },
}

type Stage = { kind: 'related' | 'widen' | 'category'; filter: DealFilter; cursor: string | null; cursors: Set<string>; emptyPages: number; finished: boolean }
type Refill = { stages: Stage[] | null; done: boolean; busy: boolean }
const newRefill = (): Refill => ({ stages: null, done: false, busy: false })

/** Após as páginas originais: variações da consulta, parecidas e, por fim, a categoria. */
function stagesFor(s: Pick<DeckState, 'filter' | 'fromSimilar' | 'matchQuality' | 'relatedMatches' | 'tail'>): Stage[] {
  const stage = (kind: Stage['kind'], filter: DealFilter): Stage => (
    { kind, filter, cursor: null, cursors: new Set(), emptyPages: 0, finished: false }
  )
  const chip = chipById(s.filter.chip)
  if (!s.filter.q && chip?.terms.length) {
    return chip.terms.map((q) => stage('category', { ...s.filter, q, chip: undefined }))
  }
  const variants = canWiden(s) ? relaxationLadder(s.filter.q ?? '') : []
  const stages = variants.flatMap((step) => (
    step.kind === 'query' ? [stage('widen', { ...s.filter, q: step.q })] : []
  ))
  if (canContinueWithRelated(s)) stages.push(stage('related', { ...s.filter, related: true }))
  for (const step of variants) {
    if (step.kind === 'category') stages.push(stage('widen', { ...s.filter, q: undefined, chip: step.chip }))
  }
  return stages
}

type Move = { deal: PublicDeal; dir: 'left' | 'right' }
type DeckRequest = () => Promise<{ res: DealsResponse; filter: DealFilter; pitch?: string; text?: string }>
type Request = { filter: DealFilter; job: DeckRequest; origins?: Set<string> }

/** Estado do deck: dá a mão, mantém a fila, busca mais cartas em silêncio e permite desfazer. */
export function useDeck() {
  const [s, setS] = useState(initial)
  const sRef = useRef(s)
  sRef.current = s
  const history = useRef<Move[]>([])
  const gen = useRef(0)
  /** Reabastecimento da mão atual (nunca toca no histórico de “desfazer”). */
  const refill = useRef<Refill>(newRefill())
  const previousHand = useRef<{ state: DeckSnapshot; request: Request | null } | null>(null)
  /** Quando a carta de cima apareceu (dwell ≥ 4 s é um sinal fraco de interesse). */
  const shownAt = useRef(Date.now())
  const recycleTimer = useRef<number | null>(null)
  /** Última requisição de mão (filtro + como buscar): o “Tentar de novo” repete exatamente o pedido original. */
  const lastRequest = useRef<Request | null>(null)

  const fresh = (res: DealsResponse, exclude?: ReadonlySet<string>, accepts?: (deal: PublicDeal) => boolean) => {
    const origins = lastRequest.current?.origins
    // Sequência de Parecidos: além de omitir a carta de origem, exige afinidade real com o termo (sem deriva de categoria).
    const anchor = origins ? lastRequest.current?.filter.q : undefined
    const ids = new Set<string>()
    const positions = new Map<string, number>()
    const queue: PublicDeal[] = []
    for (const deal of res.deals) {
      const [id, offer] = dealKeys(deal)
      if (hand.has(deal.id) || folded.set.has(deal.id) || ids.has(deal.id)) continue
      if (exclude?.has(id) || exclude?.has(offer) || origins?.has(id) || origins?.has(offer)) continue
      if ((anchor && !similarEnough(anchor, deal.title)) || (accepts && !accepts(deal))) continue
      const position = positions.get(offer)
      if (position === undefined) {
        positions.set(offer, queue.length)
        ids.add(deal.id)
        queue.push(deal)
      } else if (deal.price < queue[position].price) {
        ids.delete(queue[position].id)
        ids.add(deal.id)
        queue[position] = deal
      }
    }
    return queue
  }

  const apply = (filter: DealFilter, res: DealsResponse, pitch?: string, text?: string) => {
    if (recycleTimer.current !== null) window.clearTimeout(recycleTimer.current)
    recycleTimer.current = null
    history.current = []
    refill.current = newRefill()
    previousHand.current = null
    shownAt.current = Date.now()
    const reordered = reorder(fresh(res), filter, 1)
    const homeSeen = !filter.q ? poolSeenOnHome(res) : []
    // As parecidas (busca fina) vão sempre depois das cartas da própria busca, na ordem do servidor.
    const similarIds = new Set(res.similar ?? [])
    const queue = similarIds.size ? [...reordered.filter((d) => !similarIds.has(d.id)), ...reordered.filter((d) => similarIds.has(d.id))] : reordered
    setS({
      ...initial,
      seenKeys: new Set(queue.flatMap(dealKeys)),
      exhausted: false,
      status: 'ready', filter, pitch, fromSimilar: !!lastRequest.current?.origins, queryText: text && filter.q ? displayQuery(text, filter.q) : undefined, queue, next: res.next, more: false,
      ...(queue.length === 0 && homeSeen.length ? { recyclePool: homeSeen } : {}),
      stale: res.stale ? res.savedAt : undefined, relaxed: res.relaxed, source: res.source, total: queue.length,
      matchQuality: res.matchQuality, exactMatches: res.exactMatches, relatedMatches: res.relatedMatches,
      ...(res.hiddenNoDiscount ? { hiddenNoDiscount: res.hiddenNoDiscount } : {}),
      ...(similarIds.size ? { similar: [...similarIds] } : {}),
      ...(res.discountOnly ? { discountOnly: true } : {}),
      ...(res.storeSearch?.length ? { storeSearch: res.storeSearch } : {}),
    })
    prefetchImages(queue.slice(0, 5))
  }

  const run = useCallback(async (filter: DealFilter, job: DeckRequest, origins?: Set<string>) => {
    if (recycleTimer.current !== null) window.clearTimeout(recycleTimer.current)
    recycleTimer.current = null
    const my = ++gen.current
    const cur = sRef.current
    if (cur.status === 'ready') previousHand.current = { state: { ...cur, more: false }, request: lastRequest.current }
    lastRequest.current = { filter, job, origins }
    setS({ ...initial, undoable: cur.undoable, status: 'loading', filter, fromSimilar: !!origins })
    try {
      const { res, filter: f, pitch, text } = await job()
      if (my === gen.current) apply(f, res, pitch, text)
    } catch (e) {
      if (my === gen.current) setS((p) => ({ ...p, status: 'error', error: e instanceof Error ? e.message : 'Algo deu errado.' }))
    }
  }, [])

  const dealFilter = useCallback((filter: DealFilter, from?: PublicDeal) => {
    const previous = lastRequest.current
    // Omitir as cartas de origem só nesta sequência de Parecidos, sem passá-las nem guardá-las.
    let origins: Set<string> | undefined
    if (from) origins = new Set([...(previous?.origins ?? []), ...dealKeys(from)])
    else if (filter.related && filter.q === previous?.filter.q) origins = previous?.origins
    return run(filter, async () => ({ res: await getDeals(filter), filter, text: from?.title }), origins)
  }, [run])

  /**
   * Abre a mesa já NA carta tocada na vitrine da Home: o filtro dá o resto do baralho, `first` vai para o topo
   * (e entra, se o feed já tiver mudado). Não segura nem passa nada.
   */
  const dealStartingAt = useCallback(
    (filter: DealFilter, first: PublicDeal) =>
      run(filter, async () => {
        const res = await getDeals(filter).catch(() => null)
        const [, firstOffer] = dealKeys(first)
        const rest = res?.deals.filter((deal) => deal.id !== first.id && dealKeys(deal)[1] !== firstOffer) ?? []
        const base: DealsResponse = res ?? { deals: [], next: null, source: first.source, fetchedAt: new Date().toISOString(), stale: false, filter }
        return { res: { ...base, deals: [first, ...rest] }, filter }
      }),
    [run],
  )

  const dealPrompt = useCallback(
    (text: string, base: DealFilter = {}) =>
      run(base, async () => {
        const d = await askDealer(text, base)
        if (!d.result) throw new Error('Sem ofertas agora.')
        return { res: d.result, filter: d.filter, pitch: d.pitch, text }
      }),
    [run],
  )

  /**
   * Fim das exatas: reabastece sem tocar no histórico, com variações, parecidas e a categoria.
   * Cada rodada tenta até REFILL_MAX_HOPS páginas e para na primeira que traz carta nova.
   * Acabando os degraus, `exhausted` fica verdadeiro e nada mais é pedido nesta mão (nem depois de desfazer e passar de novo).
   */
  const widen = useCallback(async () => {
    const r = refill.current
    if (r.busy || r.done) return
    const cur = sRef.current
    r.busy = true
    r.stages ??= stagesFor(cur)
    const stages = r.stages
    const my = gen.current
    setS((p) => ({ ...p, more: true }))
    const added: PublicDeal[] = []
    const relaxedFrom: Record<string, string> = {}
    let relatedFailed = false
    try {
      for (let hop = 0; hop < REFILL_MAX_HOPS && !added.length; hop++) {
        const stage = stages.find((x) => !x.finished)
        if (!stage) break
        let res: DealsResponse | null = null
        try {
          res = stage.cursor ? await getDeals(stage.filter, stage.cursor) : await getDeals(stage.filter)
        } catch {
          if (stage.kind === 'related') relatedFailed = true
        }
        if (my !== gen.current) return
        if (stage.cursor) stage.cursors.add(stage.cursor)
        stage.cursor = res?.next ?? null
        if (!stage.cursor || stage.cursors.has(stage.cursor)) stage.finished = true
        if (!res) continue
        const candidates = fresh(res, cur.seenKeys, (deal) => {
          if (cur.discountOnly && !hasVerifiableDiscount(deal)) return false
          if (stage.kind === 'category') return (deal.category ?? classifyCategory(deal.title, deal.store.brand)) === cur.filter.chip
          return stage.kind !== 'widen' || !cur.filter.q || matchesRelaxationAnchor(cur.filter.q, deal.title)
        })
        stage.emptyPages = candidates.length ? 0 : stage.emptyPages + 1
        if (stage.emptyPages >= MAX_EMPTY_PAGES) stage.finished = true
        const batch = candidates.slice(0, TAIL_MAX)
        const relaxedTo = stage.kind === 'widen' ? stage.filter.q ?? chipById(stage.filter.chip)?.label : undefined
        if (relaxedTo) for (const deal of batch) relaxedFrom[deal.id] = relaxedTo
        added.push(...batch)
      }
      if (stages.every((x) => x.finished)) r.done = true
    } finally {
      r.busy = false
      if (my === gen.current) {
        setS((p) => ({
          ...p,
          seenKeys: added.length ? new Set([...p.seenKeys, ...added.flatMap(dealKeys)]) : p.seenKeys,
          queue: [...p.queue, ...added],
          tail: [...(p.tail ?? []), ...added.map((d) => d.id)],
          ...(Object.keys(relaxedFrom).length ? { relaxedFrom: { ...p.relaxedFrom, ...relaxedFrom } } : {}),
          total: p.total + added.length,
          more: false,
          exhausted: r.done,
          ...(relatedFailed ? { relatedFailed: true } : {}),
        }))
        prefetchImages(added.slice(0, 3))
      }
    }
  }, [])

  /** Em buscas, cada chamada percorre uma única janela do servidor. */
  const topUp = useCallback(async (manual = false) => {
    const cur = sRef.current
    if (cur.more || cur.status !== 'ready') return
    if (cur.next && cur.pagingPaused && !manual) return
    if (!cur.next) {
      if (refillPending(cur)) await widen()
      return
    }
    const my = gen.current
    setS((p) => ({ ...p, more: true }))
    let cursor: string | null = cur.next
    const cursors = new Set(cur.pageProgress.cursors)
    let emptyPages = manual ? 0 : cur.pageProgress.emptyPages
    try {
      const attempts = cur.filter.q ? 1 : 3
      for (let i = 0; i < attempts && cursor; i++) {
        const res = await getDeals(cur.filter, cursor)
        if (my !== gen.current) return
        const add = fresh(res, cur.seenKeys)
        cursors.add(cursor)
        cursor = res.next && !cursors.has(res.next) ? res.next : null
        emptyPages = add.length ? 0 : emptyPages + 1
        const pagingPaused = !!cursor && !add.length && (!!cur.fromSimilar || emptyPages >= MAX_EMPTY_PAGES)
        if (cur.filter.q || add.length || !cursor || pagingPaused) {
          // A primeira janela pode ter alternativas que related=1 ainda consegue devolver.
          const keepEarlierRelated = !add.length && (cur.relatedMatches ?? 0) > 0 && !(res.relatedMatches ?? 0)
          setS((p) => ({
            ...p,
            ...(!p.queue.length && cur.filter.q && !keepEarlierRelated ? {
              matchQuality: res.matchQuality, exactMatches: res.exactMatches, relatedMatches: res.relatedMatches,
            } : {}),
            ...(res.hiddenNoDiscount && !add.length ? { hiddenNoDiscount: res.hiddenNoDiscount } : {}),
            seenKeys: add.length ? new Set([...p.seenKeys, ...add.flatMap(dealKeys)]) : p.seenKeys,
            queue: [...p.queue, ...add], next: cursor, pageProgress: { cursors, emptyPages },
            total: p.total + add.length, more: false, pagingPaused,
          }))
          prefetchImages(add.slice(0, 3))
          return
        }
      }
      setS((p) => ({ ...p, next: cursor, pageProgress: { cursors, emptyPages }, more: false, pagingPaused: false }))
    } catch {
      if (my === gen.current) {
        setS((p) => ({ ...p, more: false, next: cur.filter.q ? cur.next : null, pagingPaused: !!cur.filter.q }))
      }
    }
  }, [widen])

  const swipe = useCallback(
    (deal: PublicDeal, dir: 'left' | 'right') => {
      if (sRef.current.status !== 'ready' || !sRef.current.queue.some((d) => d.id === deal.id)) return
      const dwell = Date.now() - shownAt.current
      shownAt.current = Date.now()
      if (dir === 'right') holdDeal(deal)
      else passDeal(deal)
      // Ficar olhando ≥ 4 s é um sinal fraco (+0,3), mesmo que a decisão tenha sido passar.
      if (dwell >= DWELL_MS) {
        tasteStore.event('dwell', deal)
        trackDeal('dwell', deal, dwell)
      }
      history.current.push({ deal, dir })
      // Reordena as próximas cartas com o gosto já atualizado (sem rede). As que estão à vista não se mexem.
      const queue = reorder(sRef.current.queue.filter((d) => d.id !== deal.id), sRef.current.filter, 3, history.current.slice(-5).map((m) => m.deal), history.current.length)
      setS((p) => ({ ...p, queue, undoable: history.current.length, lastCard: deal }))
      prefetchImages(queue.slice(2, 5))
    },
    [],
  )

  // Só a Mesa em modo cartas chama isso quando a fila e os degraus automáticos acabam.
  const recycleSeen = useCallback(() => {
    const cur = sRef.current
    const refillFinished = !!cur.exhausted || (!cur.next && !refillPending(cur))
    const homePool = !cur.filter.q && !!cur.recyclePool?.length
    if (cur.status !== 'ready' || cur.more || cur.queue.length || (!homePool && (!cur.total || !history.current.length)) || !refillFinished || recycleTimer.current !== null) return
    setS((p) => ({ ...p, more: true }))
    recycleTimer.current = window.setTimeout(() => {
      recycleTimer.current = null
      const all: PublicDeal[] = []
      const ids = new Set<string>()
      const source = homePool ? cur.recyclePool!.map((deal) => ({ deal })) : history.current
      for (const { deal } of source) {
        if (ids.has(deal.id)) continue
        ids.add(deal.id)
        all.push(deal)
      }
      const recentCount = Math.min(3, Math.max(0, all.length - 1))
      const recentIds = homePool
        ? [...new Set([...folded.set, ...hand.get().map((item) => item.deal.id)])].slice(-recentCount)
        : history.current.slice(-recentCount).map(({ deal }) => deal.id)
      const recent = new Set(recentCount ? recentIds : [])
      const eligible = all.filter((deal) => !recent.has(deal.id))
      const queue = [...(eligible.length ? eligible : all)]
      for (let i = queue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[queue[i], queue[j]] = [queue[j], queue[i]]
      }
      setS((p) => ({
        ...p, queue, recyclePool: undefined,
        seenKeys: new Set([...p.seenKeys, ...queue.flatMap(dealKeys)]),
        total: Math.max(p.total, queue.length), more: false, exhausted: true,
        lastCard: homePool ? undefined : history.current.at(-1)?.deal,
      }))
      prefetchImages(queue.slice(0, 5))
    }, reducedMotion() ? 0 : 1150)
  }, [])
  useEffect(() => () => {
    if (recycleTimer.current !== null) window.clearTimeout(recycleTimer.current)
  }, [])

  // Com REFILL_AT ou menos cartas por ver, pede mais em silêncio: próxima janela das exatas e, esgotadas, o alargamento (widen).
  // Uma janela vazia de exatas não trava a mesa: a busca segue alargando. O efeito roda a cada setS, por isso tudo é limitado
  // pelo `busy`/`done` do reabastecimento e pelo teto de páginas por degrau.
  useEffect(() => {
    if (s.status !== 'ready' || s.more || s.queue.length > REFILL_AT) return
    if (s.next && s.pagingPaused) return
    if (s.next) void topUp()
    else if (refillPending(s)) void widen()
  }, [s, topUp, widen])

  const undo = useCallback(() => {
    const m = history.current.pop()
    if (!m) return false
    shownAt.current = Date.now()
    undoDecision(m.deal, m.dir)
    const previous = previousHand.current
    if (previous) {
      gen.current++
      refill.current = { ...refill.current, busy: false }
      lastRequest.current = previous.request
      previousHand.current = null
    }
    setS((p) => {
      const state = previous?.state ?? p
      return {
        ...state, queue: [m.deal, ...state.queue.filter((d) => d.id !== m.deal.id)],
        undoable: history.current.length, lastCard: history.current.at(-1)?.deal,
      }
    })
    return true
  }, [])

  /** Retry do pedido original (inclusive o texto digitado ao Dealer), não só do filtro resultante. Ideia do PR #5, de Gabriel. */
  const retry = useCallback(() => {
    const request = lastRequest.current
    if (request) return run(request.filter, request.job, request.origins)
  }, [run])

  const state: DeckState = s
  return { state, dealFilter, dealStartingAt, dealPrompt, swipe, undo, canUndo: () => history.current.length > 0, retry, loadMore: () => topUp(true), recycleSeen }
}

/** Ofertas que o feed Em alta omitiu porque a vitrine da Home já tinha decidido. */
function poolSeenOnHome(res: DealsResponse): PublicDeal[] {
  const positions = new Map<string, number>()
  const pool: PublicDeal[] = []
  for (const deal of res.deals) {
    if (!hand.has(deal.id) && !folded.set.has(deal.id)) continue
    const offer = dealKeys(deal)[1]
    const position = positions.get(offer)
    if (position === undefined) {
      positions.set(offer, pool.length)
      pool.push(deal)
    } else if (deal.price < pool[position].price) {
      pool[position] = deal
    }
  }
  return pool
}

/**
 * Reordenação ao vivo da mesa. Buscas ficam na ordem de relevância do servidor (exatas antes de parecidas);
 * as demais mãos reordenam as próximas cartas pelo gosto, com `pin` cartas intocadas no começo.
 */
function reorder(queue: PublicDeal[], filter: DealFilter, pin: number, recent: PublicDeal[] = [], decided = 0): PublicDeal[] {
  if (filter.q || filter.related) return queue
  try {
    return rerankQueue(queue, tasteStore.get().vec, { pin, recent, slotOffset: decided })
  } catch {
    return queue
  }
}

const warmed = new Set<string>()
function prefetchImages(deals: PublicDeal[]) {
  for (const d of deals) {
    if (warmed.has(d.imageUrl)) continue
    warmed.add(d.imageUrl)
    const img = new Image()
    img.decoding = 'async'
    img.src = d.imageUrl
  }
}
