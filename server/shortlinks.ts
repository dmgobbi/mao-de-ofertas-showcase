import { hostOf, resolveBrand } from '../shared/brands'
import { isBlockedUrl, isMerchantUrl, isShortlinkUrl, unwrapAffiliateUrl } from '../shared/merchants'
import type { Deal } from '../shared/types'
import { canonicalAmazonUrl, isThirdPartyParam } from './clean'
import type { KVLike } from './env'

/**
 * Expansão de links curtos no INGEST (#52): `a.co`, `amzn.to`, `meli.la`, `s.shopee.com.br`, `tidd.ly`…
 *
 * Por quê: um `a.co` leva ~1s só no 1º salto; no clique isso é lento e a tag de quem postou viaja junto. O cron (3 min) e a
 * busca expandem uma vez, guardam o `sourceUrl` canônico no snapshot e a resolução no KV por 24h. O clique fica 0ms.
 *
 * Como (guarda SSRF):
 *  - GET com `redirect: 'manual'`, hop a hop (HEAD não serve: Amazon/ML respondem 404/405), timeout curto por salto,
 *    orçamento total de tempo e de buscas por execução (limite de subrequests do Worker);
 *  - só é SEGUIDO host de link curto da lista (`shared/merchants.ts`), só em https;
 *  - o destino só é aceito se for lojista conhecido (`shared/brands.ts`) em https. Pelando, `dpl` e Gatry nunca;
 *  - não buscamos a página do lojista: o 1º Location num host de lojista já é a resposta (a Magalu dá 403 a datacenter).
 * Qualquer falha devolve null e o chamador mantém a URL original (o `/api/go` tenta de novo no clique).
 */
export const SHORTLINK_TTL_S = 86_400
export const SHORTLINK_KV_PREFIX = 'sl:v1:'
const PREFETCH_SINGLE_READ_LIMIT = 32

export type ShortlinkResolverOptions = {
  kv?: KVLike
  fetchFn?: typeof fetch
  /** Buscas por link (cada salto é uma busca). */
  maxHops?: number
  hopTimeoutMs?: number
  /** Tempo total da execução (todas as resoluções deste resolvedor). */
  budgetMs?: number
  /** Buscas de rede no total (protege o limite de subrequests do Worker). */
  maxFetches?: number
  /** Resoluções em paralelo em `resolveDeals`. */
  concurrency?: number
  allowShortlink?: (url: string) => boolean
  allowDestination?: (url: string) => boolean
  scheduleCacheWrite?: (write: () => Promise<void>) => void
}

export type ShortlinkResolver = {
  /** URL que não é link curto volta igual; link curto vira a PDP canônica ou null (não deu para resolver com segurança). */
  resolve(url: string): Promise<string | null>
  resolveWithStatus(url: string): Promise<ShortlinkResolution>
  prefetchCache(urls: string[]): Promise<void>
  /**
   * Troca o `sourceUrl` de cada oferta pelo canônico quando resolve; o resto fica idêntico (mesmo objeto).
   * `previous` (id → sourceUrl já resolvido, ex.: do bundle anterior) evita KV e rede para ofertas já vistas.
   */
  resolveDeals(deals: Deal[], previous?: ReadonlyMap<string, string>): Promise<Deal[]>
}

type ShortlinkResolution = { status: 'resolved'; url: string } | { status: 'invalid' } | { status: 'unavailable'; deferred?: true }
const INVALID = { status: 'invalid' } as const
const UNAVAILABLE = { status: 'unavailable' } as const
const DEFERRED = { status: 'unavailable', deferred: true } as const

const HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9',
  'User-Agent': 'Mozilla/5.0 (compatible; MaoDeOfertas/1.0)',
}

/** Identidade do link curto: https + host + caminho (a query, como `?tag=` de quem postou, não muda o destino). */
function shortKey(url: string): string {
  const u = new URL(url)
  return `https://${u.hostname.toLowerCase()}${u.pathname}`
}

