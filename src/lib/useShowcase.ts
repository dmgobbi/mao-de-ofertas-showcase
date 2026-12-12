import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { chipById } from '../../shared/chips'
import type { DealFilter, PublicDeal } from '../../shared/types'
import { getDeals } from './api'
import { folded, useHand } from './hand'
import { liveCategories, type LiveCategory } from './categories'
import { categoryOf, pickShowcase, showcaseLeans, type Profile } from './tasteProfile'

export type Showcase = {
  /** `null` enquanto carrega; `[]` quando não há ofertas (ou a busca falhou). */
  deals: PublicDeal[] | null
  /** A 1ª carta realmente veio do gosto (só então a vitrine pode se chamar “Pra você”). */
  leaned: boolean
  /** Filtro que reabre a mesma família de ofertas na Mesa, começando pela carta tocada. */
  filterFor: (d: PublicDeal) => DealFilter
  /** Categorias vivas no feed “Em alta” (alimenta as abas); `null` enquanto carrega. */
  live: LiveCategory[] | null
  /** Busca a próxima página do mesmo feed da Mesa quando restam poucas cartas. */
  loadMore: () => void
  more: boolean
  paging: boolean
  exhausted: boolean
}

const filterOfChip = (id: string): DealFilter => ({ chip: id, max: chipById(id)?.maxPrice })

/**
 * Vitrine da Home: “Em alta” (feed já aquecido) misturado com a categoria preferida quando há gosto aprendido.
 * A seed é sorteada uma vez por visita: a mistura não “pisca” a cada render, mas muda de uma visita para a outra.
 */
export function useShowcase(profile: Profile): Showcase {
  const [pool, setPool] = useState<PublicDeal[] | null>(null)
  const [live, setLive] = useState<LiveCategory[] | null>(null)
  const [paging, setPaging] = useState(false)
  const [more, setMore] = useState(false)
  const [exhausted, setExhausted] = useState(false)
  const pages = useRef<{ filter: DealFilter; cursor: string; cursors: Set<string> }[]>([])
  const pageBusy = useRef(false)
  const held = useHand()
  const seed = useRef(Math.floor(Math.random() * 2 ** 31)).current
  const top = profile.stage === 'cold' ? null : (profile.preferred[0] ?? null)
  const initialTop = useRef(top).current

  useEffect(() => {
    let alive = true
    const hot = getDeals({})
    const mine = initialTop ? getDeals(filterOfChip(initialTop)) : Promise.resolve(null)
    Promise.allSettled([hot, mine]).then(([h, m]) => {
      if (!alive) return
      const a = m.status === 'fulfilled' && m.value ? m.value.deals : []
      const b = h.status === 'fulfilled' ? h.value.deals : []
      setPool([...a, ...b])
      const lanes = [
        ...(m.status === 'fulfilled' && m.value?.next ? [{ filter: filterOfChip(initialTop!), cursor: m.value.next }] : []),
        ...(h.status === 'fulfilled' && h.value.next ? [{ filter: {}, cursor: h.value.next }] : []),
      ]
      pages.current = lanes.map((lane) => ({ ...lane, cursors: new Set([lane.cursor]) }))
      setMore(lanes.length > 0)
      setExhausted(lanes.length === 0 && h.status === 'fulfilled' && (!initialTop || m.status === 'fulfilled'))
      // As abas contam só o feed geral (não a mão da categoria do gosto, que é enviesada por definição).
      if (h.status === 'fulfilled') setLive(liveCategories(h.value.deals))
    })
    return () => {
      alive = false
    }
  }, [initialTop])

  const loadMore = useCallback(() => {
    if (pageBusy.current || !pages.current.length) return
    pageBusy.current = true
    setPaging(true)
    const current = pages.current
    void Promise.all(current.map(async (page) => {
      const res = await getDeals(page.filter, page.cursor).catch(() => null)
      if (!res) return { page, deals: [], cursor: null, failed: true }
      const cursor = res.next && !page.cursors.has(res.next) ? res.next : null
      return { page, deals: res.deals, cursor, failed: false }
    })).then((results) => {
      for (const { page, cursor } of results) {
        if (!cursor) pages.current = pages.current.filter((candidate) => candidate !== page)
        else {
          page.cursor = cursor
          page.cursors.add(cursor)
        }
      }
      const added = results.flatMap((result) => result.deals)
      if (added.length) setPool((currentPool) => [...(currentPool ?? []), ...added])
      setMore(pages.current.length > 0)
      setExhausted(!results.some((result) => result.failed) && pages.current.length === 0)
    }).finally(() => {
      pageBusy.current = false
      setPaging(false)
    })
  }, [])

  const deals = useMemo(() => {
    if (!pool) return null
    // Segurar e passar tiram a oferta da vitrine: a Mesa não reapresenta cartas já decididas (e o toque tem de abrir NELA).
    return pickShowcase(pool, profile, { seed, limit: pool.length }, new Set([...held.map((i) => i.deal.id), ...folded.set]))
  }, [pool, profile, held, seed])

  const leaned = !!deals?.[0] && showcaseLeans(deals[0], profile)

  const filterFor = (d: PublicDeal): DealFilter => {
    const c = categoryOf(d.title)
    return c && profile.stage !== 'cold' && profile.preferred.includes(c) ? filterOfChip(c) : {}
  }
  return { deals, leaned, filterFor, live, loadMore, more, paging, exhausted }
}
