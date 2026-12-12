import { HISTORY_SOURCES, type HistorySource } from '../../shared/priceHistory'
import type { Env } from '../env'

/**
 * Chave de desligamento por fonte (pedido de retirada): `source_flags` no KV, ex.: {"zoom":false}.
 * Ausente = ligada. Lida pelo cron (antes de coletar) e pela API (antes de exibir), com memória de 60 s.
 */
export const FLAGS_KEY = 'source_flags'
export type SourceFlags = Record<HistorySource, boolean>
const FLAGS_TTL_MS = 60_000

export const priceHistoryOn = (env: Pick<Env, 'PRICE_HISTORY'>): boolean => env.PRICE_HISTORY === 'on'
export const isHistorySource = (s: string): s is HistorySource => (HISTORY_SOURCES as readonly string[]).includes(s)

const allOn = (): SourceFlags => Object.fromEntries(HISTORY_SOURCES.map((s) => [s, true])) as SourceFlags

export function parseFlags(raw: string | null): SourceFlags {
  const out = allOn()
  if (!raw) return out
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    for (const s of HISTORY_SOURCES) if (v[s] === false) out[s] = false
  } catch {
    // KV corrompido: tudo ligado é o padrão; quem desligou vê o status no admin.
  }
  return out
}

let memo: { at: number; flags: SourceFlags } | null = null

export async function readFlags(env: Env, { fresh = false, now = Date.now() } = {}): Promise<SourceFlags> {
  if (!fresh && memo && now - memo.at < FLAGS_TTL_MS) return memo.flags
  let raw: string | null = null
  try {
    raw = (await env.KV?.get(FLAGS_KEY)) ?? null
  } catch {
    raw = null
  }
  const flags = parseFlags(raw)
  memo = { at: now, flags }
  return flags
}

/** Leitura síncrona para o caminho quente (toPublic). Sem memória ainda: tudo ligado só se o KV nunca foi lido. */
export const cachedFlags = (): SourceFlags => memo?.flags ?? allOn()

export async function setSourceFlag(env: Env, source: HistorySource, on: boolean): Promise<SourceFlags> {
  const flags = await readFlags(env, { fresh: true })
  flags[source] = on
  await env.KV?.put(FLAGS_KEY, JSON.stringify(flags))
  memo = { at: Date.now(), flags }
  return flags
}

export function __resetFlags() {
  memo = null
}
