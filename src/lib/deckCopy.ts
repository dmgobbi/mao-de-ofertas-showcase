import { brandByKey } from '../../shared/brands'
import { chipById } from '../../shared/chips'
import { money } from './format'
import type { DeckState } from './useDeck'

/** Título curto do baralho: chip ou busca, mais filtros ativos. */
export function describe(f: DeckState['filter'], queryText?: string, fromSimilar = false): string {
  const bits: string[] = []
  const chip = chipById(f.chip)
  if (chip) bits.push(chip.label)
  else if (f.q) bits.push(f.related || fromSimilar ? `parecidas com ${queryText ?? f.q}` : (queryText ?? f.q))
  if (f.store) bits.push(brandByKey(f.store)?.name ?? f.store)
  if (!bits.length) bits.push('Em alta')
  if (f.max && !(chip && chip.maxPrice === f.max)) bits.push(`até ${money(f.max)}`)
  if (f.free) bits.push('frete grátis')
  if (f.disc) bits.push('com desconto')
  return bits.join(' · ')
}
