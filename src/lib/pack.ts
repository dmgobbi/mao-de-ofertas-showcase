import type { PackItem } from '../../shared/types'

export type PackTab = 'buy' | 'done'

/** Qual aba do Pack abre primeiro: com pendentes, “Para comprar”; só comprados, direto no histórico. */
export function packEntryTab(items: PackItem[]): PackTab {
  const pending = items.some((i) => !i.bought)
  return !pending && items.some((i) => i.bought) ? 'done' : 'buy'
}

/** Itens pendentes no carrinho (soma das quantidades) — o número do selo do Carrinho. */
export const cartCount = (items: PackItem[]): number => items.filter((i) => !i.bought).reduce((n, i) => n + i.qty, 0)
