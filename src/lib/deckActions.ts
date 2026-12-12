import type { PublicDeal } from '../../shared/types'

/** Ações da Mesa. Um objeto só, para o interface do Deck não crescer um prop por botão. */
export type DeckActions = {
  onBack: () => void
  /** `surface: 'grid'` também confirma o Passar com o aviso (na grade a peça some; na Mesa a dock já tem Desfazer). */
  onSwipe: (d: PublicDeal, dir: 'left' | 'right', surface?: 'deck' | 'grid') => void
  onUndo: () => boolean
  onRefine: () => void
  onSimilar: (term: string, from?: PublicDeal) => void
  onRetry: () => void
  onOpenPack: () => void
  onRelated: () => void
  onHot: () => void
  onLoadMore: () => void
  /** Liga/desliga “Só com desconto” na mão atual (o filtro mora na mesa, não na Home). */
  onToggleDisc: () => void
}
