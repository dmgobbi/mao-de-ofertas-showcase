import type { Deal } from '../../shared/types'
import type { Env } from '../env'
import { catalogDeckOn, SHARD_SIZE } from './limits'
import { META_KEY, shardKey, type CatalogMeta } from './publish'

/** Leitura das fatias do KV (memo por isolate de 5 min) e mistura com as cartas da Comunidade. */
const TTL_MS = 5 * 60_000
const MAX_SCAN = 600

type Memo = { at: number; meta: CatalogMeta | null; shards: Map<number, Deal[]> }
let memo: Memo | null = null
export const __resetCatalogMemo = () => {
  memo = null
}

async function loadMeta(env: Env, now: number): Promise<CatalogMeta | null> {
  if (memo && now - memo.at < TTL_MS) return memo.meta
  let meta: CatalogMeta | null = null
  try {
    const raw = await env.KV?.get(META_KEY)
    meta = raw ? (JSON.parse(raw) as CatalogMeta) : null
  } catch {
    meta = null
  }
  if (!memo || memo.meta?.at !== meta?.at) memo = { at: now, meta, shards: new Map() }
  else memo.at = now
  return meta
}

async function loadShard(env: Env, n: number): Promise<Deal[]> {
  const hit = memo?.shards.get(n)
  if (hit) return hit
  let cards: Deal[] = []
  try {
    const raw = await env.KV?.get(shardKey(n))
    const v = raw ? JSON.parse(raw) : []
    cards = Array.isArray(v) ? (v as Deal[]) : []
  } catch {
    cards = []
  }
  memo?.shards.set(n, cards)
  return cards
}

export type CatalogWindow = { cards: Deal[]; /** Posição para o próximo pedido; null = acabou. */ next: number | null }

/** Cartas a partir de `offset` que passam em `accept`, até `want` (olha no máximo MAX_SCAN posições). */
export async function catalogWindow(env: Env, offset: number, want: number, accept: (d: Deal) => boolean = () => true, now = Date.now(), maxScan = MAX_SCAN): Promise<CatalogWindow> {
  if (!catalogDeckOn(env) || !env.KV) return { cards: [], next: null }
  const meta = await loadMeta(env, now)
  if (!meta || meta.count <= offset) return { cards: [], next: null }
  const cards: Deal[] = []
  let pos = offset
  while (pos < meta.count && cards.length < want && pos - offset < maxScan) {
    const shard = await loadShard(env, Math.floor(pos / SHARD_SIZE))
    const i = pos % SHARD_SIZE
    if (!shard.length || i >= shard.length) {
      pos = (Math.floor(pos / SHARD_SIZE) + 1) * SHARD_SIZE
      continue
    }
    const d = shard[i]
    pos++
    if (accept(d)) cards.push(d)
  }
  return { cards, next: pos < meta.count ? pos : null }
}

/** Primeiras cartas de uma categoria (chips): só olha as primeiras fatias. */
export async function catalogByCategory(env: Env, match: (d: Deal) => boolean, want: number, maxScan = MAX_SCAN): Promise<Deal[]> {
  return (await catalogWindow(env, 0, want, match, Date.now(), maxScan)).cards
}

const storeOf = (d: Deal) => d.store.brand ?? d.store.slug

/** Troca vizinhas da mesma loja quando há alternativa logo adiante. */
function avoidAdjacent(list: Deal[], from: number): Deal[] {
  const out = list.slice()
  for (let i = Math.max(1, from); i < out.length; i++) {
    if (storeOf(out[i]) !== storeOf(out[i - 1])) continue
    const j = out.findIndex((d, k) => k > i && k <= i + 4 && storeOf(d) !== storeOf(out[i - 1]))
    if (j !== -1) [out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** `keep` cartas iniciais da Comunidade ficam como estão; depois alternam catálogo e Comunidade (1:1). */
export function interleaveCatalog(community: Deal[], catalog: Deal[], keep: number): Deal[] {
  if (!catalog.length) return community
  const head = community.slice(0, keep)
  const rest = community.slice(keep)
  const out: Deal[] = [...head]
  let a = 0
  let b = 0
  while (a < catalog.length || b < rest.length) {
    if (a < catalog.length) out.push(catalog[a++])
    if (b < rest.length) out.push(rest[b++])
  }
  return avoidAdjacent(out, head.length)
}
