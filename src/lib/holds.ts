/** Cliente de holds: fire-and-forget, nunca trava a UI. */

export function postHold(dealKey: string) {
  void fetch('/api/holds', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dealKey }),
    credentials: 'same-origin',
  }).catch(() => undefined)
}

export function deleteHold(dealKey: string) {
  void fetch('/api/holds', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dealKey }),
    credentials: 'same-origin',
  }).catch(() => undefined)
}

export async function fetchHoldCounts(keys: string[]): Promise<Record<string, number>> {
  const uniq = [...new Set(keys.filter(Boolean))].slice(0, 50)
  if (!uniq.length) return {}
  try {
    const res = await fetch('/api/holds?keys=' + encodeURIComponent(uniq.join(',')), { credentials: 'same-origin' })
    if (!res.ok) return {}
    const data = (await res.json()) as { counts?: Record<string, number> }
    return data.counts ?? {}
  } catch {
    return {}
  }
}

/** Prova social só aparece a partir de 2 holds — 0 e 1 ficam quietos. */
export const visibleHolds = (n?: number) => (typeof n === 'number' && n >= 2 ? n : 0)
