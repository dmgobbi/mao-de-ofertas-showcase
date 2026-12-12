/** minúsculas, sem acentos, espaços colapsados — chave de cache e comparação. */
export function norm(s: string): string {
  if (/^[a-z0-9]+$/.test(s)) return s
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Partículas do PT-BR sem valor de busca (já sem acento: “até” → “ate”). */
export const PARTICLES = new Set('de da do das dos para por com sem em no na nos nas um uma uns umas e ou a o as os ao aos que ate pra pro'.split(' '))

const STOP = new Set([...PARTICLES, ...'kit combo novo nova original oficial preto branco azul'.split(' ')])

const MODEL = /\b(rtx|gtx|rx|iphone|galaxy|ipad|ps)\s*(?:-\s*)?([a-z]?\d{1,4})(?=\b|(?:ti|super|pro|max|plus|mini|ultra|lite|fe|xtx?)\b)/
const VARIANT_SUFFIX = /^\s*(ti|super|pro|max|plus|mini|ultra|lite|fe|xtx?|slim)\b/
const CAPACITY = /^\s*[,/-]?\s*(\d+)\s*(gb|tb)\b/
export const FRAGRANCE_CONTAINER = /\b(?:porta[ -]?perfumes?|atomizador(?:es)?|frascos?|borrifador(?:es)?)\b/
const OTHER_ACCESSORIES = /\b(?:capas?|capinhas?|peliculas?|cases?|suportes?|adaptador(?:es)?|carregador(?:es)?|cabos?|adesivos?|carcacas?|bolsas?|mochilas?|estojos?|backplates?|waterblocks?|dissipador(?:es)?|fontes?|caixa vazia)\b/
export const ACCESSORY = new RegExp(`${OTHER_ACCESSORIES.source}|${FRAGRANCE_CONTAINER.source}`)
const COMPUTER_TYPE = /\b(?:notebooks?|laptops?|computador(?:es)?|desktops?|pc)\b/
const CONTROLLER_PART = /\b(baterias?|botoes|gatilhos?|analogicos?)\b[^,;|]*?\b(?:controle|dualsense)\b/
const CONSOLE_PREFIX = /^(?:\[[^\]]+\]\s*)*(?:(?:sony|videogame|video game)\s+)*/
const CONSOLE_MODEL = /^ps[ -]?[1-5]\b(?:\s*$|[\s,–-]+(?:slim|digital|standard|pro|edicao|com|sony|cfi[- ]?\d{4}[ab]?|\d+\s*(?:tb|gb))\b|\s+(?:branco|preto)\s*$)/

export function normalizeProductName(value: string): string {
  return norm(value).replace(/\bplay\s?station(?=[ -]*\d)/g, 'ps').replace(/[()]/g, ' ')
}

export function isConsoleOffer(value: string): boolean {
  const title = normalizeProductName(value)
    .replace(/^(?:usad[oa]|seminov[oa]|recondicionad[oa]|open box|reembalad[oa])\s*[:\-–—]?\s*/, '')
    .replace(CONSOLE_PREFIX, '')
  return /^console\b/.test(title) || CONSOLE_MODEL.test(title)
}

export function productAccessory(value: string, normalized = false): { term: string; role: 'item' | 'included' } | undefined {
  const text = normalized ? value : norm(value)
  const part = CONTROLLER_PART.exec(text)
  if (part && !/\b(?:controle|dualsense)\b/.test(text.slice(0, part.index))) return { term: part[1], role: 'item' }
  if (!ACCESSORY.test(text)) return undefined
  for (const match of text.matchAll(new RegExp(ACCESSORY, 'g'))) {
    const before = text.slice(0, match.index)
    if (/\bsem\s+$/.test(before)) continue
    const after = text.slice(match.index + match[0].length)
    const included = /(?:\b(?:com|acompanha|inclui|ganhe)\s+(?:(?:uma?|o|a)\s+)?|\+\s*)$/.test(before)
      || /^\s+(?:inclus[oa]s?|incluid[oa]s?|de brinde)\b/.test(after)
    // Depois do perfume, “frasco de 100 ml” é embalagem; “frasco vazio” é o item.
    if (!included && /^frascos?$/.test(match[0]) && /\b(?:perfumes?|colonias?|parfum|fragrancia)\b/.test(before) &&
      !/^\s+(?:vazios?|recarregavel|recarregaveis)\b/.test(after)) continue
    return { term: match[0], role: included ? 'included' : 'item' }
  }
}

