export const PANEL_TOKEN_KEY = 'mdo:painel:token'

/** Lê o token do fragmento e limpa a URL antes de persistir o valor localmente. */
export function tokenFromFragment(hash: string, pathname: string, search: string, replace: (url: string) => void): string | null {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  const params = new URLSearchParams(fragment)
  const token = (params.get('token') ?? params.get('t') ?? '').trim()
  if (token) replace(`${pathname}${search}`)
  return token || null
}

export const bearerHeaders = (token: string): HeadersInit => ({ Authorization: `Bearer ${token}` })