/** Destino aceito: https, lojista conhecido; Amazon em /dp/{ASIN}; sem rastreio nem afiliado de terceiros. */
export function canonicalResolved(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
  const inner = unwrapAffiliateUrl(u.toString())
  if (!inner) return null
  if (inner !== u.toString()) return canonicalResolved(inner)
  if (isBlockedUrl(u.toString()) || !isMerchantUrl(u.toString())) return null
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  const amazon = host === 'amazon.com.br' || host === 'amazon.com'
  canonicalAmazonUrl(u)
  for (const k of [...u.searchParams.keys()]) if (isThirdPartyParam(k, { amazon, host, path: u.pathname })) u.searchParams.delete(k)
  u.hash = ''
  return u.toString()
}

export function createShortlinkResolver(opts: ShortlinkResolverOptions = {}): ShortlinkResolver {
  const { kv, maxHops = 5, hopTimeoutMs = 2_500, budgetMs = 8_000, maxFetches = 10, concurrency = 4 } = opts
  const allowShortlink = opts.allowShortlink ?? isShortlinkUrl
  const allowDestination = opts.allowDestination ?? (() => true)
  const fetchFn = opts.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const deadline = Date.now() + budgetMs
  let fetches = 0
  const memo = new Map<string, Promise<ShortlinkResolution>>()

  function cachedUrl(value: string | null | undefined): string | null {
    const url = value ? canonicalResolved(value) : null
    return url && allowDestination(url) ? url : null
  }

  async function kvGet(key: string): Promise<string | null> {
    try {
      return cachedUrl(await kv?.get(SHORTLINK_KV_PREFIX + key))
    } catch {
      return null
    }
  }

  async function kvPut(key: string, value: string) {
    try {
      await kv?.put(SHORTLINK_KV_PREFIX + key, value, { expirationTtl: SHORTLINK_TTL_S })
    } catch {
      /* sem KV ou cota: resolve de novo na próxima */
    }
  }

  async function hop(url: string, left: number): Promise<Response | null> {
    fetches++
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), Math.min(hopTimeoutMs, left))
    try {
      // Nunca enviamos Origin nem Referer; o corpo não interessa.
      const res = await fetchFn(url, { method: 'GET', redirect: 'manual', headers: HEADERS, signal: ctl.signal })
      void res.body?.cancel().catch(() => {})
      return res
    } catch {
      return null
    } finally {
      clearTimeout(t)
    }
  }

  async function expand(start: string): Promise<ShortlinkResolution> {
    let cur = start
    const seen = new Set<string>()
    for (let i = 0; i < maxHops; i++) {
      if (seen.has(cur)) return INVALID
      seen.add(cur)
      const left = deadline - Date.now()
      if (left <= 0 || fetches >= maxFetches) return DEFERRED
      const res = await hop(cur, left)
      if (!res) return UNAVAILABLE
      if (res.status === 404 || res.status === 410) return INVALID
      if (res.status < 300 || res.status > 399) return UNAVAILABLE
      const loc = res.headers.get('location')
      if (!loc) return INVALID
      let next: URL
      try {
        next = new URL(loc, cur)
      } catch {
        return INVALID
      }
      if (next.protocol !== 'https:' || isBlockedUrl(next.toString())) return INVALID
      if (isShortlinkUrl(next.toString())) {
        if (!allowShortlink(next.toString())) return INVALID
        cur = next.toString()
        continue
      }
      const destination = canonicalResolved(next.toString())
      return destination && allowDestination(destination) ? { status: 'resolved', url: destination } : INVALID
    }
    return INVALID
  }

  const kvMemo = new Map<string, Promise<string | null>>()
  const deferred = new Set<string>()
  const cachedLookup = (key: string) => {
    let p = kvMemo.get(key)
    if (!p) kvMemo.set(key, (p = kvGet(key)))
    return p
  }

  async function prefetchCache(urls: string[]): Promise<void> {
    if (!kv) return
    const keys = [...new Set(urls.filter(allowShortlink).map(shortKey))].filter((key) => !kvMemo.has(key))
    if (!keys.length) return
    if (kv.getMany) {
      try {
        const values = await kv.getMany(keys.map((key) => SHORTLINK_KV_PREFIX + key))
        for (const key of keys) kvMemo.set(key, Promise.resolve(cachedUrl(values.get(SHORTLINK_KV_PREFIX + key))))
        return
      } catch {
        /* O lote pode falhar mesmo quando o KV ainda aceita leituras individuais. */
      }
    }
    for (const key of keys.slice(PREFETCH_SINGLE_READ_LIMIT)) deferred.add(key)
    await Promise.all(keys.slice(0, PREFETCH_SINGLE_READ_LIMIT).map(cachedLookup))
  }

  function resolveWithStatus(url: string): Promise<ShortlinkResolution> {
    if (!isShortlinkUrl(url)) return Promise.resolve({ status: 'resolved', url })
    if (!allowShortlink(url)) return Promise.resolve(INVALID)
    const key = shortKey(url)
    if (deferred.has(key)) return Promise.resolve(DEFERRED)
    let p = memo.get(key)
    if (!p) {
      p = (async () => {
        const cached = await cachedLookup(key)
        if (cached) return { status: 'resolved', url: cached }
        const out = await expand(key)
        if (out.status === 'resolved' && kv) {
          const write = () => kvPut(key, out.url)
          if (opts.scheduleCacheWrite) opts.scheduleCacheWrite(write)
          else await write()
        }
        return out
      })()
      memo.set(key, p)
    }
    return p
  }

  async function resolve(url: string): Promise<string | null> {
    const result = await resolveWithStatus(url)
    return result.status === 'resolved' ? result.url : null
  }

  async function resolveDeals(deals: Deal[], previous?: ReadonlyMap<string, string>): Promise<Deal[]> {
    // 1. Oferta já resolvida antes (mesmo id): reaproveita, sem KV nem rede. Valor fora da lista de lojistas é ignorado.
    const byId = new Map<string, string>()
    for (const d of deals) {
      const prev = previous?.get(d.id)
      const ok = prev && isShortlinkUrl(d.sourceUrl) && !isShortlinkUrl(prev) ? canonicalResolved(prev) : null
      if (ok) byId.set(d.id, ok)
    }
    const short = [...new Set(deals.filter((d) => !byId.has(d.id)).map((d) => d.sourceUrl).filter(isShortlinkUrl))]
    // 2. KV de todos em paralelo (leitura barata); 3. rede só para o que faltou, em lotes pequenos.
    await Promise.all(short.map((u) => cachedLookup(shortKey(u))))
    const resolved = new Map<string, string | null>()
    for (let i = 0; i < short.length; i += concurrency) {
      const chunk = short.slice(i, i + concurrency)
      const out = await Promise.all(chunk.map((u) => resolve(u).catch(() => null)))
      chunk.forEach((u, j) => resolved.set(u, out[j]))
    }
    return deals.map((d) => {
      // Deep link de afiliado de quem postou (Awin / Shopee an_redir): fica só a URL do lojista, sem rede.
      const unwrapped = unwrapAffiliateUrl(d.sourceUrl)
      const next = byId.get(d.id) ?? resolved.get(d.sourceUrl) ?? (unwrapped && unwrapped !== d.sourceUrl ? unwrapped : null)
      if (!next || next === d.sourceUrl) return d
      const host = hostOf(next)
      const brand = d.store.brand ?? resolveBrand({ host })?.key
      return { ...d, sourceUrl: next, store: { ...d.store, domain: host ?? d.store.domain, ...(brand ? { brand } : {}) } }
    })
  }

  return { resolve, resolveWithStatus, prefetchCache, resolveDeals }
}
