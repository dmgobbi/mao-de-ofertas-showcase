import { imageHostAllowed } from '../shared/imageHosts'

const MAX_URL_LENGTH = 2048
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 6000
const ALLOWED_TYPES = /^image\/(?:jpeg|png|webp|avif|gif)(?:\s*;|$)/i

export interface ImageProxyCache {
  match(request: Request): Promise<Response | undefined>
  put(request: Request, response: Response): Promise<void>
}

export interface ImageProxyContext {
  fetch?: typeof fetch
  cache?: ImageProxyCache
  waitUntil?: (promise: Promise<unknown>) => void
}

const errorResponse = (status: number, message: string) => new Response(message, {
  status,
  headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff' },
})

function validateImageUrl(value: string): URL | null {
  if (!value || value.length > MAX_URL_LENGTH) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null
    if (!imageHostAllowed(url.hostname)) return null
    url.hash = ''
    return url
  } catch {
    return null
  }
}

function cacheKey(request: Request, upstreamUrl: URL): Request {
  const own = new URL('/api/img', request.url)
  own.search = new URLSearchParams({ u: upstreamUrl.href }).toString()
  return new Request(own.href, { method: 'GET' })
}

async function boundedBody(response: Response): Promise<ArrayBuffer | null> {
  const reader = response.body?.getReader()
  if (!reader) return new ArrayBuffer(0)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_IMAGE_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const buffer = new ArrayBuffer(size)
  const body = new Uint8Array(buffer)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return buffer
}

/** Runtime agnostic image read proxy. Fetch and Cache API are injected for tests and Pages. */
export async function handleImageProxy(request: Request, ctx: ImageProxyContext = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD', 'cache-control': 'public, max-age=60' } })
  }
  if (request.headers.get('sec-fetch-site')?.toLowerCase() === 'cross-site') return new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', vary: 'Sec-Fetch-Site', 'x-content-type-options': 'nosniff' } })

  const rawUrl = new URL(request.url).searchParams.get('u')
  if (!rawUrl) return errorResponse(400, 'Missing image URL')
  if (rawUrl.length > MAX_URL_LENGTH) return errorResponse(400, 'Invalid image URL')
  let upstreamUrl = validateImageUrl(rawUrl)
  if (!upstreamUrl) {
    // Distinguish a well-formed URL on a non-approved host from malformed/non-HTTPS input.
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && (!parsed.port || parsed.port === '443') && !imageHostAllowed(parsed.hostname)) {
        return errorResponse(403, 'Image host not allowed')
      }
    } catch { /* malformed input is a 400 */ }
    return errorResponse(400, 'Invalid image URL')
  }

  const cacheRequest = cacheKey(request, upstreamUrl)
  if (request.method === 'GET' && ctx.cache) {
    const hit = await ctx.cache.match(cacheRequest)
    if (hit) return hit
  }

  const fetcher = ctx.fetch ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let result: Response
  try {
    let current = upstreamUrl
    let redirects = 0
    while (true) {
      const upstream = await fetcher(current.href, {
        method: request.method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'image/webp,image/png,image/jpeg;q=0.9,image/*;q=0.5',
          'User-Agent': 'Mozilla/5.0 (compatible; MaoDeOfertasImageProxy/1.0)',
        },
      })
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location')
        if (!location || redirects >= 3) {
          result = errorResponse(502, 'Upstream redirect rejected')
          break
        }
        let next: URL | null = null
        try { next = validateImageUrl(new URL(location, current).href) } catch { /* invalid redirect */ }
        if (!next) {
          result = errorResponse(502, 'Upstream redirect rejected')
          break
        }
        current = next
        redirects++
        continue
      }
      if (upstream.status !== 200) {
        const status = upstream.status >= 400 && upstream.status <= 599 ? upstream.status : 502
        result = errorResponse(status, 'Image upstream failed')
        break
      }
      const contentType = upstream.headers.get('content-type') ?? ''
      if (!ALLOWED_TYPES.test(contentType)) {
        result = errorResponse(415, 'Unsupported image type')
        break
      }
      const declaredLength = Number(upstream.headers.get('content-length'))
      if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
        result = errorResponse(413, 'Image too large')
        break
      }
      if (request.method === 'HEAD') {
        result = new Response(null, { status: 200, headers: successHeaders(contentType) })
        break
      }
      const body = await boundedBody(upstream)
      if (!body) {
        result = errorResponse(413, 'Image too large')
        break
      }
      result = new Response(body, { status: 200, headers: successHeaders(contentType) })
      break
    }
  } catch (error) {
    result = error instanceof Error && error.name === 'AbortError'
      ? errorResponse(504, 'Image upstream timed out')
      : errorResponse(502, 'Image upstream failed')
  } finally {
    clearTimeout(timer)
  }

  if (request.method === 'GET' && ctx.cache) {
    const cacheCopy = result.clone()
    const put = ctx.cache.put(cacheRequest, cacheCopy).catch(() => undefined)
    if (ctx.waitUntil) ctx.waitUntil(put)
    else await put
  }
  return result
}

function successHeaders(contentType: string): HeadersInit {
  return {
    'content-type': contentType,
    'cache-control': 'public, max-age=604800, s-maxage=604800, immutable',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    vary: 'Sec-Fetch-Site',
  }
}
