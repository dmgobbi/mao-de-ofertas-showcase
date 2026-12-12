import { pickHero } from '../shared/anchor'
import { classifyCategory } from '../shared/categories'
import type { Deal } from '../shared/types'
import { isDigitalDeal } from './curate'

/**
 * Mistura o pool verificado (lojas) com a lista da comunidade, sem esconder de onde cada coisa vem:
 *  1. a 1ª carta é SEMPRE um produto físico de destaque com âncora real (De R$ X → R$ Y, −XX%), se existir algum;
 *  2. cartas 2–6 alternam comunidade / loja (1:1); depois, 1 de loja a cada 3 da comunidade;
 *  3. nunca duas cartas seguidas da mesma loja enquanto houver alternativa.
 * Pura: não toca em rede nem em relógio.
 */
export const OPENING_ALTERNATING = 5
export const POOL_EVERY = 3
/** Teto de cartas de loja numa mesma mão: o resto do pool fica para as próximas. */
export const POOL_BLEND_MAX = 40

const storeOf = (d: Deal) => d.store.brand ?? d.store.slug

/**
 * Greedy que preserva a ordem de qualidade, mas nunca deixa duas cartas seguidas da mesma loja se houver como evitar:
 * pega a 1ª carta de loja diferente da anterior — e, quando uma loja já ocupa metade (ou mais) do que falta, é a vez dela
 * (senão as últimas cartas seriam todas da mesma loja). `head` é o contexto já fixado.
 */
export function spreadStores(list: Deal[], head: Deal[] = []): Deal[] {
  const left = [...list]
  const out: Deal[] = []
  let prev = head.length ? storeOf(head[head.length - 1]) : null
  while (left.length) {
    const counts = new Map<string, number>()
    for (const d of left) counts.set(storeOf(d), (counts.get(storeOf(d)) ?? 0) + 1)
    const urgent = left.length >= 2 ? [...counts].find(([store, n]) => n * 2 >= left.length && store !== prev)?.[0] : undefined
    let i = urgent ? left.findIndex((d) => storeOf(d) === urgent) : prev ? left.findIndex((d) => storeOf(d) !== prev) : 0
    if (i === -1) i = 0
    const [next] = left.splice(i, 1)
    out.push(next)
    prev = storeOf(next)
  }
  return out
}

const heroShape = (d: Deal) => ({ ...d, digital: isDigitalDeal(d), imageUrl: d.imageUrl })

export function blendVerified(community: Deal[], pool: Deal[], opts: { category?: string | null; hero?: boolean } = {}): Deal[] {
  const wantCategory = opts.category ?? null
  const picks = (wantCategory ? pool.filter((d) => classifyCategory(d.title, d.store.brand) === wantCategory) : pool).slice(0, POOL_BLEND_MAX)
  const have = new Set(community.map((d) => d.id))
  const fresh = picks.filter((d) => !have.has(d.id))

  const out: Deal[] = []
  let hero: Deal | null = null
  if (opts.hero !== false) {
    const candidates = [...fresh, ...community]
    const best = pickHero(candidates.map(heroShape))
    hero = best ? (candidates.find((d) => d.id === best.id) ?? null) : null
    if (hero) out.push(hero)
  }
  if (!hero && !picks.length) return community
  const comm = community.filter((d) => d !== hero)
  const stores = fresh.filter((d) => d !== hero)
  const body: Deal[] = []
  let c = 0
  let s = 0
  for (let slot = 0; c < comm.length || s < stores.length; slot++) {
    const wantStore = slot < OPENING_ALTERNATING ? slot % 2 === 1 : (slot - OPENING_ALTERNATING) % (POOL_EVERY + 1) === POOL_EVERY
    if ((wantStore && s < stores.length) || c >= comm.length) body.push(stores[s++])
    else body.push(comm[c++])
  }
  return [...out, ...spreadStores(body, out)]
}
