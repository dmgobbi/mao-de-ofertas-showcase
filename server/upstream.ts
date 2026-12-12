import { chipById } from '../shared/chips'
import { norm } from '../shared/text'
import type { Deal } from '../shared/types'
import { GATRY_URL, filterByTerms, parseGatryPayload } from './gatry'
import { UPSTREAM_HEADERS, hottestUrl, pageOf, parsePelandoPayload, searchUrl } from './pelando'

export type Snapshot = {
  deals: Deal[]
  fetchedAt: number
  next: string | null
  source: 'pelando' | 'gatry' | 'stores'
}

/** GET JSON com timeout de 2s e 1 retry. NUNCA envia `Origin` (a Pelando devolve 500). */
export async function upstreamJson(url: string, opts: { timeoutMs?: number; retries?: number } = {}): Promise<unknown> {
  const { timeoutMs = 2000, retries = 1 } = opts
  let lastErr: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { headers: UPSTREAM_HEADERS, signal: ctl.signal })
      const type = res.headers.get('content-type') ?? ''
      if (!res.ok || !type.includes('json')) throw new Error(`upstream ${res.status} ${type}`)
      return await res.json()
    } catch (e) {
      lastErr = e
    } finally {
      clearTimeout(t)
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('upstream failed')
}

export async function fetchHottest(cursor?: string | null): Promise<Snapshot> {
  const page = parsePelandoPayload(await upstreamJson(hottestUrl(cursor)), 'hottest')
  return { deals: page.deals, next: page.next, fetchedAt: Date.now(), source: 'pelando' }
}

/** Busca sob demanda: espera curta (~2,8s) e sem repetir — o usuário está olhando a tela. O cron dos chips usa o padrão. */
export const SEARCH_UPSTREAM = { timeoutMs: 2800, retries: 0 } as const

export async function fetchSearchTerm(term: string, cursor?: string | null, opts?: { timeoutMs?: number; retries?: number }): Promise<Snapshot> {
  const page = parsePelandoPayload(await upstreamJson(searchUrl(term, cursor), opts), 'search', pageOf(cursor))
  return { deals: page.deals, next: page.next, fetchedAt: Date.now(), source: 'pelando' }
}

/** Busca livre: se o termo composto não rende nada, tenta as palavras mais fortes e mescla. */
export async function fetchSearch(q: string, cursor?: string | null): Promise<Snapshot> {
  const first = await fetchSearchTerm(q, cursor, SEARCH_UPSTREAM)
  const words = norm(q).split(' ').filter((w) => w.length > 2)
  if (first.deals.length || words.length < 2 || cursor) return first
  const parts = await Promise.all(words.slice(0, 3).map((w) => fetchSearchTerm(w, null, SEARCH_UPSTREAM).catch(() => null)))
  return { deals: interleave(parts.filter((p): p is Snapshot => !!p).map((p) => p.deals)), next: null, fetchedAt: Date.now(), source: 'pelando' }
}

export async function fetchChip(id: string): Promise<Snapshot> {
  const chip = chipById(id)
  if (!chip || !chip.terms.length) return fetchHottest()
  const results = await Promise.allSettled(chip.terms.map((t) => fetchSearchTerm(t)))
  const ok = results.filter((r): r is PromiseFulfilledResult<Snapshot> => r.status === 'fulfilled')
  if (!ok.length) throw new Error('all chip terms failed')
  return { deals: interleave(ok.map((r) => r.value.deals)), next: null, fetchedAt: Date.now(), source: 'pelando' }
}

/** Mescla listas alternando itens, deduplicando por id e por título normalizado. */
export function interleave(lists: Deal[][]): Deal[] {
  const out: Deal[] = []
  const seen = new Set<string>()
  const max = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < max; i++) {
    for (const l of lists) {
      const d = l[i]
      if (!d) continue
      const k = norm(d.title) + '|' + d.store.slug
      if (seen.has(d.id) || seen.has(k)) continue
      seen.add(d.id)
      seen.add(k)
      out.push(d)
    }
  }
  return out
}

/** Fallback opcional (Gatry): endpoint puro, 10 itens, filtrado localmente. */
export async function fetchGatry(terms: string[] = []): Promise<Snapshot> {
  const all = parseGatryPayload(await upstreamJson(GATRY_URL, { timeoutMs: 2500, retries: 0 }))
  return { deals: filterByTerms(all, terms), next: null, fetchedAt: Date.now(), source: 'gatry' }
}
