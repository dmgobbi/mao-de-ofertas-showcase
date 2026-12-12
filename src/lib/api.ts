import { varyWithinBands } from '../../shared/feedRank'
import type { DealFilter, DealerResponse, DealsResponse, SharedPackPayload } from '../../shared/types'

export class ApiError extends Error {
  status?: number
}

async function get<T>(url: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(url)
  } catch {
    throw new ApiError('Sem conexão. Verifique sua internet e tente de novo.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new ApiError((data as { error?: string }).error ?? 'Algo deu errado. Tente de novo.')
    err.status = res.status
    throw err
  }
  return data as T
}

const RETRY_STATUS = new Set([500, 502, 503, 504])
const RETRY_DELAYS_MS = [450, 1100]
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Leituras de ofertas são idempotentes: um tropeço de rede ou 5xx passageiro ganha até duas novas tentativas antes de virar erro na tela. */
async function getWithRetry<T>(url: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await get<T>(url)
    } catch (e) {
      const status = e instanceof ApiError ? e.status : undefined
      // Sem status = a rede falhou; 4xx (busca inválida, limite de uso) nunca é repetido.
      const transient = status === undefined || RETRY_STATUS.has(status)
      if (!transient || attempt >= RETRY_DELAYS_MS.length) throw e
      await sleep(RETRY_DELAYS_MS[attempt] + Math.floor(Math.random() * 150))
    }
  }
}

declare global {
  interface Window {
    /** Primeira mão da Home, pedida pelo HTML antes do JavaScript carregar (index.html). */
    __mdoFirstDeals?: Promise<DealsResponse>
  }
}

/** A promessa do HTML vale uma vez, e só para a Home sem filtro. */
function takeEarlyDeals(key: string): Promise<DealsResponse> | null {
  if (key !== '' || typeof window === 'undefined') return null
  const early = window.__mdoFirstDeals
  window.__mdoFirstDeals = undefined
  return early ?? null
}

export function filterQuery(f: DealFilter, cursor?: string | null): string {
  const p = new URLSearchParams()
  if (f.q) p.set('q', f.q)
  if (f.chip) p.set('chip', f.chip)
  if (f.max) p.set('max', String(f.max))
  if (f.store) p.set('store', f.store)
  if (f.free) p.set('free', '1')
  if (f.disc) p.set('disc', '1')
  if (f.related) p.set('related', '1')
  if (cursor) p.set('cursor', cursor)
  return p.toString()
}

const SEED_KEY = 'mdo:feed-seed'
let memorySeed: number | null = null

/** Semente da sessão: a mesma ordem durante a visita, outra na visita seguinte. Sem sessionStorage, vale a da página. */
export function feedSeed(): number {
  try {
    const saved = Number(sessionStorage.getItem(SEED_KEY))
    if (Number.isInteger(saved) && saved > 0) return saved
    const fresh = 1 + Math.floor(Math.random() * 2 ** 31)
    sessionStorage.setItem(SEED_KEY, String(fresh))
    return fresh
  } catch {
    return (memorySeed ??= 1 + Math.floor(Math.random() * 2 ** 31))
  }
}

/** O servidor ordena o "Em alta" por qualidade (`q`); aqui cada sessão sorteia a ordem dentro de cada faixa de nota. */
const varied = (res: DealsResponse, cursor?: string | null): DealsResponse =>
  res.deals.length > 2 && res.deals.every((d) => typeof d.q === 'number') ? { ...res, deals: varyWithinBands(res.deals, feedSeed() + (cursor ? cursor.length : 0)) } : res

/** Cache de cliente de 60s: chips/“Em alta” ficam instantâneos após o prefetch. */
const memo = new Map<string, { at: number; p: Promise<DealsResponse> }>()

export function getDeals(f: DealFilter, cursor?: string | null): Promise<DealsResponse> {
  const key = filterQuery(f, cursor)
  const hit = memo.get(key)
  if (hit && Date.now() - hit.at < 60_000) return hit.p
  const url = '/api/deals?' + key
  const early = takeEarlyDeals(key)
  const raw = early ? early.catch(() => getWithRetry<DealsResponse>(url)) : getWithRetry<DealsResponse>(url)
  const p = raw.then((res) => varied(res, cursor))
  memo.set(key, { at: Date.now(), p })
  p.catch(() => memo.delete(key))
  return p
}

export const prefetch = (f: DealFilter) => void getDeals(f).catch(() => undefined)

export function askDealer(q: string, base: DealFilter = {}): Promise<DealerResponse> {
  const p = new URLSearchParams({ q, deals: '1' })
  const b = filterQuery({ ...base, q: undefined })
  new URLSearchParams(b).forEach((v, k) => p.set(k, v))
  return get<DealerResponse>('/api/dealer?' + p)
}

export type SharedPackLink = { mode: 'kv' | 'inline' | 'd1'; url: string | null; code?: string | null }

/** Tenta o link curto D1 (`/p/:code`); se o banco falhar, cai no KV e o caller cai no hash. */
export async function createSharedPack(items: SharedPackPayload['items']): Promise<SharedPackLink> {
  try {
    const d1 = await fetch('/api/packs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })
    if (d1.ok) {
      const data = (await d1.json()) as { mode?: string; url?: string | null; code?: string | null }
      if (data.url && data.code) return { mode: 'd1', url: data.url, code: data.code }
    }
  } catch {
    /* cai no KV */
  }
  const res = await fetch('/api/pack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })
  if (!res.ok) throw new ApiError('Não deu para criar o link agora.')
  return res.json()
}

export const fetchSharedPack = (id: string) => get<SharedPackPayload>('/api/pack/' + encodeURIComponent(id))
export const fetchD1Pack = (code: string) => get<SharedPackPayload>('/api/packs/' + encodeURIComponent(code))
