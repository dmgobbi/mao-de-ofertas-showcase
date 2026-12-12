/**
 * Cache de borda (Cache API) da resposta pronta de GET /api/deals: o Cloudflare não guarda resposta de Function só pelo
 * `Cache-Control`, então sem isto cada abertura da Home executa o Worker inteiro. Com ele, o mesmo pedido em ~1 min sai do cache
 * da região. Só 200 público e sem cookie; nunca cursor de paginação, nunca outro caminho.
 */
export const EDGE_RESPONSE_TTL_S = 60

type EdgeCache = { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void> }

export const cacheableDealsRequest = (request: Request): boolean => {
  if (request.method !== 'GET') return false
  const url = new URL(request.url)
  return /^\/api\/deals(\/hottest|\/chip\/[a-z0-9]+)?\/?$/.test(url.pathname) && !url.searchParams.has('cursor')
}

export async function withEdgeResponseCache(
  request: Request,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  run: () => Promise<Response>,
  cache: EdgeCache | null | undefined = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default,
): Promise<Response> {
  if (!cache || !cacheableDealsRequest(request)) return run()
  const key = new Request(new URL(request.url).toString(), { method: 'GET' })
  try {
    const hit = await cache.match(key)
    if (hit) {
      const res = new Response(hit.body, hit)
      res.headers.set('X-Mdo-Edge', 'hit')
      return res
    }
  } catch {
    /* sem cache: segue para o Worker */
  }
  const res = await run()
  const cc = res.headers.get('Cache-Control') ?? ''
  if (res.status === 200 && /\bpublic\b/.test(cc) && !res.headers.has('Set-Cookie') && waitUntil) {
    const stored = new Response(res.clone().body, res)
    stored.headers.set('Cache-Control', `public, max-age=${EDGE_RESPONSE_TTL_S}`)
    waitUntil(cache.put(key, stored).catch(() => undefined))
  }
  const out = new Response(res.body, res)
  out.headers.set('X-Mdo-Edge', 'miss')
  return out
}
