/**
 * Cursor do deck "Em alta": `a:<cursor da Pelando>` + (opcional) `~<identidades já entregues>`.
 * As identidades viajam no cursor porque o servidor é sem estado: assim a página seguinte exclui só o que o
 * cliente DE FATO recebeu — e não tudo o que está no pool de chips naquele instante.
 */
const SEP = '~'
const MAX_EMITTED = 90

/** Páginas das lojas ao vivo que uma busca pode pedir (a 1ª vem com a mão; `next` entrega a 2ª e a 3ª). */
export const STORE_MAX_PAGES = 3

export type StoreRetrySource = 'vtex' | 'shopee' | 'both'
export type StoreRetry = { source: StoreRetrySource; more: boolean }
export type DeckCursor = { upstream: string; emitted: Set<string>; storePage?: number; storeRetry?: StoreRetry; communityUnavailable?: boolean; catalog?: number }

/** Posição no catálogo das lojas (cartas já entregues desse fluxo), em sufixo independente `^cN`, sempre por último. */
const CATALOG_POS = /\^c(\d{1,6})$/
export const withCatalogCursor = (cursor: string | null, pos: number | null): string | null => (pos === null ? cursor : `${cursor ?? ''}^c${pos}`)

const STORE_PAGE = /\^s(\d{1,2})(?:r(vtex|shopee|both)(m)?)?(u)?$/

/**
 * `upstream` vazio = a comunidade já acabou (só falta página de loja). `storePage` ≥ 2 vai num sufixo `^sN`,
 * fora da lista de identidades. `r` indica uma única nova tentativa da página (inclusive a 1ª),
 * seguida pela fonte pendente e por `m` se já sabemos que há mais páginas.
 * `u` preserva a indisponibilidade da comunidade até uma loja entregar uma carta.
 */
export function encodeCursor(upstream: string, emitted: ReadonlySet<string>, storePage = 1, storeRetry?: StoreRetry, communityUnavailable = false): string {
  const tokens = [...emitted].slice(-MAX_EMITTED * 3)
  const base = tokens.length ? `${upstream}${SEP}${tokens.join('.')}` : upstream
  const retry = storeRetry ? `r${storeRetry.source}${storeRetry.more ? 'm' : ''}` : ''
  const outage = communityUnavailable ? 'u' : ''
  return storePage > 1 || retry || outage ? `${base}^s${Math.min(storePage, STORE_MAX_PAGES)}${retry}${outage}` : base
}

export function decodeCursor(raw?: string | null): DeckCursor | null {
  if (!raw) return null
  const cat = CATALOG_POS.exec(raw)
  const cursor = cat ? raw.slice(0, cat.index) : raw
  const decoded = decodeBase(cursor)
  return cat ? { ...decoded, catalog: Math.min(parseInt(cat[1], 10), 999_999) } : decoded
}

function decodeBase(cursor: string): DeckCursor {
  const page = STORE_PAGE.exec(cursor)
  const storePage = page ? Math.min(Math.max(parseInt(page[1], 10), 1), STORE_MAX_PAGES) : undefined
  const communityUnavailable = !!page?.[4]
  const retrySource = page?.[2] as StoreRetrySource | undefined
  const storeRetry = retrySource ? { source: retrySource, more: !!page?.[3] } : undefined
  const body = page ? cursor.slice(0, page.index) : cursor
  const out = (c: DeckCursor): DeckCursor => ({
    ...c,
    ...(storePage && (storePage > 1 || storeRetry || communityUnavailable) ? { storePage } : {}),
    ...(storeRetry ? { storeRetry } : {}),
    ...(communityUnavailable ? { communityUnavailable } : {}),
  })
  const i = body.indexOf(SEP)
  if (i === -1) return out({ upstream: body, emitted: new Set() })
  const tokens = body.slice(i + 1).split('.').filter((t) => /^[iutsvn][0-9a-z]{5}$/.test(t))
  return out({ upstream: body.slice(0, i), emitted: new Set(tokens) })
}
