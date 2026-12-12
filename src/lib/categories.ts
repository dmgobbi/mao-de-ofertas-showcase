import { CATEGORIES, classifyCategory } from '../../shared/categories'
import { chipById, type Chip } from '../../shared/chips'
import type { PublicDeal } from '../../shared/types'
import type { Profile, Tab } from './tasteProfile'
import type { TasteVector } from './ranker'

/**
 * Abas de categoria DIRIGIDAS PELOS DADOS: nada de lista fixa (“Café especial”, “Tech até R$ 250”…).
 * Os rótulos vêm da taxonomia escrita à mão (shared/categories.ts); o que APARECE e em que ordem vem do que está vivo agora:
 *  - só categorias com ≥ 8 ofertas vivas (dá para encher uma mão);
 *  - ordem: Pra você → Em alta → (busca recente) → 2 categorias de que a pessoa mais gosta → o resto por volume × calor;
 *  - no máximo 7 abas; categoria que a pessoa passou 3+ vezes vai para o fim, mas não some.
 */
export const MIN_LIVE_DEALS = 8
export const MAX_TABS = 7
/** 3 passes (0,6 cada) sem nenhum positivo: “não é a minha”. */
const DISLIKE_MASS = 1.79

export type LiveCategory = { id: string; count: number; /** calor médio normalizado 0–1 */ heat: number }

/** Quantas ofertas vivas (com foto) cada categoria tem no lote, e o calor médio. Assinaturas/digitais não contam. */
export function liveCategories(deals: readonly PublicDeal[]): LiveCategory[] {
  const acc = new Map<string, { n: number; heat: number }>()
  for (const d of deals) {
    if (!d.imageUrl || d.digital) continue
    const id = d.category ?? classifyCategory(d.title, d.store?.brand)
    if (!id) continue
    const a = acc.get(id) ?? { n: 0, heat: 0 }
    a.n += 1
    a.heat += Math.log1p(Math.max(0, d.temperature ?? 0))
    acc.set(id, a)
  }
  const maxHeat = Math.log1p(5000)
  return [...acc].map(([id, a]) => ({ id, count: a.n, heat: Math.min(1, a.heat / a.n / maxHeat) }))
}

/** Prioridade de uma categoria pelos dados: volume × calor (calor entra como 0,5–1,5 para volume ainda importar sem calor). */
const weight = (c: LiveCategory) => c.count * (0.5 + c.heat)

export function buildTabs(profile: Profile, live: readonly LiveCategory[] | null, vec?: TasteVector | null): Tab[] {
  const tabs: Tab[] = [{ kind: 'foryou' }]
  const hot = chipById('hot')
  if (hot) tabs.push({ kind: 'chip', chip: hot })
  if (profile.lastSearch && !classifyCategory(profile.lastSearch)) tabs.push({ kind: 'search', q: profile.lastSearch })
  if (!live) return tabs.slice(0, MAX_TABS)

  const order = new Map(CATEGORIES.map((c, i) => [c.id, i]))
  const eligible = live.filter((c) => c.count >= MIN_LIVE_DEALS && order.has(c.id))
  const disliked = (id: string) => !!vec && (vec.neg.category[id] ?? 0) >= DISLIKE_MASS && (vec.pos.category[id] ?? 0) === 0
  const mine = [...eligible]
    .filter((c) => (profile.scores[c.id] ?? 0) > 0 && !disliked(c.id))
    .sort((a, b) => (profile.scores[b.id] ?? 0) - (profile.scores[a.id] ?? 0) || weight(b) - weight(a))
    .slice(0, 2)
  const taken = new Set(mine.map((c) => c.id))
  const rest = eligible.filter((c) => !taken.has(c.id)).sort((a, b) => Number(disliked(a.id)) - Number(disliked(b.id)) || weight(b) - weight(a) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  for (const c of [...mine, ...rest]) {
    const chip = chipById(c.id)
    if (chip) tabs.push({ kind: 'chip', chip: chip as Chip })
  }
  return tabs.slice(0, MAX_TABS)
}
