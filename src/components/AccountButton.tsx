import { firstName, signOut, useAuth } from '../lib/auth'

/** Controle discreto de conta: “Entrar” ou o primeiro nome + “Sair”. Fica na Home e nas páginas legais, nunca na mesa. */
export function AccountButton({ onEnter }: { onEnter: () => void }) {
  const { user } = useAuth()
  if (!user) {
    return (
      <button type="button" onClick={onEnter} className="flex h-12 items-center rounded-full px-3 text-sm font-medium text-muted transition hover:text-ink active:scale-95">
        Entrar
      </button>
    )
  }
  return (
    <div className="flex min-w-0 items-center text-sm">
      <span className="max-w-32 truncate font-medium" title={user.email ?? undefined}>{firstName(user)}</span>
      <button type="button" onClick={() => void signOut()} className="flex h-12 shrink-0 items-center rounded-full px-3 text-muted transition hover:text-ink active:scale-95">
        Sair
      </button>
    </div>
  )
}
