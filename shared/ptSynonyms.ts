import { norm } from './text'

/**
 * Sinônimos e grafias do varejo brasileiro (pura, sem rede). Uma única fonte para os três lugares que comparam palavras:
 * `isSearchSynonym` (classificador da comunidade), o filtro rígido das lojas ao vivo e a reescrita da consulta enviada às lojas.
 *
 * Palavras em forma normalizada (`norm`: sem acento, minúsculas), então “sofá” = “sofa” e “decoração” = “decoracao” já valem sem entrada própria.
 * Singular/plural: quem compara tolera o “s” final. Cada grupo lista a forma comercial primeiro (a que as lojas mais usam no título).
 * NÃO são sinônimos: “couro” (couro de verdade) ≠ “corino” (sintético).
 */
export const PT_SPELLING_GROUPS: readonly (readonly string[])[] = [
  // Material sintético: “corino” é a grafia de loja; “courino” é a do cliente.
  ['corino', 'courino', 'courinho', 'corinho', 'courissimo', 'corissimo'],
  ['puff', 'puf', 'pufe'],
  ['recamier', 'recamie', 'reclamier'],
  // Uma palavra ou duas, conforme a grafia mais comum na busca e no catálogo.
  ['airfryer', 'air-fryer'],
  ['ps5', 'ps-5'],
]

/** Palavras diferentes para a mesma coisa: casam entre si, mas a consulta enviada às lojas não é reescrita. */
export const PT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['banqueta', 'banquinho', 'banquetinha'],
  ['decoracao', 'decorativo', 'decorativa'],
  ['luminaria', 'abajur'],
  ['estofado', 'estofada'],
  ['celular', 'smartphone'],
  ['notebook', 'laptop'],
  ['geladeira', 'refrigerador'],
  ['tv', 'televisao'],
]

const stems = (w: string): string[] => {
  const out = [w]
  if (w === 'tvs') out.push('tv')
  if (w.length <= 3) return out
  if (w.endsWith('oes')) out.push(w.slice(0, -3) + 'ao')
  if (w.endsWith('es')) out.push(w.slice(0, -2))
  if (w.endsWith('s')) out.push(w.slice(0, -1))
  return out
}

const BY_WORD = new Map<string, readonly string[]>()
const SPELLING = new Set<readonly string[]>()
for (const [groups, spelling] of [[PT_SPELLING_GROUPS, true], [PT_SYNONYM_GROUPS, false]] as const) {
  for (const raw of groups) {
    const group = raw.map((w) => norm(w))
    if (spelling) SPELLING.add(group)
    for (const word of group) BY_WORD.set(word, group)
  }
}

/** Grupo de sinônimos da palavra (tolerante a plural), ou `undefined`. */
export function synonymGroup(word: string): readonly string[] | undefined {
  const w = norm(word)
  return stems(w).map((candidate) => BY_WORD.get(candidate)).find(Boolean)
}

/** As duas palavras são grafias/sinônimos uma da outra (singular/plural e acento tolerados)? */
export function sameSynonym(a: string, b: string): boolean {
  const group = synonymGroup(a)
  if (!group) return false
  return stems(norm(b)).some((candidate) => group.includes(candidate))
}

/**
 * Termos mais específicos que a consulta genérica também aceita no título.
 * Não vale o contrário: "iphone" não casa com qualquer smartphone.
 */
export const PT_HYPONYMS: Readonly<Record<string, readonly string[]>> = {
  celular: ['iphone'],
  smartphone: ['iphone'],
}

/** A palavra da consulta casa com a do título: sinônimo bilateral ou hipônimo (só nesta direção). */
export function queryWordMatchesTitle(queryWord: string, titleWord: string): boolean {
  if (sameSynonym(queryWord, titleWord)) return true
  const narrower = stems(norm(queryWord)).map((candidate) => PT_HYPONYMS[candidate]).find(Boolean)
  return !!narrower && stems(norm(titleWord)).some((candidate) => narrower.includes(candidate))
}

/** Formas mais específicas aceitas no título para esta palavra da consulta. */
export function hyponymsOf(word: string): readonly string[] {
  const found = stems(norm(word)).map((candidate) => PT_HYPONYMS[candidate]).find(Boolean)
  return found ?? []
}

/**
 * Reescreve a consulta com a grafia comercial de cada palavra (“puff courino redondo” → “puff corino redondo”).
 * Uma só reescrita por consulta: as lojas buscam por texto, então basta a forma que elas usam. Sem mudança → a própria consulta.
 */
export function canonicalQuery(query: string): string {
  // Estas grafias cruzam limite de palavra; resolva antes do mapa palavra a palavra.
  const normalized = norm(query)
    .replace(/\bair[ -]?fryer\b/g, 'airfryer')
    .replace(/\bplaystation[ -]?5\b/g, 'ps5')
    .replace(/\bps[ -]?5\b/g, 'ps5')
    // As lojas usam “geladeira” com mais frequência que “refrigerador”. O classificador continua aceitando as duas.
    .replace(/\brefrigeradores\b/g, 'geladeiras')
    .replace(/\brefrigerador\b/g, 'geladeira')
  const words = normalized.split(' ').filter(Boolean)
  return words.map((w) => {
    const group = synonymGroup(w)
    if (!group || !SPELLING.has(group)) return w
    const plural = w.length > 3 && w.endsWith('s') && !BY_WORD.has(w)
    return plural ? group[0] + 's' : group[0]
  }).join(' ')
}
