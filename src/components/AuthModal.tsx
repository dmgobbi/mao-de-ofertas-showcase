import { useEffect, useState } from 'react'
import { refreshAuth, sendEmailLink, startProvider, useAuth } from '../lib/auth'
import { Modal } from './Modal'
import { Icon } from './ui'

export function AuthModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { status, providers } = useAuth()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (open) void refreshAuth()
    else setNote(null)
  }, [open])

  const provider = (p: 'google' | 'apple') => {
    const r = startProvider(p)
    if (!r.ok) setNote({ ok: false, text: r.message })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (status !== 'ready' || !providers.email) return
    setBusy(true)
    const r = await sendEmailLink(email.trim())
    setBusy(false)
    setNote({ ok: r.ok, text: r.message })
  }

  const hasSocial = status === 'ready' && (providers.google || providers.apple)
  const hasEmail = status === 'ready' && providers.email
  const canSignIn = hasSocial || hasEmail
  const btn = 'flex h-12 w-full items-center justify-center gap-3 rounded-full border border-ink bg-card text-sm font-semibold text-ink transition active:scale-95'
  return (
    <Modal open={open} onClose={onClose} title="Entrar">
      <h2 className="pr-10 text-xl font-semibold tracking-tight">Entrar</h2>
      {canSignIn && <p className="mt-1 text-sm text-muted">Sua mão vai com você para qualquer aparelho. Sem senha.</p>}

      {!canSignIn && (
        <div className="mt-3 flex flex-col gap-3">
          <p role="status" className="text-sm text-muted">
            {status === 'loading' && 'Carregando opções de login…'}
            {status === 'error' && 'Não foi possível carregar as opções de login. Sua mão continua salva neste aparelho.'}
            {status === 'ready' && 'O login ainda não está disponível. Sua mão continua salva neste aparelho.'}
          </p>
          {status === 'error' && <button type="button" className={btn} onClick={() => void refreshAuth()}>Tentar de novo</button>}
        </div>
      )}

      {hasSocial && (
        <div className="mt-5 flex flex-col gap-2">
          {providers.google && (
            <button type="button" onClick={() => provider('google')} className={btn}>
              <Icon.google /> Continuar com Google
            </button>
          )}
          {providers.apple && (
            <button type="button" onClick={() => provider('apple')} className={btn}>
              <Icon.apple /> Continuar com Apple
            </button>
          )}
        </div>
      )}

      {hasSocial && hasEmail && (
        <div className="my-4 flex items-center gap-3 text-xs text-muted" aria-hidden>
          <span className="h-px flex-1 bg-line" /> ou <span className="h-px flex-1 bg-line" />
        </div>
      )}

      {hasEmail && (
        <form onSubmit={submit} className={`flex flex-col gap-2 ${hasSocial ? '' : 'mt-5'}`}>
          <label className="sr-only" htmlFor="auth-email">E-mail</label>
          <input
            id="auth-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="seu@email.com"
            className="h-12 w-full rounded-lg border border-line bg-card px-4 text-base outline-none transition placeholder:text-muted focus:border-ink"
          />
          <button type="submit" disabled={busy || !email.trim()} className="flex h-12 w-full items-center justify-center rounded-full bg-ink text-sm font-semibold text-bg transition active:scale-95 disabled:opacity-40">
            {busy ? 'Enviando…' : 'Entrar por e-mail'}
          </button>
        </form>
      )}

      {canSignIn && note && (
        <p role="status" className={`mt-3 text-sm ${note.ok ? 'font-medium text-ink' : 'text-muted'}`}>
          {note.text}
        </p>
      )}
    </Modal>
  )
}
