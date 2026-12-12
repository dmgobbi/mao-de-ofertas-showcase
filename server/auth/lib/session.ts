import type { Env } from '../../env'
import { sha256Hex } from '../../session'
import {
  AUTH_COOKIE,
  SESSION_TTL_S,
  type AuthUser,
  cookie,
  page,
  randomToken,
  readCookie,
  redirect,
} from './http'

export const normEmail = (e: unknown): string | null => {
  if (typeof e !== 'string') return null
  const v = e.trim().toLowerCase()
  return v.length <= 254 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(v) ? v : null
}

export type Identity = { provider: 'google' | 'apple' | 'email'; sub: string; email: string | null; emailVerified: boolean; name: string | null }

/**
 * Acha ou cria o usuário: (provedor, sub) → e-mail VERIFICADO de outra entrada (mesma pessoa em outro provedor) → novo.
 * Assim entrar por Google e depois por link mágico com o mesmo e-mail cai no mesmo carrinho.
 */
export async function upsertUser(env: Env, id: Identity, now = Date.now()): Promise<AuthUser | null> {
  const db = env.DB
  if (!db) return null
  const bySub = await db.prepare('SELECT id, email, name FROM users WHERE provider = ? AND provider_sub = ?').bind(id.provider, id.sub).first<AuthUser>()
  if (bySub) {
    if (!bySub.name && id.name) await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(id.name, bySub.id).run()
    return { id: bySub.id, email: bySub.email, name: bySub.name ?? id.name }
  }
  if (id.email && id.emailVerified) {
    const byEmail = await db.prepare('SELECT id, email, name FROM users WHERE email = ? ORDER BY created_at LIMIT 1').bind(id.email).first<AuthUser>()
    if (byEmail) return { id: byEmail.id, email: byEmail.email, name: byEmail.name ?? id.name }
  }
  const userId = crypto.randomUUID()
  await db
    .prepare('INSERT INTO users (id, email, name, provider, provider_sub, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(userId, id.email, id.name, id.provider, id.sub, now)
    .run()
  return { id: userId, email: id.email, name: id.name }
}

/** Cria a sessão e devolve o Set-Cookie. O token cru só existe no cookie; no D1 fica o SHA-256. */
export async function createSession(env: Env, request: Request, userId: string, now = Date.now()): Promise<string | null> {
  if (!env.DB) return null
  const token = randomToken(32)
  await env.DB
    .prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now + SESSION_TTL_S * 1000, now)
    .run()
  return cookie(AUTH_COOKIE, token, request, { maxAge: SESSION_TTL_S })
}

export async function getAuthUser(env: Env, request: Request, now = Date.now()): Promise<AuthUser | null> {
  const token = readCookie(request, AUTH_COOKIE)
  if (!token || !env.DB) return null
  try {
    return await env.DB
      .prepare('SELECT u.id AS id, u.email AS email, u.name AS name FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
      .bind(await sha256Hex(token), now)
      .first<AuthUser>()
  } catch {
    return null
  }
}

export async function finishLogin(env: Env, request: Request, user: AuthUser | null, extraCookies: string[] = []): Promise<Response> {
  const set = user ? await createSession(env, request, user.id) : null
  if (!set) return page('Não foi possível entrar', 'Tivemos um problema ao abrir sua sessão. Tente de novo em instantes.', 502, { 'Set-Cookie': extraCookies })
  return redirect('/', [set, ...extraCookies])
}
