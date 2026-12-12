import { norm } from './text'
import { stripLeadingTags } from './title'

/**
 * Ordem das ofertas numa busca: RELEVÂNCIA primeiro, preço só desempata.
 *  - o produto pedido aparece cedo no título (“Fritadeira Air Fryer 4L” > “Formas Descartáveis para Airfryer”);
 *  - armadilha de acessório: papel, forma, capa, película, cabo, adaptador, suporte, refil, case… afundam quando a busca é pelo
 *    aparelho (“airfryer”, “iphone”) — mas continuam em cima quando a busca é pelo acessório (“capa iphone”);
 *  - preço muito abaixo do normal da busca (R$ 6,30 numa busca de R$ 300) é quase sempre peça/consumível.
 * Pura e determinística.
 */

const TRAP_WORDS = [
  'papel', 'papeis', 'forma', 'formas', 'descartavel', 'descartaveis', 'capa', 'capas', 'capinha', 'capinhas', 'pelicula', 'peliculas', 'cabo', 'cabos',
  'adaptador', 'adaptadores', 'suporte', 'suportes', 'case', 'cases', 'tampa', 'tampas', 'grelha', 'grelhas', 'cesto', 'cestos', 'bandeja', 'bandejas', 'tapete', 'forro', 'protetor',
  'carregador', 'carregadores', 'fonte', 'filtro', 'filtros', 'peca', 'pecas', 'reposicao', 'acessorio', 'acessorios', 'sacos', 'saco', 'helice', 'borracha', 'vedacao', 'avulso',
]
const tokens = (s: string) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
const stem = (w: string) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
const trapStems = new Set(TRAP_WORDS.map(stem))

export type RankInput = { title: string; price: number }

/** Posição (0 = primeira palavra) onde o produto pedido aparece no título; -1 se não aparece. Aceita “air fryer” ≈ “airfryer”. */
export function nounPosition(title: string, query: string[]): number {
  // `[Grupo de 3]`, `[Whats Magalu]`… não fazem parte do produto: a posição conta a partir do nome de verdade.
  const t = tokens(stripLeadingTags(title)).map(stem)
  const wants = new Set(query.map(stem))
  const compact = [...wants].join('')
  for (let i = 0; i < t.length; i++) {
    if (wants.has(t[i])) return i
    if (i + 1 < t.length && (wants.has(t[i] + t[i + 1]) || t[i] + t[i + 1] === compact)) return i
  }
  return -1
}

/**
 * O título é um acessório/consumível do que foi buscado (e a busca NÃO pediu o acessório)?
 * A palavra-armadilha só conta ANTES do produto (“Papel Manteiga para Airfryer”, “Capa iPhone 15”):
 * “Air Fryer 4L com Cesto e Grelha” é um aparelho que vem com acessórios, não um acessório.
 */
export function isAccessoryTrap(title: string, query: string[]): boolean {
  const asked = new Set(query.map(stem))
  const t = tokens(stripLeadingTags(title))
  const trapAt = t.findIndex((w) => trapStems.has(stem(w)) && !asked.has(stem(w)))
  if (trapAt < 0) return false
  const pos = nounPosition(title, query)
  return pos < 0 || trapAt < pos
}

/**
 * “Capa para iPhone”, “Formas Descartáveis para Airfryer”: o produto buscado só aparece como ALVO (depois de “para”).
 * “Refil para Perfume” numa busca por refil não é alvo: a palavra pedida vem antes do “para”.
 */
export function isForTarget(title: string, query: string[]): boolean {
  const t = tokens(stripLeadingTags(title))
  const para = t.indexOf('para')
  if (para < 0) return false
  const pos = nounPosition(title, query)
  return pos > para
}

export function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Nota de relevância (maior = melhor); só a FAIXA ({@link relevanceTier}) separa as ofertas, o preço desempata dentro dela.
 *  2  produto no começo do título, ou posição desconhecida (sinônimos: “headphone” ≈ “fone”) — benefício da dúvida
 *  1  produto só no fim do título
 *  0  preço < 20% da mediana da busca (peça/consumível)
 * <0  acessório/consumível do que foi pedido (“Papel Manteiga para Airfryer”, “Capa iPhone 15”)
 */
export function relevanceScore(d: Pick<RankInput, 'title' | 'price'>, query: string[], medianPrice: number): number {
  const pos = nounPosition(d.title, query)
  let score = pos > 3 ? 1.2 : 2.2
  if (isAccessoryTrap(d.title, query)) score -= 3
  if (isForTarget(d.title, query)) score -= 2.5
  if (medianPrice > 0 && d.price < medianPrice * 0.2) score -= 1.5
  return score
}

/** Faixa de relevância: dentro da mesma faixa, quem decide é o desempate (marca conhecida, preço). */
export const relevanceTier = (score: number): number => Math.floor(score)
