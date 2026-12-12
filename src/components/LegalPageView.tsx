import { CONTACT_EMAIL, LEGAL_PAGES, ROUTED_LEGAL_KEYS, type LegalKey } from '../content/legal'
import { hasLearned, tasteStore, useTasteState } from '../lib/tasteProfile'
import { AccountButton } from './AccountButton'
import { Icon } from './ui'

const CONTACT_LABEL = 'Fale com a gente'

/** Página de texto (Sobre, Privacidade, Termos, Dados). Rola dentro da área principal; a barra inferior fica reservada, sem cobrir o fim do texto. */
export function LegalPageView({ pageKey, onBack, onOpen, onEnter, onCookies }: {
  pageKey: LegalKey
  onBack: () => void
  onOpen: (k: LegalKey) => void
  onEnter: () => void
  onCookies: () => void
}) {
  const page = LEGAL_PAGES[pageKey]
  const tasteState = useTasteState()
  const canReset = pageKey === 'sobre' && hasLearned(tasteState)
  return (
    <div className="anim-fade mx-auto flex min-h-full w-full max-w-2xl flex-col px-4 pb-8">
      <header className="sticky top-0 z-10 -mx-4 flex h-12 items-center justify-between border-b border-line bg-bg px-4">
        <button type="button" onClick={onBack} aria-label="Voltar" className="-ml-2 flex h-12 items-center gap-1 rounded-full px-2 text-sm text-muted transition hover:text-ink active:scale-95">
          <Icon.back /> Voltar
        </button>
        <AccountButton onEnter={onEnter} />
      </header>

      <article className="pt-6">
        <h1 className="text-balance text-3xl font-semibold leading-tight tracking-tight">{page.title}</h1>
        <p className="mt-3 text-base text-muted">{page.intro}</p>
        {page.sections.map((s) => (
          <section key={s.h} className="mt-8">
            <h2 className="text-lg font-semibold tracking-tight">{s.h}</h2>
            {s.p?.map((p) => <p key={p} className="mt-2 text-base leading-relaxed">{p}</p>)}
            {s.ul && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-base leading-relaxed marker:text-muted">
                {s.ul.map((li) => <li key={li}>{li}</li>)}
              </ul>
            )}
          </section>
        ))}
        {page.faq && (
          <section className="mt-8">
            <h2 className="text-lg font-semibold tracking-tight">Perguntas frequentes</h2>
            {page.faq.map((f) => (
              <div key={f.q} className="mt-4">
                <h3 className="text-base font-semibold">{f.q}</h3>
                <p className="mt-1 text-base leading-relaxed">{f.a}</p>
              </div>
            ))}
          </section>
        )}
        <p className="mt-8 text-base">
          Contato: <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium underline decoration-line underline-offset-4">{CONTACT_EMAIL}</a>
        </p>
        {canReset && (
          <p className="mt-6">
            <button
              type="button"
              onClick={tasteStore.reset}
              className="text-sm text-muted underline decoration-line underline-offset-4 hover:text-ink"
            >
              Limpar meu gosto
            </button>
            <span className="mt-1 block text-xs text-muted">Apaga o que o site aprendeu neste aparelho. Não mexe na sua mão.</span>
          </p>
        )}
      </article>

      <nav aria-label="Outras páginas" className="mt-8 flex flex-wrap gap-x-4 border-t border-line pt-2 text-sm">
        {ROUTED_LEGAL_KEYS.filter((k) => k !== pageKey).map((k) => (
          <a
            key={k}
            href={LEGAL_PAGES[k].path}
            onClick={(e) => { e.preventDefault(); onOpen(k) }}
            className="flex h-12 items-center text-muted underline decoration-line underline-offset-4 hover:text-ink"
          >
            {LEGAL_PAGES[k].label}
          </a>
        ))}
        <button type="button" onClick={onCookies} className="flex h-12 items-center text-muted underline decoration-line underline-offset-4 hover:text-ink">
          Cookies
        </button>
        <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(CONTACT_LABEL)}`} className="flex h-12 items-center text-muted underline decoration-line underline-offset-4 hover:text-ink">
          {CONTACT_LABEL}
        </a>
      </nav>
    </div>
  )
}
