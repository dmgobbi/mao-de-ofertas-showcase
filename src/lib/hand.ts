import { useSyncExternalStore } from 'react'
import type { PackItem, PublicDeal } from '../../shared/types'
import { dealWithCoupon } from './coupons'

/** “Sua Mão”: store mínimo persistido em localStorage (sobrevive a refresh). */
const KEY = 'mdo:hand:v1'

function load(): PackItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((i) => i?.deal?.id && i?.deal?.url) : []
  } catch {
    return []
  }
}

let items: PackItem[] = load()
const subs = new Set<() => void>()

function commit(next: PackItem[]) {
  items = next
  try {
    localStorage.setItem(KEY, JSON.stringify(items))
  } catch {
    /* quota / modo privado */
  }
  subs.forEach((f) => f())
}

export const hand = {
  get: () => items,
  has: (id: string) => items.some((i) => i.deal.id === id),
  add(found: PublicDeal, qty = 1) {
    // O cupom descoberto depois da resposta vai junto para o carrinho (é lá que a pessoa vai usá-lo).
    const deal = dealWithCoupon(found)
    const ex = items.find((i) => i.deal.id === deal.id)
    commit(ex ? items.map((i) => (i === ex ? { ...i, deal: dealWithCoupon(i.deal), qty: i.qty + qty, bought: false } : i)) : [...items, { deal, qty, at: Date.now() }])
  },
  remove: (id: string) => commit(items.filter((i) => i.deal.id !== id)),
  setQty: (id: string, qty: number) =>
    commit(qty < 1 ? items.filter((i) => i.deal.id !== id) : items.map((i) => (i.deal.id === id ? { ...i, qty: Math.min(99, qty) } : i))),
  setBought: (id: string, bought: boolean) => commit(items.map((i) => (i.deal.id === id ? { ...i, bought } : i))),
  /** Recoloca um item removido (toast de desfazer), preservando qtd, estado e data. */
  restore(item: PackItem) {
    if (items.some((i) => i.deal.id === item.deal.id)) return
    commit([...items, item])
  },
  /** Tira vários itens de uma vez (Limpar carrinho / Limpar comprados) numa única gravação. */
  removeMany(ids: string[]) {
    const drop = new Set(ids)
    commit(items.filter((i) => !drop.has(i.deal.id)))
  },
  /**
   * Desfaz um “Limpar”: devolve exatamente os itens tirados (qtd, estado e data) na ordem original de
   * `before`, mantendo o que mudou desde então e o que entrou depois no fim.
   */
  restoreMany(cleared: PackItem[], before: PackItem[]) {
    const back = new Map(cleared.map((i) => [i.deal.id, i]))
    const now = new Map(items.map((i) => [i.deal.id, i]))
    const ordered = before.flatMap((i) => {
      const cur = now.get(i.deal.id) ?? back.get(i.deal.id)
      return cur ? [cur] : []
    })
    const seen = new Set(ordered.map((i) => i.deal.id))
    commit([...ordered, ...items.filter((i) => !seen.has(i.deal.id))])
  },
  /** Troca o carrinho inteiro (ex.: ao unir com o da conta depois de entrar). */
  replaceAll: (next: PackItem[]) => commit(next),
  subscribe(f: () => void) {
    subs.add(f)
    return () => subs.delete(f)
  },
}

export const useHand = () => useSyncExternalStore(hand.subscribe, hand.get)

/* ---- cartas já passadas na sessão (não reaparecem ao re-dar a mão) ---- */
const FOLD_KEY = 'mdo:folded:v1'
function saveFolded(ids: Set<string>) {
  try {
    sessionStorage.setItem(FOLD_KEY, JSON.stringify([...ids].slice(-600)))
  } catch {
    /* mantém a sessão em memória quando o armazenamento está indisponível */
  }
}

export const folded = {
  set: (() => {
    try {
      return new Set<string>(JSON.parse(sessionStorage.getItem(FOLD_KEY) ?? '[]'))
    } catch {
      return new Set<string>()
    }
  })(),
  add(id: string) {
    this.set.add(id)
    saveFolded(this.set)
  },
  delete(id: string) {
    if (this.set.delete(id)) saveFolded(this.set)
  },
}
