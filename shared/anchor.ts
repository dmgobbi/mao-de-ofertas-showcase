import { isHeroSharp } from './productImage'
import { norm } from './text'
import type { Deal, PublicDeal } from './types'

/**
 * Âncora de preço HONESTA: só mostramos “De R$ X” quando X vem da loja (ListPrice / compare_at) ou do título da oferta
 * e passa nas regras abaixo. Nunca inventamos preço original.
 */
export const ANCHOR_MAX_RATIO = 3
export const ANCHOR_MIN_PCT = 5
export const ANCHOR_MAX_PCT = 85

type Priced = Pick<Deal, 'price'> & { originalPrice?: number | null }

/** Percentual de desconto real se o par (original, atual) é plausível; senão null. */
export function anchorPct(d: Priced): number | null {
  const { price, originalPrice: was } = d
  if (!(price > 0) || !was || !(was > price)) return null
  if (was > ANCHOR_MAX_RATIO * price) return null // “metade do dobro”/ListPrice absurdo (ex.: 9999876)
  const pct = Math.round((1 - price / was) * 100)
  return pct >= ANCHOR_MIN_PCT && pct <= ANCHOR_MAX_PCT ? pct : null
}

export const hasSaneAnchor = (d: Priced): boolean => anchorPct(d) !== null

/** Peças de reposição / consumíveis: têm “desconto” de verdade, mas não são o produto que abre a vitrine. */
const PART = /\b(?:helice|peca|pecas|reposicao|refil|refis|placas? (?:de )?potencia|filtro para|acessorio para|acessorios para|borracha|vedacao|resistencia|tampa|grelha|jarra avulsa|copo avulso|adaptador|cabo|capa|capinha|pelicula|suporte|papel|descartavel|descartaveis|forma|formas|sacos?|sacola)\b/

/** Só vale antes de “com / e / + / inclui”: “Panela com Tampa” é a panela; “Tampa para Panela” é a peça. */
export const looksLikePart = (title: string): boolean => PART.test(norm(title).split(/\s(?:com|e|inclui|incluso|\+)\s/)[0])

/** Abaixo disto o “achado” costuma ser peça/brinde: não é vitrine. */
export const HERO_MIN_PRICE = 40
export const HERO_MIN_PCT = 15

type HeroCandidate = Pick<PublicDeal, 'price' | 'originalPrice' | 'imageUrl' | 'title'> & { digital?: boolean; temperature?: number | null }

/** Pode ser a 1ª carta da Home: produto físico, foto, âncora real e desconto de peso. */
export function heroEligible(d: HeroCandidate): boolean {
  if (d.digital || !d.imageUrl) return false
  if (d.price < HERO_MIN_PRICE) return false
  const pct = anchorPct(d)
  if (pct === null || pct < HERO_MIN_PCT) return false
  if (!isHeroSharp(d.imageUrl)) return false
  return !looksLikePart(d.title)
}

const heroScore = (d: HeroCandidate): number => {
  const pct = anchorPct(d) ?? 0
  const heat = Math.log1p(Math.max(0, d.temperature ?? 0)) / Math.log1p(5000)
  const value = Math.min(1, Math.log(Math.max(d.price, 1)) / Math.log(3000))
  return 0.5 * Math.min(pct, 70) / 70 + 0.3 * value + 0.2 * Math.min(1, heat)
}

/** O melhor candidato a 1ª carta, ou null se nenhum passa (aí o chamador mantém a ordem que já tinha). */
export function pickHero<T extends HeroCandidate>(deals: readonly T[]): T | null {
  let best: T | null = null
  let bestScore = -1
  for (const d of deals) {
    if (!heroEligible(d)) continue
    const s = heroScore(d)
    if (s > bestScore) {
      best = d
      bestScore = s
    }
  }
  return best
}
