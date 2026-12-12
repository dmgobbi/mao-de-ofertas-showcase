/**
 * Conta opcional: Google, Apple e link mágico por e-mail + carrinho sincronizado.
 * Tudo depende do D1 e de variáveis de ambiente OPCIONAIS; sem elas as rotas respondem com uma mensagem clara
 * (nunca 500) e o app segue com o carrinho local.
 *
 * - Sessão: cookie `mdo_auth` (HttpOnly, SameSite=Lax), valor aleatório; no D1 só o SHA-256. Não mexe no `mdo_sid`.
 * - OAuth: state + PKCE (Google) / state + nonce (Apple), guardados num cookie curto `mdo_oauth`.
 * - Link mágico: token de uso único, 15 min, só o hash no D1.
 *
 * Interface pública: handleAuthRoute, getAuthUser, providerFlags, sanitizeCart.
 * A implementação vive em lib/.
 */
import type { Env } from '../env'
import { sha256Hex } from '../session'
import { appleCallback, appleStart, googleCallback, googleStart } from './lib/oauth'
import { emailStart, emailVerify } from './lib/magic'
import { cartRoute } from './lib/cart'
import { getAuthUser } from './lib/session'
import {
  AUTH_COOKIE,
  clearCookie,
  json,
  providerFlags,
  readCookie,
} from './lib/http'

export { AUTH_COOKIE, MAIL_FROM, randomToken, jwtPayload, providerFlags, type AuthUser, type ProviderFlags } from './lib/http'
export { upsertUser, createSession, getAuthUser } from './lib/session'
export { appleClientSecret } from './lib/oauth'
export { sanitizeCart } from './lib/cart'

/** Trata /api/auth/* e /api/cart. Devolve `null` quando a rota não é daqui. */
export async function handleAuthRoute(request: Request, env: Env, path: string): Promise<Response | null> {
  try {
    if (path === '/api/cart') return await cartRoute(request, env)
    if (!path.startsWith('/api/auth/')) return null
    const m = request.method

    if (m === 'GET' && path === '/api/auth/me') return json({ user: await getAuthUser(env, request), providers: providerFlags(env) })
    if (m === 'POST' && path === '/api/auth/logout') {
      const token = readCookie(request, AUTH_COOKIE)
      if (token && env.DB) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run().catch(() => undefined)
      return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(AUTH_COOKIE, request) })
    }
    if (m === 'GET' && path === '/api/auth/google') return await googleStart(request, env)
    if (m === 'GET' && path === '/api/auth/google/callback') return await googleCallback(request, env)
    if (m === 'GET' && path === '/api/auth/apple') return await appleStart(request, env)
    if ((m === 'POST' || m === 'GET') && path === '/api/auth/apple/callback') return await appleCallback(request, env)
    if (m === 'POST' && path === '/api/auth/email') return await emailStart(request, env)
    if (m === 'GET' && path === '/api/auth/verify') return await emailVerify(request, env)
    return json({ error: 'não encontrado' }, 404)
  } catch {
    // Nunca vaza detalhe interno nem derruba com 500 seco: o app segue funcionando sem conta.
    return json({ error: 'auth_unavailable', message: 'O login está indisponível no momento. O app continua funcionando sem conta.' }, 503)
  }
}
