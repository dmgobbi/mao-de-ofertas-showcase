import { classifyCategory } from './categories'
import { canonicalQuery, synonymGroup } from './ptSynonyms'
import { isFurniturePuff, isSearchSynonym } from './relevance'
import { PARTICLES, norm, productAccessory, productSubject, similarTerm } from './text'
import { stripLeadingTags } from './title'

/**
 * Escada de relaxamento da busca (pura, sem rede): quando as exatas acabam, o deck do cliente alarga a consulta aos poucos
 * em vez de terminar numa tela vazia.
 *   “kit puff courino redondo” → “puff corino” → “puff” → categoria (Casa & eletro…)
 * 1. sem embalagem/quantidade/forma/tamanho/cor (kit, kit 2, redondo, grande, preto…), já na grafia de loja; números de modelo ficam;
 * 2. sem o material (corino, linho…), ficando com o produto;
 * 3. só as primeiras palavras, uma a menos por degrau;
 * 4. a categoria do produto, quando a taxonomia reconhece.
 * Nunca devolve a própria consulta nem repete degrau.
 */
export type RelaxStep = { kind: 'query'; q: string } | { kind: 'category'; chip: string }

const PACKAGING = new Set('kit kits combo combos conjunto conjuntos pacote pacotes jogo jogos par pares unidade unidades'.split(' '))
const DESCRIPTOR = new Set((
  'redondo redonda redondos redondas quadrado quadrada retangular oval grande grandes pequeno pequena pequenos pequenas medio media mini gigante infantil adulto adulta ' +
  'preto preta branco branca bege cinza azul verde vermelho vermelha amarelo rosa roxo marrom cafe caramelo grafite creme nude dourado prata'
).split(' '))
const SHAPE = /^(?:redond[oa]s?|quadrad[oa]s?|retangulares?|retangular|ovais|oval)$/
const MATERIAL = new Set('linho suede veludo boucle chenille jacquard camurca tecido sintetico couro napa'.split(' '))

/** Móveis que a taxonomia geral não classifica (e que não devem mudar a categoria dos títulos: “powder puff” é maquiagem). */
const FURNITURE_HINT = /\b(?:puffs?|pufe?s?|banquet(?:a|as|inha|inhas)|banquinhos?|poltronas?|recamier|estofad[oa]s?)\b/
// “pro” é partícula (para o) mas também variante de modelo (iPhone 15 Pro): fica.
const words = (q: string) => (norm(q).match(/[a-z0-9]+/g) ?? []).filter((w) => !PARTICLES.has(w) || w === 'pro')
const isMaterial = (w: string) => MATERIAL.has(w) || !!synonymGroup(w)?.includes('corino')

function withoutPackaging(tokens: string[]): string[] {
  return tokens.filter((word, index) => !PACKAGING.has(word)
    && !(/^\d+$/.test(word) && PACKAGING.has(tokens[index - 1] ?? '')))
}

export function relaxationLadder(query: string): RelaxStep[] {
  const original = words(query)
  if (!original.length) return []
  const originalKey = original.join(' ')
  const steps: RelaxStep[] = []
  const seen = new Set<string>([originalKey, norm(query), canonicalQuery(query)])
  const push = (list: string[]) => {
    const q = canonicalQuery(list.join(' '))
    if (!q || seen.has(q)) return
    seen.add(q)
    steps.push({ kind: 'query', q })
  }

  const unpackaged = withoutPackaging(original)
  const withoutDescriptors = unpackaged.filter((word) => !DESCRIPTOR.has(word))
  const core = withoutDescriptors.length ? withoutDescriptors : unpackaged
  if (core.length && core.length < original.length) push(core)

  if (original.some(isMaterial) && original.some((word) => SHAPE.test(word))) {
    push(unpackaged.filter((word) => !isMaterial(word) && (!DESCRIPTOR.has(word) || SHAPE.test(word))))
  }
  const noMaterial = core.filter((w) => !isMaterial(w))
  if (noMaterial.length && noMaterial.length < core.length) push(noMaterial)

  const base = noMaterial.length ? noMaterial : core
  for (let n = base.length - 1; n >= 1; n--) push(base.slice(0, n))

  const category = classifyCategory(originalKey) ?? (FURNITURE_HINT.test(originalKey) && !/\bpowder\b/.test(originalKey) ? 'casa' : null)
  if (category) steps.push({ kind: 'category', chip: category })
  return steps
}

/** A escada pode trocar atributos, mas a carta nova precisa continuar o mesmo tipo de produto. */
export function matchesRelaxationAnchor(query: string, title: string): boolean {
  if (isFurniturePuff(query)) return isFurniturePuff(title)
  const anchor = withoutPackaging(words(query)).find((word) => !DESCRIPTOR.has(word) && !isMaterial(word))
  if (!anchor) return false
  const name = norm(stripLeadingTags(title))
  const category = classifyCategory(query)
  if (category && classifyCategory(name) !== category) return false
  const queryAccessory = productAccessory(query)
  const titleAccessory = productAccessory(name)
  if ((queryAccessory?.role === 'item') !== (titleAccessory?.role === 'item')) return false
  const identity = similarTerm(query)
  if (/\d/.test(identity) && similarTerm(name) !== identity) return false
  return words(productSubject(name)).some((word) => sameProductWord(anchor, word))
}

const sameProductWord = (a: string, b: string) =>
  a === b || a + 's' === b || a === b + 's' || isSearchSynonym(a, b)
