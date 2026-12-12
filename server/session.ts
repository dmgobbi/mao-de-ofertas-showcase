/** Cookie anônimo `mdo_sid`: UUID aleatório; só o SHA-256 entra no D1. Sem PII. */

export const SID_COOKIE = 'mdo_sid'
const MAX_AGE = 2_592_000 // 30 dias
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function readSid(request: Request): string | null {
  const raw = request.headers.get('Cookie') ?? ''
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === SID_COOKIE) {
      const v = rest.join('=').trim()
      return UUID_RE.test(v) ? v : null
    }
  }
  return null
}

export function newSid(): string {
  return crypto.randomUUID()
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function cookieHeader(sid: string, requestUrl: string): string {
  const secure = new URL(requestUrl).protocol === 'https:'
  return `${SID_COOKIE}=${sid}; HttpOnly; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure ? '; Secure' : ''}`
}

/** Garante um UUID válido: reutiliza o cookie existente ou emite um novo. */
export function ensureSid(request: Request): { sid: string; issued: boolean } {
  const existing = readSid(request)
  if (existing) return { sid: existing, issued: false }
  return { sid: newSid(), issued: true }
}

export async function sessionHash(sid: string): Promise<string> {
  return sha256Hex(sid)
}

/** Anexa Set-Cookie só quando o sid acabou de ser emitido. */
export function withSidCookie(response: Response, request: Request, sid: string, issued: boolean): Response {
  if (!issued) return response
  const headers = new Headers(response.headers)
  headers.append('Set-Cookie', cookieHeader(sid, request.url))
  return new Response(response.body, { status: response.status, headers })
}
