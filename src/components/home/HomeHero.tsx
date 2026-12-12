/** Linha de status ao vivo + título editorial de 2 linhas. “Black Friday” aparece uma vez, aqui. */
export function HomeHero({ hotCount }: { hotCount: number | null }) {
  return (
    <div className="px-4 lg:px-0">
      <p className="hidden items-center gap-2 text-[11px] font-semibold uppercase leading-4 tracking-[0.14em] text-muted md:flex lg:text-xs">
        <span aria-hidden className="live-dot h-1.5 w-1.5 shrink-0 rounded-full bg-ink" />
        <span>
          Black Friday
          {hotCount ? <span className="tabular-nums"> · {hotCount} na mesa</span> : null}
        </span>
      </p>
      <h1 className="text-xl font-bold leading-7 tracking-[-0.03em] md:mt-2 md:text-5xl md:leading-[1.05] lg:mt-4 lg:text-[clamp(40px,3.4vw,52px)] lg:leading-[1.02] lg:tracking-[-0.04em]">
        <span className="block whitespace-nowrap">Segura ou passa.</span>{' '}
        <span className="block whitespace-nowrap font-medium text-muted max-md:sr-only">Só oferta de verdade.</span>
      </h1>
    </div>
  )
}
