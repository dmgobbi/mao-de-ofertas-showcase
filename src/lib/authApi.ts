import type { PackItem } from '../../shared/types'

export type AuthUser = { id: string; email: string | null; name: string | null }
export type Providers = { google: boolean; apple: boolean; email: boolean }
export type Me = { user: AuthUser | null; providers: Providers }

export async function fetchMe(): Promise<Me | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  try {
    const res = await fetch('/api/auth/me', { signal: controller.signal })
    if (!res.ok) return null
    const j = (await res.json()) as Partial<Me>
    const providers = j.providers
    if (!providers) return null
    return {
      user: j.user ?? null,
      providers: { google: providers.google === true, apple: providers.apple === true, email: providers.email === true },
    }
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

export async function postLogout(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' })
  } catch {
    /* sem rede: o cookie some quando expirar */
  }
}

export type EmailResult = { ok: boolean; message: string }

export async function postEmailLink(email: string): Promise<EmailResult> {
  try {
    const res = await fetch('/api/auth/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
    const j = (await res.json().catch(() => ({}))) as { message?: string }
    return { ok: res.ok, message: j.message ?? (res.ok ? 'Enviamos um link de acesso para o seu e-mail. Confira sua caixa de entrada e o spam.' : 'Não deu para enviar agora. Tente de novo.') }
  } catch {
    return { ok: false, message: 'Sem conexão. Verifique sua internet e tente de novo.' }
  }
}

/** Carrinho da conta; `null` quando não há login (o carrinho local segue valendo). */
export async function putCart(items: PackItem[], merge = false): Promise<PackItem[] | null> {
  try {
    const res = await fetch('/api/cart', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items, merge }) })
    if (!res.ok) return null
    return ((await res.json()) as { items: PackItem[] }).items
  } catch {
    return null
  }
}
