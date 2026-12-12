import { useEffect, useState } from 'react'
import { Icon } from '../ui'

type Props = {
  onPrompt: (text: string) => void
  text: string
  onTextChange: (text: string) => void
}

/** O único campo “principal” da Home. A seta só aparece quando há o que enviar; Enter sempre envia. */
export function HomeSearch({ onPrompt, text, onTextChange }: Props) {
  const filled = text.trim().length > 0
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768)
  useEffect(() => {
    const update = () => setMobile(window.innerWidth < 768)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  const placeholder = mobile ? 'Buscar ofertas' : 'O que você está caçando?'
  return (
    <form
      role="search"
      className="px-4 md:block lg:px-0"
      onSubmit={(e) => {
        e.preventDefault()
        onPrompt(text.trim())
      }}
    >
      <div className="relative" data-tour="search">
        <svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] lg:left-5 lg:h-5 lg:w-5 -translate-y-1/2 text-muted">
          <circle cx="11" cy="11" r="6.5" />
          <path d="M16 16l4 4" />
        </svg>
        <input
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder={placeholder}
          aria-label={mobile ? 'Buscar ofertas' : 'O que você está caçando?'}
          enterKeyHint="go"
          autoComplete="off"
          className="h-11 w-full rounded-full border border-line bg-card pl-11 pr-14 text-base shadow-card outline-none transition placeholder:text-muted focus:border-ink md:h-[52px] lg:h-16 lg:pl-14 lg:text-lg"
        />
        {filled && (
          <button type="submit" aria-label="Dar as cartas" className="anim-fade absolute right-0.5 top-0 grid h-11 w-11 place-items-center rounded-full bg-ink text-bg transition active:scale-95 md:right-1 md:top-1 lg:right-2 lg:top-2">
            <Icon.arrow />
          </button>
        )}
      </div>
    </form>
  )
}
