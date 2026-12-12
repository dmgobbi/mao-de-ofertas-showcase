import { tokens, type MatchCandidate } from '../../shared/priceMatch'

/**
 * Zoom (zoom.com.br): páginas públicas renderizadas pelo Next.js. Sem login, sem chave, sem desafio.
 * Busca → `initialReduxState.hits.hits[]`; produto → `initialReduxState.priceHistory.priceHistory[id].days[]`
 * (menor preço do dia entre as lojas, ~40 dias). Uma leitura por produto por dia, ~1 req/s.
 */
export const ZOOM_ORIGIN = 'https://www.zoom.com.br'
const UA = 'Mozilla/5.0 (compatible; MaoDeOfertasBot/1.0; +https://maodeofertas.com.br)'

export type ZoomDay = { day: string; price: number }

function nextData(html: string): any | null {
  const start = html.indexOf('<script id="__NEXT_DATA__"')
  if (start < 0) return null
  const open = html.indexOf('>', start)
  const end = html.indexOf('</script>', open)
  if (open < 0 || end < 0) return null
  try {
    return JSON.parse(html.slice(open + 1, end))
  } catch {
    return null
  }
}

/** Candidatos de produto (não ofertas soltas) da página de busca. */
export function parseZoomSearch(html: string): MatchCandidate[] {
  const hits = nextData(html)?.props?.initialReduxState?.hits?.hits
  if (!Array.isArray(hits)) return []
  const out: MatchCandidate[] = []
  for (const h of hits) {
    if (h?.type !== 'product' || typeof h.name !== 'string' || typeof h.seoUrl !== 'string' || typeof h.categorySeoUrl !== 'string') continue
    const id = String(h.objectId ?? '').replace(/^product/, '')
    if (!/^\d+$/.test(id)) continue
    out.push({ id, name: h.name, path: `/${h.categorySeoUrl}/${h.seoUrl}`, price: typeof h.price === 'number' ? h.price : null })
  }
  return out
}

/** Série diária da página do produto. `null` = página sem o bloco esperado (mudou o layout ou não é produto). */
export function parseZoomProduct(html: string): { id: string; name: string; days: ZoomDay[] } | null {
  const st = nextData(html)?.props?.initialReduxState
  const prod = st?.products?.product?.product
  const id = prod?.id != null ? String(prod.id) : ''
  const ph = st?.priceHistory?.priceHistory
  if (!id || !ph || typeof ph !== 'object') return null
  const raw = (ph[id]?.days ?? []) as unknown[]
  const days: ZoomDay[] = []
  for (const d of raw as { date?: unknown; price?: unknown }[]) {
    if (typeof d?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && typeof d.price === 'number' && d.price > 0) days.push({ day: d.date, price: d.price })
  }
  return { id, name: typeof prod.name === 'string' ? prod.name : '', days }
}

/**
 * Consulta curta para a busca: a busca do Zoom exige todas as palavras, então título longo = zero resultado.
 * Até 5 palavras significativas, sem prefixo de canal, sem o que vem depois de “—”/“|”, sem cor e sem “mídia física”.
 */
export function zoomQuery(title: string): string {
  const head = title
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^\s*\([^)]*\)/, ' ')
    .split(/\s[—|]\s|,/)[0]
  return tokens(head).filter((t) => t !== '+').slice(0, 5).join(' ')
}

export type ZoomFetchResult = { status: number; html: string }
export async function zoomGet(path: string, fetcher: typeof fetch = fetch): Promise<ZoomFetchResult> {
  const res = await fetcher(ZOOM_ORIGIN + path, {
    headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'pt-BR,pt;q=0.9' },
    redirect: 'follow',
  })
  return { status: res.status, html: res.ok ? await res.text() : '' }
}

export const zoomSearchPath = (title: string) => `/search?q=${encodeURIComponent(zoomQuery(title))}`
