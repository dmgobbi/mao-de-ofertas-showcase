import { useEffect, useMemo, useRef, useState } from 'react'
import { brandByKey } from '../../shared/brands'
import { CHIPS } from '../../shared/chips'
import { norm, similarTerm } from '../../shared/text'
import type { DealFilter, PackItem } from '../../shared/types'
import { Chip, Icon, Switch } from './ui'

const MAXES = [0, 50, 100, 150, 200, 300, 500, 1000]

export type DealerApply = { text?: string; patch?: DealFilter; replace?: DealFilter }

type Props = {
  open: boolean
  onClose: () => void
  filter: DealFilter
  pitch?: string
  hand: PackItem[]
  busy: boolean
  onApply: (a: DealerApply) => void
}

/** Sugestões dinâmicas inferidas do que o usuário já segurou. */
function followUps(hand: PackItem[]) {
  if (hand.length < 3) return []
  const out: { label: string; filter: DealFilter }[] = []
  const last = hand[hand.length - 1].deal
  const term = similarTerm(last.title)
  if (term) out.push({ label: `Mais como ${term}`, filter: { q: term } })
  const stores = new Map<string, number>()
  for (const i of hand) if (i.deal.store.brand) stores.set(i.deal.store.brand, (stores.get(i.deal.store.brand) ?? 0) + 1)
  const top = [...stores.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (top) out.push({ label: `Só ${brandByKey(top)?.name}`, filter: { store: top } })
  const titles = hand.map((i) => norm(i.deal.title)).join(' ')
  const cat = CHIPS.filter((c) => c.keywords.length).find((c) => c.keywords.some((k) => titles.includes(k)))
  if (cat) out.push({ label: `Mais ${cat.noun}`, filter: { chip: cat.id } })
  return out
}

export function DealerDrawer({ open, onClose, filter, pitch, hand, busy, onApply }: Props) {
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const suggestions = useMemo(() => followUps(hand), [hand])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => input.current?.focus(), 150)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (text.trim()) onApply({ text: text.trim() })
    setText('')
  }
  const vibe = () => {
    const pool = CHIPS.filter((c) => c.id !== filter.chip)
    onApply({ replace: { chip: pool[Math.floor(Math.random() * pool.length)].id } })
  }

  return (
    <div className="fixed inset-0 z-50">
      <div className="anim-fade absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <aside role="dialog" aria-modal="true" aria-label="Dealer" className="anim-slide-in absolute right-0 top-0 flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-line bg-bg p-5 shadow-card">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-ink text-lg text-bg" aria-hidden>♠</span>
            <div>
              <div className="font-semibold leading-tight">Dealer</div>
              <div className="text-xs text-muted">Diga o que quer na próxima mão</div>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar Dealer" className="grid h-12 w-12 place-items-center rounded-full border border-line hover:border-ink">
            <Icon.x className="h-4 w-4" />
          </button>
        </div>

        {pitch && <p className="mt-5 rounded-2xl border border-line bg-card p-4 text-sm text-ink">“{pitch}”</p>}

        <form onSubmit={submit} className="mt-5 flex items-center gap-2 rounded-full border border-line bg-card p-2 pl-4 focus-within:border-ink">
          <input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ex: café até R$ 100 na Amazon"
            aria-label="Pedir ao Dealer"
            className="min-w-0 min-h-11 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-muted"
          />
          <button type="submit" disabled={busy || !text.trim()} aria-label="Pedir mão" className="grid h-12 w-12 place-items-center rounded-full bg-ink text-bg transition disabled:opacity-30">
            <Icon.arrow className="h-4 w-4" />
          </button>
        </form>

        <Section title="Atalhos">
          <div className="flex flex-wrap gap-2">
            <Chip active={!!filter.disc} onClick={() => onApply({ patch: { disc: !filter.disc } })}>Mais desconto</Chip>
            <Chip active={filter.max === 150} onClick={() => onApply({ patch: { max: filter.max === 150 ? undefined : 150 } })}>Até R$ 150</Chip>
            <Chip active={!!filter.free} onClick={() => onApply({ patch: { free: !filter.free } })}>Frete grátis</Chip>
            <Chip onClick={vibe}>Outra vibe</Chip>
          </div>
        </Section>

        <Section title="Preço máximo">
          <label className="relative block">
            <span className="sr-only">Preço máximo</span>
            <select
              value={filter.max ?? 0}
              onChange={(e) => onApply({ patch: { max: Number(e.target.value) || undefined } })}
              className="w-full appearance-none rounded-lg border border-line bg-card px-4 py-3 pr-10 font-sans text-sm outline-none focus:border-ink"
            >
              {MAXES.map((m) => (
                <option key={m} value={m}>{m ? `até R$ ${m.toLocaleString('pt-BR')}` : 'qualquer preço'}</option>
              ))}
            </select>
            <Icon.chevron className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          </label>
        </Section>

        <Section title="Filtros">
          <div className="flex flex-col gap-3">
            <Switch checked={!!filter.disc} onChange={(v) => onApply({ patch: { disc: v || undefined } })} label="Apenas com desconto" />
            <Switch checked={!!filter.free} onChange={(v) => onApply({ patch: { free: v || undefined } })} label="Frete grátis" />
          </div>
        </Section>

        {suggestions.length > 0 && (
          <Section title="Com base na sua mão">
            <div className="flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <Chip key={s.label} onClick={() => onApply({ patch: s.filter, text: undefined })}>{s.label}</Chip>
              ))}
            </div>
          </Section>
        )}

        <Section title="Categorias">
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((c) => (
              <Chip key={c.id} active={filter.chip === c.id} onClick={() => onApply({ replace: { chip: c.id, max: c.maxPrice } })}>{c.label}</Chip>
            ))}
          </div>
        </Section>

        <p className="mt-auto pt-8 text-xs text-muted">Mudar o filtro dá uma mão nova — sua mão continua intacta.</p>
      </aside>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted">{title}</h3>
      {children}
    </section>
  )
}
