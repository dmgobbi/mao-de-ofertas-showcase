import type { PublicDeal } from '../../shared/types'
import { trackDeal } from './events'
import { folded, hand } from './hand'
import { tasteStore } from './tasteProfile'

/**
 * Decisão sobre uma oferta (segurar = carrinho, passar = descartar) e o seu desfazer.
 * Mesma regra na Mesa e na Home: carrinho local (anônimo), gosto aprendido e telemetria.
 */
export function holdDeal(deal: PublicDeal) {
  hand.add(deal)
  try {
    navigator.vibrate?.(12)
  } catch {
    /* sem vibração */
  }
  tasteStore.event('hold', deal)
  trackDeal('hold', deal)
}

export function passDeal(deal: PublicDeal) {
  folded.add(deal.id)
  tasteStore.recordPass(deal)
  trackDeal('pass', deal)
}

export function undoDecision(deal: PublicDeal, dir: 'left' | 'right') {
  if (dir === 'right') hand.remove(deal.id)
  else folded.delete(deal.id)
}
