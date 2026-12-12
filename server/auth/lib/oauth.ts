import type { Env } from '../../env'
import {
  OAUTH_COOKIE,
  OAUTH_TTL_S,
  b64url,
  callbackUrl,
  clearCookie,
  cookie,
  jwtPayload,
  notConfigured,
  page,
  providerFlags,
  randomToken,
  readCookie,
  redirect,
  sha256Bytes,
} from './http'
import { finishLogin, normEmail, upsertUser } from './session'

export const oauthCookie = (request: Request, provider: 'google' | 'apple', parts: string[]) =>
  cookie(OAUTH_COOKIE, [provider, ...parts].join('.'), request, { maxAge: OAUTH_TTL_S, sameSite: provider === 'apple' ? 'None' : 'Lax' })

export function readOauth(request: Request, provider: 'google' | 'apple'): { state: string; secret: string } | null {
  const raw = readCookie(request, OAUTH_COOKIE)
  const [p, state, secret] = raw?.split('.') ?? []
  return p === provider && state && secret ? { state, secret } : null
}

export async function postForm(url: string, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(params) })
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    return res.ok ? body : null
  } catch {
    return null
  }
}

export async function googleStart(request: Request, env: Env): Promise<Response> {
  if (!providerFlags(env).google) return notConfigured('google', true)
  const state = randomToken(16)
  const verifier = randomToken(32)
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  u.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: callbackUrl(request, 'google'), response_type: 'code', scope: 'openid email profile',
    state, code_challenge: b64url(await sha256Bytes(verifier)), code_challenge_method: 'S256', prompt: 'select_account',
  }).toString()
  return redirect(u.toString(), [oauthCookie(request, 'google', [state, verifier])])
}

export async function googleCallback(request: Request, env: Env): Promise<Response> {
  if (!providerFlags(env).google) return notConfigured('google', true)
  const url = new URL(request.url)
  const saved = readOauth(request, 'google')
  const clear = clearCookie(OAUTH_COOKIE, request)
  if (url.searchParams.get('error')) return page('Login cancelado', 'Você cancelou a entrada com Google. Tudo bem — o app continua funcionando sem conta.', 400, { 'Set-Cookie': clear })
  const code = url.searchParams.get('code')
  if (!saved || !code || url.searchParams.get('state') !== saved.state) {
    return page('Link de login inválido', 'Não conseguimos confirmar o pedido de login. Tente entrar de novo.', 400, { 'Set-Cookie': clear })
  }
  const token = await postForm('https://oauth2.googleapis.com/token', {
    code, client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, redirect_uri: callbackUrl(request, 'google'),
    grant_type: 'authorization_code', code_verifier: saved.secret,
  })
  const claims = typeof token?.id_token === 'string' ? jwtPayload(token.id_token) : null
  const now = Date.now() / 1000
  const valid =
    claims && claims.aud === env.GOOGLE_CLIENT_ID && (claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com') &&
    typeof claims.exp === 'number' && claims.exp > now && typeof claims.sub === 'string'
  if (!valid) return page('Não foi possível entrar', 'O Google não confirmou o login. Tente de novo em instantes.', 502, { 'Set-Cookie': clear })
  const user = await upsertUser(env, {
    provider: 'google', sub: claims.sub as string, email: normEmail(claims.email), emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: typeof claims.name === 'string' ? claims.name.slice(0, 80) : null,
  })
  return finishLogin(env, request, user, [clear])
}

/** Segredo do cliente Apple: JWT ES256 assinado com a chave .p8 (Web Crypto; a assinatura sai em r‖s, como o JWT exige). */
export async function appleClientSecret(env: Env, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)))
  const head = enc({ alg: 'ES256', kid: env.APPLE_KEY_ID, typ: 'JWT' })
  const body = enc({ iss: env.APPLE_TEAM_ID, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: env.APPLE_CLIENT_ID })
  const pem = env.APPLE_PRIVATE_KEY!.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '')
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`)))
  return `${head}.${body}.${b64url(sig)}`
}

export async function appleStart(request: Request, env: Env): Promise<Response> {
  if (!providerFlags(env).apple) return notConfigured('apple', true)
  const state = randomToken(16)
  const nonce = randomToken(16)
  const u = new URL('https://appleid.apple.com/auth/authorize')
  u.search = new URLSearchParams({
    client_id: env.APPLE_CLIENT_ID!, redirect_uri: callbackUrl(request, 'apple'), response_type: 'code', response_mode: 'form_post',
    scope: 'name email', state, nonce,
  }).toString()
  return redirect(u.toString(), [oauthCookie(request, 'apple', [state, nonce])])
}

export async function appleCallback(request: Request, env: Env): Promise<Response> {
  if (!providerFlags(env).apple) return notConfigured('apple', true)
  const clear = clearCookie(OAUTH_COOKIE, request)
  // Apple devolve por POST (form_post); aceitamos GET só para facilitar testes e links manuais.
  const form = request.method === 'POST' ? await request.formData().catch(() => null) : null
  const get = (k: string) => (form?.get(k) as string | null) ?? new URL(request.url).searchParams.get(k)
  const saved = readOauth(request, 'apple')
  const code = get('code')
  if (get('error')) return page('Login cancelado', 'Você cancelou a entrada com Apple. Tudo bem — o app continua funcionando sem conta.', 400, { 'Set-Cookie': clear })
  if (!saved || !code || get('state') !== saved.state) {
    return page('Link de login inválido', 'Não conseguimos confirmar o pedido de login. Tente entrar de novo.', 400, { 'Set-Cookie': clear })
  }
  const token = await postForm('https://appleid.apple.com/auth/token', {
    client_id: env.APPLE_CLIENT_ID!, client_secret: await appleClientSecret(env), code, grant_type: 'authorization_code', redirect_uri: callbackUrl(request, 'apple'),
  })
  const claims = typeof token?.id_token === 'string' ? jwtPayload(token.id_token) : null
  const valid =
    claims && claims.iss === 'https://appleid.apple.com' && claims.aud === env.APPLE_CLIENT_ID && claims.nonce === saved.secret &&
    typeof claims.exp === 'number' && claims.exp > Date.now() / 1000 && typeof claims.sub === 'string'
  if (!valid) return page('Não foi possível entrar', 'A Apple não confirmou o login. Tente de novo em instantes.', 502, { 'Set-Cookie': clear })
  // O nome só vem na PRIMEIRA autorização, no campo `user` do formulário.
  let name: string | null = null
  try {
    const u = JSON.parse(get('user') ?? 'null') as { name?: { firstName?: string; lastName?: string } } | null
    name = [u?.name?.firstName, u?.name?.lastName].filter(Boolean).join(' ').slice(0, 80) || null
  } catch {
    /* sem nome */
  }
  const user = await upsertUser(env, {
    provider: 'apple', sub: claims.sub as string, email: normEmail(claims.email), emailVerified: claims.email_verified === true || claims.email_verified === 'true', name,
  })
  return finishLogin(env, request, user, [clear])
}
