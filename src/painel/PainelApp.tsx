import { useCallback, useEffect, useMemo, useState } from 'react'
import { bearerHeaders, PANEL_TOKEN_KEY, tokenFromFragment } from './auth'

type Payload = {
  range: string
  generatedAt: string
  analytics: {
    configured?: boolean
    visitsByDay?: { visits: number; sessions: number }[]
    funnel?: { visit: number; view: number; hold: number; buy: number }
    swipes?: { hold: number; pass: number; holdRate: number | null }
    live?: { visitors: number; windowMinutes: number }
    pages?: { route: string; visits: number; events: number; avgSeconds: number | null }[]
    devices?: { device: string; visits: number; sessions: number }[]
    shares?: { total: number; sessions: number }
    referrers?: { referrer: string; visits: number }[]
    buysByStore?: { store: string; buys: number }[]
    topCards?: { id: string; store: string; buys: number }[]
    heatmap?: { cell: string; n: number }[]
    errors?: Record<string, string>
  }
  d1: { configured?: boolean; clicksByStore?: { store: string; clicks: number }[]; topClicked?: { id: string; store: string; clicks: number }[] }
  affiliates?: {
    programs: { id: string; name: string; status: 'ativo' | 'aguardando_aprovacao' | 'nao_solicitado' | 'a_confirmar'; note: string; updated: string }[]
    sales: { totalSales: number; totalCommission: number; currency: string; reason?: string; byProgram: { program: string; salesCount: number; totalSales: number; totalCommission: number; currency: string }[] }
  }
}

const number = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0
const fmt = (v: unknown) => number(v).toLocaleString('pt-BR')
const pct = (v: number | null | undefined) => v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`
const time = (v: number | null) => v === null ? '—' : v < 60 ? `${v}s` : `${Math.floor(v / 60)} min ${v % 60}s`
const asList = <T,>(v?: T[]) => v ?? []
const money = (cents: number, currency = 'BRL') => currency === 'MIXED' ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(number(cents) / 100)
const affiliateStatusLabel = { ativo: 'Ativo', aguardando_aprovacao: 'Aguardando aprovação', nao_solicitado: 'Não solicitado', a_confirmar: 'A confirmar' } as const

function linkedin(host: string) {
  return ['linkedin.com', 'lnkd.in', 'com.linkedin.android'].some((domain) => host === domain || host.endsWith(`.${domain}`))
}

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <div className="min-w-0 border-l-2 border-line pl-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>{detail && <p className="mt-1 text-xs text-muted">{detail}</p>}</div>
}

function Section({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-card p-4 sm:p-5 ${className}`}><h2 className="mb-4 text-base font-semibold">{title}</h2>{children}</section>
}

