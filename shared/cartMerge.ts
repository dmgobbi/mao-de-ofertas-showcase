import type { PackItem } from './types'

/**
 * Une dois carrinhos por oferta (`deal.id`), sem apagar nenhum dos lados:
 * - quantidade: a maior das duas (somar duplicaria itens ao entrar duas vezes no mesmo aparelho);
 * - comprado: se qualquer lado marcou como comprado, fica comprado (compra é um fato, não volta sozinha);
 * - dados da oferta: os do lado mais recente (`at` maior).
 * A ordem preserva a do primeiro carrinho e acrescenta o que só existe no segundo.
 */
export function mergeCarts(a: PackItem[], b: PackItem[]): PackItem[] {
  const out = new Map<string, PackItem>()
  for (const item of a) out.set(item.deal.id, item)
  for (const item of b) {
    const ex = out.get(item.deal.id)
    if (!ex) {
      out.set(item.deal.id, item)
      continue
    }
    const newer = item.at > ex.at ? item : ex
    out.set(item.deal.id, { ...newer, qty: Math.min(99, Math.max(ex.qty, item.qty)), bought: !!(ex.bought || item.bought), at: Math.min(ex.at, item.at) })
  }
  return [...out.values()]
}
