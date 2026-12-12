import { packOrigin } from '../../../shared/packOrigin'
import type { Env } from '../../env'
import { sha256Hex } from '../../session'
import {
  MAGIC_COOLDOWN_MS,
  MAGIC_TTL_MS,
  MAIL_FROM,
  json,
  notConfigured,
  page,
  providerFlags,
  randomToken,
} from './http'
import { renderMagicLinkEmail } from './magicEmail'
import { finishLogin, normEmail, upsertUser } from './session'

export async function emailStart(request: Request, env: Env): Promise<Response> {
  if (!providerFlags(env).email) return notConfigured('email', false)
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null
  const email = normEmail(body?.email)
  if (!email) return json({ error: 'invalid_email', message: 'Esse e-mail não parece certo. Confira e tente de novo.' }, 400)
  const db = env.DB!
  const now = Date.now()
  const last = await db.prepare('SELECT created_at FROM magic_links WHERE email = ? ORDER BY created_at DESC LIMIT 1').bind(email).first<{ created_at: number }>()
  if (last && now - last.created_at < MAGIC_COOLDOWN_MS) {
    return json({ error: 'rate_limited', message: 'Já enviamos um link há instantes. Confira sua caixa de entrada (e o spam) ou espere 1 minuto.' }, 429)
  }
  const token = randomToken(32)
  const tokenHash = await sha256Hex(token)
  await db.prepare('INSERT INTO magic_links (token_hash, email, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)').bind(tokenHash, email, now + MAGIC_TTL_MS, now).run()
  const link = `${packOrigin(new URL(request.url).origin)}/api/auth/verify?token=${token}`
  const sent = await sendMagicLink(env, email, link)
  if (!sent) {
    await db.prepare('DELETE FROM magic_links WHERE token_hash = ?').bind(tokenHash).run()
    return json({ error: 'email_failed', message: 'Não conseguimos enviar o e-mail agora. Tente de novo em instantes.' }, 502)
  }
  return json({ ok: true, message: `Enviamos um link de acesso para ${email}. Confira sua caixa de entrada e o spam.` })
}

export async function sendMagicLink(env: Env, to: string, link: string): Promise<boolean> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [to], ...renderMagicLinkEmail(link) }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function emailVerify(request: Request, env: Env): Promise<Response> {
  if (!providerFlags(env).email) return notConfigured('email', true)
  const token = new URL(request.url).searchParams.get('token') ?? ''
  const bad = () => page('Link inválido ou vencido', 'Esse link já foi usado ou passou de 15 minutos. Peça um novo na tela de entrada.', 400)
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return bad()
  const db = env.DB!
  const now = Date.now()
  const hash = await sha256Hex(token)
  // Uso único e atômico: só quem consegue marcar `used_at` (changes = 1) entra.
  const claimed = await db.prepare('UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').bind(now, hash, now).run()
  if (!claimed.meta.changes) return bad()
  const row = await db.prepare('SELECT email FROM magic_links WHERE token_hash = ?').bind(hash).first<{ email: string }>()
  if (!row) return bad()
  const user = await upsertUser(env, { provider: 'email', sub: row.email, email: row.email, emailVerified: true, name: null }, now)
  return finishLogin(env, request, user)
}