export default function PainelApp() {
  const [token, setToken] = useState('')
  const [input, setInput] = useState('')
  const [period, setPeriod] = useState<'today' | '7'>('today')
  const [data, setData] = useState<Payload | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'unauthorized' | 'missing' | 'error'>('loading')
  const [message, setMessage] = useState('')
  const [updated, setUpdated] = useState('')

  const load = useCallback(async (activeToken: string, showLoading = true) => {
    if (showLoading) setStatus('loading')
    try {
      const qs = period === 'today' ? 'range=today' : 'days=7'
      const response = await fetch(`/api/admin/stats?${qs}`, { headers: bearerHeaders(activeToken), cache: 'no-store' })
      if (response.status === 401) {
        localStorage.removeItem(PANEL_TOKEN_KEY)
        setToken('')
        setData(null)
        setStatus('unauthorized')
        setMessage('Token inválido ou expirado. Cole o token para entrar novamente.')
        return
      }
      if (response.status === 404) { setStatus('missing'); setMessage('Este painel ainda não está configurado no servidor.'); return }
      if (!response.ok) throw new Error(`Resposta do servidor: ${response.status}`)
      const payload = await response.json() as Payload
      setData(payload)
      setUpdated(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }))
      setStatus('ready')
    } catch {
      setStatus('error')
      setMessage('Não foi possível carregar os dados. Confira a conexão e tente novamente.')
    }
  }, [period])

  useEffect(() => {
    const fragmentToken = tokenFromFragment(location.hash, location.pathname, location.search, (url) => history.replaceState(null, '', url))
    let saved = ''
    try { saved = localStorage.getItem(PANEL_TOKEN_KEY) ?? '' } catch { /* armazenamento indisponível */ }
    const initial = fragmentToken ?? saved
    if (fragmentToken) {
      try { localStorage.setItem(PANEL_TOKEN_KEY, fragmentToken) } catch { /* sessão ainda pode consultar */ }
    }
    if (initial) setToken(initial)
    else setStatus('unauthorized')
  }, [])

  useEffect(() => {
    if (!token) return
    void load(token)
    const timer = window.setInterval(() => void load(token, false), 30_000)
    return () => window.clearInterval(timer)
  }, [token, load])

  const enter = (event: React.FormEvent) => {
    event.preventDefault()
    const next = input.trim()
    if (!next) return
    try { localStorage.setItem(PANEL_TOKEN_KEY, next) } catch { /* consulta na memória */ }
    setInput('')
    setToken(next)
  }

  const signOut = () => {
    try { localStorage.removeItem(PANEL_TOKEN_KEY) } catch { /* armazenamento indisponível */ }
    setToken('')
    setData(null)
    setStatus('unauthorized')
    setMessage('')
  }

  const visits = asList(data?.analytics.visitsByDay)
  const funnel = data?.analytics.funnel ?? { visit: 0, view: 0, hold: 0, buy: 0 }
  const totals = { visits: visits.reduce((sum, day) => sum + number(day.visits), 0), sessions: funnel.visit }
  const shares = data?.analytics.shares ?? { total: 0, sessions: 0 }
  const sources = useMemo(() => {
    const groups = new Map<string, number>()
    for (const row of asList(data?.analytics.referrers)) {
      const host = row.referrer || '(direto)'
      const key = host === '(direto)' ? 'Direto' : linkedin(host) ? 'LinkedIn' : host
      groups.set(key, (groups.get(key) ?? 0) + number(row.visits))
    }
    return [...groups].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
  }, [data])
  const stores = useMemo(() => {
    const map = new Map<string, { store: string; analytics: number; d1: number }>()
    for (const r of asList(data?.analytics.buysByStore)) {
      const key = r.store.trim().toLowerCase()
      map.set(key, { store: r.store, analytics: r.buys, d1: map.get(key)?.d1 ?? 0 })
    }
    for (const r of asList(data?.d1.clicksByStore)) {
      const key = r.store.trim().toLowerCase()
      const prev = map.get(key)
      map.set(key, { store: r.store || prev?.store || key, analytics: prev?.analytics ?? 0, d1: r.clicks })
    }
    return [...map.values()].sort((a, b) => Math.max(b.analytics, b.d1) - Math.max(a.analytics, a.d1)).slice(0, 8)
  }, [data])
  const taps = asList(data?.analytics.heatmap)
  const pages = asList(data?.analytics?.pages)
  const topCards = asList(data?.analytics?.topCards)
  const devices = asList(data?.analytics?.devices)
  const maxTap = Math.max(1, ...taps.map((cell) => cell.n))
  const heatCells = Array.from({ length: 400 }, (_, i) => {
    const x = i % 20
    const y = Math.floor(i / 20)
    const n = taps.find((cell) => cell.cell === `${x}x${y}`)?.n ?? 0
    return <span key={i} title={n ? `${n} toques` : undefined} className="aspect-square rounded-[2px]" style={{ backgroundColor: n ? `color-mix(in srgb, var(--ink) ${Math.max(12, Math.round(n / maxTap * 88))}%, var(--soft))` : 'var(--soft)' }} />
  })
  const clarity = useMemo(() => fetch('/api/config').then((r) => r.ok ? r.json() : null).then((v: { clarityId?: string | null } | null) => Boolean(v?.clarityId)).catch(() => false), [])
  const [hasClarity, setHasClarity] = useState(false)
  useEffect(() => { void clarity.then(setHasClarity) }, [clarity])

  if (!token || status === 'unauthorized' || status === 'missing') {
    return <main className="mx-auto flex min-h-full max-w-md flex-col justify-center px-5 py-10">
      <header className="mb-7"><a className="text-sm font-semibold" href="/">Mão de Ofertas</a><h1 className="mt-5 text-3xl font-semibold tracking-tight">Painel do dono</h1><p className="mt-2 text-sm text-muted">Acesso privado aos dados de uso do site.</p></header>
      {status === 'missing' ? <p role="status" className="rounded-xl border border-line bg-card p-4 text-sm">{message}</p> : <form onSubmit={enter} className="space-y-3">
        <label className="block text-sm font-medium" htmlFor="stats-token">Token de acesso</label>
        <input id="stats-token" type="password" autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} className="h-12 w-full rounded-xl border border-line bg-card px-4 text-base" placeholder="Cole o token aqui" />
        <button className="h-12 w-full rounded-full bg-ink px-5 text-sm font-semibold text-bg" type="submit">Entrar</button>
        {message && <p role="alert" className="text-sm text-muted">{message}</p>}
      </form>}
    </main>
  }

  return <main className="mx-auto min-h-full max-w-6xl px-4 pb-10 pt-5 sm:px-6 sm:pt-8">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
      <div><a className="text-sm font-semibold" href="/">Mão de Ofertas</a><h1 className="mt-1 text-2xl font-semibold tracking-tight">Painel do dono</h1></div>
      <div className="flex items-center gap-3"><span className="hidden text-xs text-muted sm:inline">Token salvo neste aparelho</span><button onClick={signOut} className="min-h-11 rounded-full border border-line px-4 text-sm font-medium">Sair</button></div>
    </header>
    <aside className="sticky top-0 z-10 -mx-4 mt-4 border-y border-line bg-bg px-4 py-2.5 text-sm font-medium sm:static sm:mx-0 sm:rounded-xl sm:border sm:px-4">Clique na loja não é compra confirmada. A conversão real só aparece no relatório do afiliado.</aside>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <div className="inline-flex rounded-full border border-line p-1" aria-label="Período">
        <button aria-pressed={period === 'today'} onClick={() => setPeriod('today')} className={`min-h-10 rounded-full px-4 text-sm ${period === 'today' ? 'bg-ink font-semibold text-bg' : 'text-muted'}`}>Hoje</button>
        <button aria-pressed={period === '7'} onClick={() => setPeriod('7')} className={`min-h-10 rounded-full px-4 text-sm ${period === '7' ? 'bg-ink font-semibold text-bg' : 'text-muted'}`}>7 dias</button>
      </div>
      <p className="text-xs text-muted">Atualizado às {updated || '—'} · atualiza a cada 30 s</p>
    </div>
    {status === 'loading' && <p role="status" className="py-10 text-center text-sm text-muted">Carregando os dados…</p>}
    {status === 'error' && <p role="alert" className="my-5 rounded-xl border border-line p-4 text-sm">{message} <button onClick={() => void load(token)} className="ml-2 underline">Tentar de novo</button></p>}
    {status === 'ready' && data && <>
      <section className="mt-5 rounded-2xl bg-ink p-5 text-bg sm:flex sm:items-end sm:justify-between">
        <div><p className="text-sm opacity-75">Pessoas agora · últimos 5 min</p><p className="mt-2 text-5xl font-semibold tabular-nums">{fmt(data.analytics.live?.visitors)}</p></div>
        <p className="mt-3 text-xs opacity-70">Estimativa pelos eventos recentes do site</p>
      </section>
      <div className="mt-4 grid grid-cols-2 gap-4 rounded-2xl border border-line bg-card p-4 sm:grid-cols-4 sm:p-5">
        <Metric label="Visitas" value={fmt(totals.visits)} detail={period === 'today' ? 'desde 00:00 em São Paulo' : 'últimos 7 dias'} />
        <Metric label="Pessoas" value={fmt(totals.sessions)} detail="sessões distintas" />
        <Metric label="Seguraram" value={fmt(data.analytics.swipes?.hold)} detail={`${pct(data.analytics.swipes?.holdRate)} das decisões`} />
        <Metric label="Passaram" value={fmt(data.analytics.swipes?.pass)} detail="cartas descartadas" />
      </div>
      <Section title="Afiliados" className="mt-4 lg:col-span-2">
        <ul className="divide-y divide-line">
          {asList(data.affiliates?.programs).map((program) => <li key={program.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="min-w-0 text-sm font-medium">{program.name}</h3>
              <span className="shrink-0 rounded-full border border-line bg-soft px-2.5 py-1 text-xs font-medium">{affiliateStatusLabel[program.status]}</span>
            </div>
            <p className="mt-1 text-sm text-muted">{program.note}</p>
          </li>)}
        </ul>
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Vendas e comissões</h3>
          {asList(data.affiliates?.sales.byProgram).length === 0 ? <p className="mt-3 rounded-xl bg-soft p-4 text-sm text-muted">Nenhuma venda registrada ainda. As vendas aparecem aqui quando os programas estiverem ativos.</p> : <>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <Metric label="Vendas" value={money(data.affiliates?.sales.totalSales ?? 0, data.affiliates?.sales.currency)} detail="valor registrado" />
              <Metric label="Comissão" value={money(data.affiliates?.sales.totalCommission ?? 0, data.affiliates?.sales.currency)} />
            </div>
            <ul className="mt-4 divide-y divide-line border-t border-line">
              {asList(data.affiliates?.sales.byProgram).map((row) => {
                const name = data.affiliates?.programs.find((program) => program.id === row.program)?.name ?? row.program
                return <li key={`${row.program}:${row.currency}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
                  <span className="font-medium">{name} <span className="font-normal text-muted">· {fmt(row.salesCount)} vendas</span></span>
                  <span className="text-right text-muted">{money(row.totalSales, row.currency)} · {money(row.totalCommission, row.currency)} comissão</span>
                </li>
              })}
            </ul>
          </>}
        </div>
      </Section>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Páginas em que mais ficam">
          {pages.length ? <ul className="divide-y divide-line">{pages.slice(0, 8).map((page) => <li key={page.route} className="flex items-center justify-between gap-3 py-2.5 text-sm"><span className="min-w-0 truncate font-medium">{page.route}</span><span className="shrink-0 text-xs text-muted">{fmt(page.visits)} visitas · {time(page.avgSeconds)}</span></li>)}</ul> : <p className="text-sm text-muted">Ainda não há dados de páginas neste período.</p>}
        </Section>
        <Section title="Saídas para lojas">
          {stores.length ? <ul className="divide-y divide-line">{stores.map((row) => <li key={row.store} className="flex items-center justify-between gap-3 py-2.5 text-sm"><span className="font-medium">{row.store}</span><span className="text-right text-xs text-muted">{fmt(row.analytics)} cliques · {fmt(row.d1)} registros no D1</span></li>)}</ul> : <p className="text-sm text-muted">Ainda não há saídas para lojas neste período.</p>}
          {topCards.length > 0 && <p className="mt-3 text-xs text-muted">Oferta com mais cliques: {topCards[0].store} · {fmt(topCards[0].buys)} saídas registradas.</p>}
        </Section>
        <Section title="Compartilhamentos"><p className="text-3xl font-semibold tabular-nums">{fmt(shares.total)}</p><p className="mt-1 text-sm text-muted">em {fmt(shares.sessions)} sessões</p></Section>
        <Section title="De onde vieram">
          {sources.length ? <ul className="space-y-2">{sources.slice(0, 8).map((row) => <li key={row.name} className="flex justify-between gap-3 text-sm"><span className="truncate">{row.name}</span><span className="tabular-nums text-muted">{fmt(row.count)}</span></li>)}</ul> : <p className="text-sm text-muted">Ainda não há origens registradas.</p>}
        </Section>
        <Section title="Aparelhos">
          {devices.length ? <ul className="space-y-2">{devices.map((row) => <li key={row.device} className="flex justify-between gap-3 text-sm"><span>{row.device === 'm' ? 'Celular' : 'Computador'}</span><span className="tabular-nums text-muted">{fmt(row.visits)} visitas · {fmt(row.sessions)} sessões</span></li>)}</ul> : <p className="text-sm text-muted">Ainda não há dados de aparelhos.</p>}
        </Section>
        <Section title="Funil por sessões">
          <p className="mb-3 text-xs text-muted">Cada número representa sessões que chegaram à etapa; uma pessoa pode passar por muitas cartas.</p>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Chegou', funnel.visit], ['Viu a carta', funnel.view], ['Segurou', funnel.hold], ['Saiu para a loja', funnel.buy]].map(([label, value]) => <li key={label} className="rounded-xl bg-soft p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{fmt(value)}</p></li>)}</ol>
        </Section>
        <Section title="Mapa de toques" className="lg:col-span-2">
          {taps.length ? <><p className="mb-3 text-xs text-muted">Concentração de toques na tela nos últimos {period === 'today' ? 'dados de hoje' : '7 dias'}; cada célula representa uma área da tela.</p><div aria-label="Mapa de toques por área da tela" className="mx-auto grid max-w-sm gap-1 rounded-xl border border-line bg-card p-2" style={{ gridTemplateColumns: 'repeat(20, minmax(0, 1fr))' }}>{heatCells}</div><p className="mt-3 text-center text-xs text-muted">Topo da tela ↑</p></> : <div className="text-sm text-muted"><p>Ainda não há toques suficientes.</p><p className="mt-1">O mapa caseiro começa a encher depois deste deploy.{!hasClarity && ' O Clarity liga quando o projeto for cadastrado.'}</p></div>}
          {hasClarity && <a className="mt-4 inline-flex min-h-10 items-center text-sm font-medium underline underline-offset-4" href="https://clarity.microsoft.com/" target="_blank" rel="noreferrer">Mapas e gravações no Clarity</a>}
        </Section>
      </div>
      {(!data.analytics.configured || Object.keys(data.analytics.errors ?? {}).length > 0) && <p className="mt-4 text-xs text-muted">Alguns dados de Analytics Engine podem não estar configurados ou disponíveis neste período.</p>}
    </>}
  </main>
}
