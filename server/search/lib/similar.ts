import { looksLikePart } from '../../../shared/anchor'
import { classifyCategory } from '../../../shared/categories'
import { discountOf, hasVerifiableDiscount } from '../../../shared/discount'
import { canonicalQuery } from '../../../shared/ptSynonyms'
import { norm } from '../../../shared/text'
import type { Deal } from '../../../shared/types'

/**
 * Busca fina com desconto obrigatório: abaixo de SIMILAR_MIN cartas com desconto comprovado, a 1ª página emenda ofertas
 * PARECIDAS (mesma família de produto), sempre com desconto comprovado. Nunca entra carta sem desconto.
 */
export const SIMILAR_MIN = 6
export const SIMILAR_TOTAL = 12
const PER_STORE = 4

type Family = {
  /** A consulta (sem acento) cai nesta família. */
  when: RegExp
  /** Títulos que são o “produto irmão” da busca (vão na frente). */
  prefer: RegExp
  /** Vizinhos próximos (vêm depois dos irmãos). Sem isto, só os irmãos entram. */
  near?: RegExp
  /** Categorias do classificador de onde as parecidas podem vir. */
  categories: string[]
}

/** Nunca é “parecida” de nada: relógio, teclado, mouse… caem nas categorias de informática/games por palavra solta. */
const NEVER = /\b(relogio|smartwatch|watch|teclado|mouse|mousepad|pen ?drive|cartao de memoria|micro ?sd|camiseta|camisa|moletom|pijama|infantil|pelucia|boneco|boneca|brinquedo|quebra cabeca|coifa|lampada|aspirador)\b/
const NEVER_CONSOLE = /\bjogo de laminas? para serra tico tico\b/

const FAMILIES: Family[] = [
  {
    when: /\b(ps5|ps4|playstation|xbox|nintendo|switch|console|consoles|dualsense)\b/,
    // Para busca curta de PlayStation, o console abre a vitrine; jogos ficam no degrau seguinte.
    prefer: /\bconsole\b|^(?:sony )?playstation 5\b|^ps5\b|\b(?:kit|bundle|combo)\b.*\b(?:console|playstation 5|ps5)\b/,
    near: /\b(jogos?|dualsense|controles? (?:sem fio )?(?:sony )?ps5|headset\b.*\b(?:ps5|playstation)|\b(?:ps5|playstation)\b.*\bheadset|microfones?\b.*\b(?:ps5|playstation)|\b(?:ps5|playstation)\b.*\bmicrofones?|placa de som\b.*\b(?:ps5|playstation)|\b(?:ps5|playstation)\b.*\bplaca de som|bases? de carregamento\b.*\b(?:ps5|playstation)|\b(?:ps5|playstation)\b.*\bbases? de carregamento)\b/,
    categories: ['games', 'audio', 'informatica'],
  },
  {
    when: /\b(tablet|tablets|ipad|galaxy tab)\b/,
    prefer: /\b(tablet|tablets|ipad|galaxy tab)\b/,
    categories: ['celulares', 'informatica'],
  },
  {
    when: /\b(geladeira|geladeiras|refrigerador|refrigeradores|freezer|freezers)\b/,
    prefer: /\b(geladeira|geladeiras|refrigerador|refrigeradores|freezer|freezers)\b/,
    near: /\b(freezer|freezers)\b/,
    categories: ['casa'],
  },
  {
    when: /\b(monitor|monitores)\b/,
    prefer: /\b(monitor|monitores)\b/,
    near: /\b(notebook|pc gamer|computador)\b/,
    categories: ['informatica', 'games', 'tv'],
  },
  {
    when: /\b(celular|celulares|smartphone|smartphones|iphone|galaxy|redmi|poco|moto|xiaomi|pixel)\b/,
    prefer: /\b(iphone|celular|celulares|smartphone|smartphones|galaxy [asmz]\d|redmi|poco|moto [ge]\d|motorola|xiaomi|pixel)\b/,
    near: /\b(tablet|ipad)\b/,
    categories: ['celulares'],
  },
  {
    when: /\b(notebook|notebooks|laptop|macbook|chromebook)\b/,
    prefer: /\b(notebook|notebooks|laptop|macbook|chromebook)\b/,
    near: /\b(monitor|pc gamer|computador)\b/,
    categories: ['informatica', 'games'],
  },
  {
    when: /\b(tv|tvs|televisao|smart tv)\b/,
    prefer: /\b(tv|tvs|televisao|smart tv)\b/,
    near: /\b(soundbar|projetor|monitor)\b/,
    categories: ['tv', 'informatica'],
  },
  {
    when: /\b(air ?fryer|fritadeira)\b/,
    prefer: /\b(air ?fryer|fritadeira)\b/,
    near: /\b(forno eletrico|panela eletrica|grill)\b/,
    categories: ['cozinha'],
  },
  {
    when: /\b(fone|fones|headset|headphone|earbuds|airpods|tws)\b/,
    prefer: /\b(fone|fones|headset|headphone|headphones|earbuds|airpods|tws)\b/,
    near: /\b(caixa de som|soundbar)\b/,
    categories: ['audio'],
  },
]

