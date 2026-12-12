import type { PackItem } from '../../shared/types'
import { savedOf } from './format'

export type PackGroup = { key: string; name: string; domain?: string; brand?: string; items: PackItem[] }

export function groupByStore(items: PackItem[]): PackGroup[] {
  const m = new Map<string, PackGroup>()
  for (const it of items) {
    const s = it.deal.store
    const key = s.brand ?? s.domain ?? s.slug
    const g = m.get(key) ?? { key, name: s.name, domain: s.domain, brand: s.brand, items: [] }
    g.items.push(it)
    m.set(key, g)
  }
  return [...m.values()].sort((a, b) => b.items.length - a.items.length)
}

export const packTotals = (items: { deal: PackItem['deal']; qty: number }[]) => ({
  subtotal: items.reduce((n, i) => n + i.deal.price * i.qty, 0),
  saved: items.reduce((n, i) => n + savedOf(i.deal) * i.qty, 0),
  count: items.reduce((n, i) => n + i.qty, 0),
})
