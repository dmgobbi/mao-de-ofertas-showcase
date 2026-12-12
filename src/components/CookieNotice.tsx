import { COOKIE_LIST } from '../content/legal'
import { Modal } from './Modal'

/** “Cookies” do rodapé (LGPD): o que é usado, sem dark pattern — só informação e atalho para a Privacidade. Não há aviso na abertura: só se usa armazenamento essencial. */
export function CookieSheet({ open, onClose, onPrivacy }: { open: boolean; onClose: () => void; onPrivacy: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Cookies e armazenamento">
      <h2 className="pr-10 text-xl font-semibold tracking-tight">Cookies</h2>
      <p className="mt-1 text-sm text-muted">Só o essencial: nada de publicidade nem de rastreamento entre sites.</p>
      <ul className="mt-4 flex flex-col gap-3 text-sm">
        {COOKIE_LIST.map((c) => (
          <li key={c.name}>
            <span className="font-mono text-xs font-semibold">{c.name}</span>
            <span className="block text-muted">{c.what}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={() => { onClose(); onPrivacy() }} className="flex h-12 flex-1 items-center justify-center rounded-full bg-ink px-4 text-sm font-semibold text-bg transition active:scale-95">
          Ler a Privacidade
        </button>
      </div>
    </Modal>
  )
}