/** Família da consulta (categorias de onde buscar parecidas), ou null quando ela não tem família clara. */
export function similarFamily(query: string): { categories: string[]; prefer: RegExp | null; near?: RegExp } | null {
  const q = canonicalQuery(query)
  const family = FAMILIES.find((f) => f.when.test(q))
  if (family) return family
  const category = classifyCategory(q)
  return category ? { categories: [category], prefer: null } : null
}

/** Título de um tipo de produto que nunca serve de “parecida” nem de exata do catálogo (a não ser que a própria consulta peça). */
export const neverFor = (query: string, title: string): boolean => {
  const q = canonicalQuery(query)
  const t = norm(title)
  return (NEVER.test(t) && !NEVER.test(q)) || (NEVER_CONSOLE.test(t) && /\b(ps5|playstation 5)\b/.test(q))
}

/** Carta que pode virar “parecida” desta consulta (família, desconto comprovado, sem peça nem digital) e o degrau dela (0 = irmão, 1 = vizinho). */
export function similarCheck(query: string, isDigital: (d: Deal) => boolean): ((d: Deal) => { tier: 0 | 1 } | null) | null {
  const family = similarFamily(query)
  if (!family) return null
  return (deal) => {
    if (!hasVerifiableDiscount(deal) || isDigital(deal) || looksLikePart(deal.title)) return null
    const title = norm(deal.title)
    // Uma busca específica por PS5 não pode ser preenchida por outro console ou por eletrônicos
    // que só mencionem compatibilidade; acessórios relacionados precisam citar PS5 no título.
    if (/\bps5\b/.test(canonicalQuery(query)) && !/\bps5\b|\bplaystation[ -]?5\b/.test(canonicalQuery(title))) return null
    if (neverFor(query, deal.title)) return null
    const category = classifyCategory(deal.title, deal.store.brand) ?? ''
    if (!family.categories.includes(category)) return null
    if (!family.prefer || family.prefer.test(title)) return { tier: 0 }
    return family.near?.test(title) ? { tier: 1 } : null
  }
}

/** Palavras da consulta (sem acento): cada uma tem de abrir alguma palavra do título (“fone” casa “fones”). */
export function titleHasAllWords(query: string, title: string): boolean {
  const canonical = canonicalQuery(query)
  const words = canonical.split(/\s+/).filter(Boolean)
  const titleText = /\bps5\b/.test(canonical) ? canonicalQuery(title) : norm(title)
  const titleWords = titleText.split(/[^a-z0-9]+/).filter(Boolean)
  return words.length > 0 && words.every((w) => titleWords.some((t) => t.startsWith(w)))
}

const storeOf = (d: Deal) => d.store.brand ?? d.store.slug

/**
 * Escolhe até `want` parecidas COM desconto comprovado, sem repetir `exclude` (ids), sem peça/acessório e sem passar de
 * PER_STORE por loja. As que casam com o “produto irmão” vêm primeiro, por desconto; o resto completa só nas categorias de reserva.
 */
export function pickSimilar(query: string, candidates: readonly Deal[], exclude: ReadonlySet<string>, want: number, isDigital: (d: Deal) => boolean): Deal[] {
  const check = similarCheck(query, isDigital)
  if (!check || want <= 0) return []
  const seen = new Set(exclude)
  const eligible: { deal: Deal; tier: 0 | 1; used: boolean }[] = []
  for (const deal of candidates) {
    if (seen.has(deal.id)) continue
    const ok = check(deal)
    if (!ok) continue
    seen.add(deal.id)
    eligible.push({ deal, tier: ok.tier, used: /\busad[oa]\b/.test(norm(deal.title)) })
  }
  eligible.sort((a, b) => a.tier - b.tier || Number(a.used) - Number(b.used) || discountOf(b.deal) - discountOf(a.deal))
  const perStore = new Map<string, number>()
  const out: Deal[] = []
  for (const { deal } of eligible) {
    const store = storeOf(deal)
    if ((perStore.get(store) ?? 0) >= PER_STORE) continue
    perStore.set(store, (perStore.get(store) ?? 0) + 1)
    out.push(deal)
    if (out.length >= want) break
  }
  return out
}
