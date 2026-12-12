import { packOrigin } from '../../../shared/packOrigin'
import type { Env } from '../../env'

export const AUTH_COOKIE = 'mdo_auth'
export const OAUTH_COOKIE = 'mdo_oauth'
export const SESSION_TTL_S = 30 * 24 * 3600
export const OAUTH_TTL_S = 600
export const MAGIC_TTL_MS = 15 * 60_000
export const MAGIC_COOLDOWN_MS = 60_000
export const CART_MAX_BYTES = 200_000
export const CART_MAX_ITEMS = 80
export const MAIL_FROM = 'Mão de Ofertas <avisos@maodeofertas.com.br>'

export type AuthUser = { id: string; email: string | null; name: string | null }
export type ProviderFlags = { google: boolean; apple: boolean; email: boolean }

export const json = (data: unknown, status = 200, headers: Record<string, string | string[]> = {}) => {
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  for (const [k, v] of Object.entries(headers)) for (const x of Array.isArray(v) ? v : [v]) h.append(k, x)
  return new Response(JSON.stringify(data), { status, headers: h })
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Página mínima para quem chega por navegação (callbacks): mensagem honesta e um caminho de volta. */
export function page(title: string, message: string, status = 200, headers: Record<string, string | string[]> = {}): Response {
  const h = new Headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  for (const [k, v] of Object.entries(headers)) for (const x of Array.isArray(v) ? v : [v]) h.append(k, x)
  const body = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Mão de Ofertas</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fafafa;color:#0a0a0a;text-align:center;padding:24px}main{max-width:26rem}a{display:inline-block;margin-top:16px;padding:12px 24px;border-radius:999px;background:#0a0a0a;color:#fff;text-decoration:none;font-weight:600}</style></head><body><main><h1 style="font-size:1.25rem">${esc(title)}</h1><p>${esc(message)}</p><a href="/">Voltar às ofertas</a></main></body></html>`
  return new Response(body, { status, headers: h })
}

export const redirect = (to: string, cookies: string[] = []) => {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store' })
  for (const c of cookies) h.append('Set-Cookie', c)
  return new Response(null, { status: 302, headers: h })
}

export const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)))
export const sha256Bytes = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) return rest.join('=').trim() || null
  }
  return null
}

export const isHttps = (request: Request) => new URL(request.url).protocol === 'https:'

export function cookie(name: string, value: string, request: Request, o: { maxAge: number; sameSite?: 'Lax' | 'None' }): string {
  const sameSite = o.sameSite ?? 'Lax'
  // SameSite=None exige Secure; em http local cai para Lax (só o Apple precisa de None, e ele só existe em https).
  const secure = isHttps(request)
  const ss = sameSite === 'None' && !secure ? 'Lax' : sameSite
  return `${name}=${value}; HttpOnly; Path=/; Max-Age=${o.maxAge}; SameSite=${ss}${secure ? '; Secure' : ''}`
}

export const clearCookie = (name: string, request: Request) => cookie(name, '', request, { maxAge: 0 })

export function providerFlags(env: Env): ProviderFlags {
  const db = !!env.DB
  return {
    google: db && !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET,
    apple: db && !!(env.APPLE_CLIENT_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY),
    email: db && !!env.RESEND_API_KEY,
  }
}

const NOT_CONFIGURED: Record<keyof ProviderFlags, string> = {
  google: 'Entrar com Google ainda não está ativo. Em breve.',
  apple: 'Entrar com Apple ainda não está ativo. Em breve.',
  email: 'O login por e-mail ainda não está ativo. Em breve.',
}
export const notConfigured = (p: keyof ProviderFlags, asPage: boolean) =>
  asPage ? page('Login ainda não ativo', NOT_CONFIGURED[p], 503) : json({ error: 'provider_not_configured', provider: p, message: NOT_CONFIGURED[p] }, 503)

export const callbackUrl = (request: Request, provider: 'google' | 'apple') => `${packOrigin(new URL(request.url).origin)}/api/auth/${provider}/callback`

/** Payload de um JWT recebido direto do endpoint de token do provedor, por TLS (a assinatura não é exigida nesse caso, OIDC Core §3.1.3.7). */
export function jwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split('.')[1]
    const pad = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(pad), (c) => c.charCodeAt(0))))
  } catch {
    return null
  }
}