function productType(value: string, modelIndex: number): string | undefined {
  const accessory = productAccessory(value)
  return accessory?.role === 'item' ? accessory.term : COMPUTER_TYPE.exec(value.slice(0, modelIndex))?.[0]
}

/** Termo curto de busca a partir de um título (para “Ver mais parecidos”). */
export function similarTerm(title: string): string {
  // `[Magalu]`, `[Físico]`, `[Reembalado]`…: etiqueta de canal/loja no começo nunca é o produto.
  const value = normalizeProductName(title).replace(/^\s*(?:\[[^\]]*\]\s*)+/, '').trim()
  // Console da Nintendo no começo do título (não “Jogo X - Nintendo Switch”): mantém a linha (OLED/Lite/2).
  const nintendo = /^(?:(?:console|videogame|video game)\s+)?nintendo\s+switch(?:\s+(oled|lite|2))?\b/.exec(value)
  if (nintendo) return ['nintendo', 'switch', nintendo[1]].filter(Boolean).join(' ')
  const match = MODEL.exec(value)
  if (match) {
    const [model, family, number] = match
    if (family === 'ps' && !isConsoleOffer(value)) {
      const subject = value.replace(/\[[^\]]*\]/g, ' ').replace(model, ' ')
      const terms = subject.split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).slice(0, 6)
      return [...terms, family + number].join(' ')
    }
    let rest = value.slice(match.index + model.length)
    const parts = [family, number]
    let variant = VARIANT_SUFFIX.exec(rest)
    while (variant) {
      parts.push(variant[1])
      rest = rest.slice(variant[0].length)
      variant = VARIANT_SUFFIX.exec(rest)
    }
    if (/^\+(?![a-z0-9])/.test(rest)) {
      parts.push('plus')
      rest = rest.slice(1)
    }
    const capacity = CAPACITY.exec(rest)
    if (capacity && /^(iphone|galaxy|ipad)$/.test(family)) parts.push(capacity[1], capacity[2])
    const type = productType(value, match.index)
    if (type) parts.unshift(type)
    return parts.join(' ')
  }
  const storage = /\bssd\b.*?\b(\d+)\s*(gb|tb)\b/.exec(value)
  if (storage) {
    const type = productType(value, storage.index)
    const interfaceName = /\b(?:nvme|sata)\b/.exec(storage[0])?.[0]
    return [type, 'ssd', interfaceName, storage[1], storage[2]].filter(Boolean).join(' ')
  }
  const words = value
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(' ')
    .filter((w) => w.length > 2 && !STOP.has(w) && !/\d/.test(w))
  return words.slice(0, 2).join(' ')
}


/** A descrição depois do sujeito pode citar acessórios, usos e notas de fragrância. */
export function productSubject(text: string): string {
  return text.split(/\b(?:com|para|acompanha|inclui|ganhe|notas? de)\b|[,;–—]|\s\+\s/, 1)[0]
}

/**
 * Texto de busca para EXIBIR: a busca usa o termo sem acento/caixa, mas a tela deve mostrar o que a pessoa digitou
 * (“foguetão”, “Barbie”). Mapeia cada palavra do termo normalizado de volta à palavra original, na mesma ordem;
 * se alguma não for encontrada (termo reescrito, “por cento” → “%”…), devolve o termo normalizado.
 */
export function displayQuery(original: string, q: string): string {
  const words = original.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, '')).filter(Boolean)
  const out: string[] = []
  let from = 0
  for (const token of q.split(/\s+/).filter(Boolean)) {
    const i = words.findIndex((w, idx) => idx >= from && norm(w) === token)
    if (i < 0) return q
    out.push(words[i])
    from = i + 1
  }
  return out.join(' ') || q
}
