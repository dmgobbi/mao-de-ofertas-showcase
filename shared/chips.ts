import { CATEGORIES } from './categories'

/** Chips: cada categoria da taxonomia (shared/categories.ts) vira uma busca real, aquecida pelo cron. */
export type Chip = {
  id: string
  label: string
  /** Termos de busca enviados ao feed (resultados são mesclados). Vazio = feed “em alta”. */
  terms: string[]
  /** Teto de preço aplicado quando o chip é tocado diretamente. */
  maxPrice?: number
  /** Palavras (sem acento) que, num prompt livre, ativam este chip. */
  keywords: string[]
  /** Rótulo usado na fala do Dealer (“uma mão de …”). */
  noun: string
}

export const CHIPS: Chip[] = [
  { id: 'hot', label: 'Em alta', terms: [], keywords: [], noun: 'ofertas em alta' },
  ...CATEGORIES.map((c) => ({ id: c.id, label: c.label, terms: c.terms, keywords: c.dealerKeywords, noun: c.noun })),
]

export const chipById = (id?: string | null) => CHIPS.find((c) => c.id === id)
