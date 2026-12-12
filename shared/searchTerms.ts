import { norm } from './text'

const SPECIFICATIONS = new Set(
  ('pro max mini plus ultra lite slim super ti se fe xt xtx oc neo air edge standard premium classic original ' +
    'p pp m g gg xg xgg xxg eg xxs xs s l xl xxl xxxl unico unica pequeno pequena medio media grande ' +
    'b kb mb gb tb pb gib tib mm cm km pol ml mg kg hz khz mhz ghz w kw v mv ah mah wh mph ' +
    'ddr ram rom ssd hdd usb hdmi oled amoled qled led ips nfc wifi rgb rtx gtx rx atx ps ' +
    'com sem nao').split(/\s+/),
)
const MEASURE_WORD = /^(?:(?:mili|centi|quilo)?metro|polegada|mililitro|litro|(?:mili|quilo)?grama|libra)s?$/

export function searchWords(text: string): string[] {
  return text.normalize('NFC').match(/\d+(?:[.,]\d+)+\p{L}*|[\p{L}0-9]+/gu) ?? []
}

export function isProtectedSearchWord(word: string): boolean {
  const token = norm(word)
  return !/^[a-z]{3,}$/.test(token) || SPECIFICATIONS.has(token) || MEASURE_WORD.test(token)
    || /^\p{Lu}{2,5}$/u.test(word.normalize('NFC')) || !/[aeiou]/.test(token)
}

const STRESSED_VOWEL = /[áéíóúâêô]/i

export function stressedIlSpellings(text: string): ReadonlyMap<string, string> {
  const spellings = new Map<string, string>()
  for (const word of searchWords(text)) {
    if (/il$/i.test(word) && STRESSED_VOWEL.test(word.slice(0, -2))) {
      spellings.set(norm(word), word.toLowerCase())
    }
  }
  return spellings
}

// Formas frequentes para consultas e títulos que já chegam sem acento.
const IL_WITH_EIS_PLURAL = new Set(
  'agil contratil docil ductil eretil esteril facil fertil fossil fragil futil habil inutil missil portatil projetil reptil retratil tatil textil util versatil volatil'.split(' '),
)

function isPluralOf(plural: string, singular: string, spelling: string): boolean {
  if (singular.length < 4) return (singular === 'pao' && plural === 'paes') || (singular === 'cao' && plural === 'caes')
  if (singular.endsWith('ao')) return plural === singular.slice(0, -2) + 'oes' || plural === singular + 's'
  if (/[aeou]l$/.test(singular)) return plural === singular.slice(0, -1) + 'is'
  if (singular.endsWith('il')) {
    const stressedBeforeEnding = STRESSED_VOWEL.test(spelling.normalize('NFC').slice(0, -2))
    const ending = stressedBeforeEnding || IL_WITH_EIS_PLURAL.has(singular) ? 'eis' : 'is'
    return plural === singular.slice(0, -2) + ending
  }
  if (singular.endsWith('m')) return plural === singular.slice(0, -1) + 'ns'
  if (/[rz]$/.test(singular)) return plural === singular + 'es'
  return /[aeiou]$/.test(singular) && plural === singular + 's'
}

export function wordEquivalence(left: string, right: string): 'literal' | 'morphological' | undefined {
  const a = norm(left)
  const b = norm(right)
  if (a === b) return a ? 'literal' : undefined
  if (isProtectedSearchWord(left) || isProtectedSearchWord(right)) return undefined
  if (isPluralOf(a, b, right) || isPluralOf(b, a, left)) return 'morphological'
}

export function isSingleTypo(left: string, right: string): boolean {
  if (isProtectedSearchWord(left) || isProtectedSearchWord(right)) return false
  const a = norm(left)
  const b = norm(right)
  if (a.endsWith('il') && (b === a.slice(0, -2) + 'is' || b === a.slice(0, -2) + 'eis')) return false
  if (b.endsWith('il') && (a === b.slice(0, -2) + 'is' || a === b.slice(0, -2) + 'eis')) return false
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 || wordEquivalence(left, right)) return false

  let firstDifference = 0
  while (firstDifference < a.length && a[firstDifference] === b[firstDifference]) firstDifference++
  if (a.length < b.length) return a.slice(firstDifference) === b.slice(firstDifference + 1)
  if (b.length < a.length) return b.slice(firstDifference) === a.slice(firstDifference + 1)
  if (a.slice(firstDifference + 1) === b.slice(firstDifference + 1)) return true
  return a[firstDifference] === b[firstDifference + 1]
    && a[firstDifference + 1] === b[firstDifference]
    && a.slice(firstDifference + 2) === b.slice(firstDifference + 2)
}

export function suggestSearchWord(word: string, vocabulary: Iterable<string>): string | undefined {
  if (isProtectedSearchWord(word) || norm(word).length < 5) return undefined
  let suggestion: string | undefined
  const length = norm(word).length
  for (const candidate of vocabulary) {
    if (Math.abs(norm(candidate).length - length) > 2) continue
    if (wordEquivalence(word, candidate)) return undefined
    if (!isSingleTypo(word, candidate)) continue
    const normalized = norm(candidate)
    if (suggestion && suggestion !== normalized) return undefined
    suggestion = normalized
  }
  return suggestion
}
