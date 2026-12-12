import { useSyncExternalStore } from 'react'
import { fetchMe, postEmailLink, postLogout, putCart, type AuthUser, type EmailResult, type Providers } from './authApi'
import { hand } from './hand'

export type { AuthUser, Providers } from './authApi'

type State = { status: 'loading' | 'ready' | 'error'; user: AuthUser | null; providers: Providers }

const OFF: Providers = { google: false, apple: false, email: false }
let state: State = { status: 'loading', user: null, providers: OFF }
let pendingRefresh: Promise<void> | null = null
const subs = new Set<() => void>()

function set(next: State) {
  state = next
  subs.forEach((f) => f())
}

export const auth = {
  get: () => state,
  subscribe(f: () => void) {
    subs.add(f)
    return () => subs.delete(f)
  },
}

export const useAuth = () => useSyncExternalStore(auth.subscribe, auth.get)

/** Primeiro nome para exibir (ou a parte do e-mail antes do @). */
export const firstName = (u: AuthUser): string => (u.name?.trim().split(/\s+/)[0] || u.email?.split('@')[0] || 'Conta')

export function refreshAuth(): Promise<void> {
  if (pendingRefresh) return pendingRefresh
  pendingRefresh = fetchMe().then((me) => {
    set(me ? { status: 'ready', ...me } : { ...state, status: 'error', providers: OFF })
  }).finally(() => { pendingRefresh = null })
  set({ ...state, status: 'loading' })
  return pendingRefresh
}

export async function signOut(): Promise<void> {
  await postLogout()
  set({ ...state, user: null })
}

export const sendEmailLink = (email: string): Promise<EmailResult> => postEmailLink(email)

const NOT_READY: Record<'google' | 'apple', string> = {
  google: 'Entrar com Google ainda não está ativo. Em breve.',
  apple: 'Entrar com Apple ainda não está ativo. Em breve.',
}

/** Vai para o provedor se ele estiver ativo; senão devolve a mensagem honesta para o modal mostrar (nada de ir parar numa página de erro). */
export function startProvider(p: 'google' | 'apple', go: (url: string) => void = (u) => location.assign(u)): { ok: true } | { ok: false; message: string } {
  if (state.status !== 'ready' || !state.providers[p]) return { ok: false, message: NOT_READY[p] }
  go(`/api/auth/${p}`)
  return { ok: true }
}

/* ---- carrinho: une ao entrar e depois mantém a conta em dia -------------------------------------------------- */

const SAVE_DELAY_MS = 800
let applyingRemote = false
let timer: ReturnType<typeof setTimeout> | null = null

/** Ao entrar: manda o carrinho local com `merge` (união, sem apagar nenhum lado) e adota o resultado. */
export async function mergeCartOnLogin(): Promise<void> {
  const merged = await putCart(hand.get(), true)
  if (!merged) return
  applyingRemote = true
  try {
    hand.replaceAll(merged)
  } finally {
    applyingRemote = false
  }
}

/** Liga a sincronização do carrinho a quem está logado. Devolve a função de desligar. */
export function installCartSync(): () => void {
  let lastUser: string | null = null
  const offAuth = auth.subscribe(() => {
    const id = state.user?.id ?? null
    if (id && id !== lastUser) void mergeCartOnLogin()
    lastUser = id
  })
  const offHand = hand.subscribe(() => {
    if (applyingRemote || !state.user) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void putCart(hand.get(), false), SAVE_DELAY_MS)
  })
  return () => {
    offAuth()
    offHand()
    if (timer) clearTimeout(timer)
  }
}
