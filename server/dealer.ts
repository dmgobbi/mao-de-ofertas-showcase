import { BRANDS, brandByKey, resolveBrand } from '../shared/brands'
import { CHIPS, chipById } from '../shared/chips'
import { stressedIlSpellings } from '../shared/searchTerms'
import { norm, productAccessory } from '../shared/text'
import type { DealFilter, DealerResponse } from '../shared/types'
import { listDeals } from './search'
import type { Ctx, Env } from './env'

/* ----------------------------------------------------------------------------
 * Camada 1 — parser determinístico PT-BR (sempre ligado, zero nuvem)
 * -------------------------------------------------------------------------- */

const FILLER = new Set(
  `quero queria preciso procuro procurando buscando cacando caco me mostra mostre mostrar dar da dame ver uma um uns umas de do dos das pra para por com em no na nos nas
   presente presentes oferta ofertas promocao promocoes barato barata baratos baratas algo coisa coisas tudo hoje agora melhor melhores bom boa ate r$ rs reais real mais loja lojas e ou o a os as so apenas somente`.split(/\s+/),
)
const STORE_BLACKLIST = new Set(['max', 'nu', 'ali', 'extra', 'a', 'ponto'])
const PRODUCT_BRANDS = new Set(['samsung', 'apple', 'dell', 'lenovo', 'google', 'nike', 'natura', 'oboticario', 'pichau', 'electrolux', 'philco', 'arno', 'oster', 'multilaser', 'mondial', 'britania', 'brastemp', 'consul', 'mizuno', 'asics', 'hering', 'reserva', 'farm', 'sallve', 'simpleorganic', 'insider', 'minimalclub', 'pantys', 'cariuma', 'zerezes', 'stanley', 'boldsnacks'])
const SPECIFIC_PRODUCT = /\d|\b(?:playstation|xbox|nintendo|switch|macbook|notebooks?|laptops?|airpods|fones?|headsets?|headphones?|earbuds|caixa (?:de )?som|cafeteiras?|capsulas?|nespresso|dolce gusto|air ?fryers?|panelas?|liquidificador(?:es)?)\b/
/** Pedido de recomendação genuinamente vago (“não sei o que comprar”, “me surpreenda”): não há produto para buscar. */
const RECOMMENDATION_REQUEST = /^(?:(?:eu )?nao sei (?:o que|qual|quais)|(?:o )?que (?:eu )?(?:(?:devo|posso|deveria) )?comprar|me surpreenda|(?:me recomende|me sugira|sugira) (?:algo|alguma coisa))\b/
/** Palavras de um pedido de recomendação que não descrevem produto algum: saem da busca. */
const RECOMMENDATION_NOISE = new Set(
  'comprar presentear presente minha meu mae pai esposa marido namorada namorado filha filho irma irmao amiga amigo avo surpreenda recomende sugira'.split(' '),
)
const CAPACITY = String.raw`(?:gb|tb|mb)\b`
const MEASURE = String.raw`(?:gb|tb|mb|ml|l|litros?|hz|khz|mhz|ghz|w|kw|v|mm|cm|kg|g|polegadas?)\b`

const NUM = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)`
const CAP_RE = new RegExp(
  String.raw`\b(?:ate no maximo|ate|menos de|abaixo de|maximo|(?<!\b(?:airpods|pro) )max|no maximo|por menos de|por ate|nao passe de|teto de)\s*(?:de\s+)?(?:r\$?\s*)?${NUM}(\s*(?:mil|k)\b)?(?![a-z0-9]|[.,]\d|-[a-z0-9]|\s*${MEASURE})`,
)

export function parseMoney(raw: string, suffix?: string): number | null {
  let s = raw
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  else s = s.replace(',', '.')
  let n = parseFloat(s)
  if (!Number.isFinite(n)) return null
  if (suffix && /mil|k/.test(suffix)) n *= 1000
  return n > 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : null
}

export type Parsed = { filter: DealFilter; confidence: 'high' | 'low'; residue: string }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const phrasePattern = (p: string) => `${escapeRe(p).replace(/\s+/g, '\\s+')}(?=$|[^a-z0-9])`
const phraseRe = (p: string) => new RegExp(`(?:^|[^a-z0-9])${phrasePattern(p)}`)
const storePhraseRe = (p: string) => new RegExp(String.raw`\b(?:(?:na|no|em)\s+(?:loja\s+(?:(?:da|do|de)\s+)?)?|(?:pela|pelo)\s+|loja\s+(?:(?:da|do|de)\s+)?)${phrasePattern(p)}`)
const queryWords = (s: string) => {
  const bundle = productAccessory(s)?.role === 'included'
  return s.split(/\s+/).filter((w) => w && (!FILLER.has(w) || (w === 'com' && bundle)))
}

export function parsePrompt(input: string): Parsed {
  const normalized = norm(input)
  // “não sei qual X comprar” é uma busca por X, não um pedido vago de recomendação.
  const namesProduct = /^nao sei (?:qual|quais) .+? comprar\b/.test(normalized)
  const recommendation = namesProduct ? null : RECOMMENDATION_REQUEST.exec(normalized)
  let t = ' ' + normalized
    .replace(/^(?:onde (?:eu )?(?:posso |consigo )?comprar|(?:eu )?(?:quero|queria|preciso) (?:de )?(?:comprar|encontrar)|(?:encontre|procure|pesquise)(?: por)?)\s+/, '')
    .replace(/^nao sei (?:qual|quais) (.+?) comprar\b/, '$1')
    .replace(/(\d)\s+por cento\b/g, '$1%')
    .replace(/[?!;:()"]/g, ' ').replace(/,(?!\d)|(?<!\d),|\.(?!\d)/g, ' ').replace(/r\$\s*/g, 'r$ ')
    .replace(/\b(?:de preferencia|preferencialmente|(?:pelo |com o )?menor preco(?: possivel)?|mais barat[oa]s?(?: possive(?:l|is))?|(?:lojas?|sites?) (?:confiave(?:l|is)|segur[oa]s?))\b/g, ' ') + ' '
  const filter: DealFilter = {}

  const cap = CAP_RE.exec(t)
  if (cap) {
    const v = parseMoney(cap[1], cap[2])
    if (v) {
      filter.max = v
      t = t.replace(cap[0], ' ')
    }
  }
  if (/\bfrete\s*(gratis|gratuito|free)\b/.test(t)) {
    filter.free = true
    t = t.replace(/\bfrete\s*(gratis|gratuito|free)\b/g, ' ')
  }
  if (/\b(?:so |apenas |somente |mais |maior |com |maiores )?descontos?\b|\bem promocao\b/.test(t) && /desconto/.test(t)) {
    filter.disc = true
    t = t.replace(/\b(?:so |apenas |somente |mais |maior |com |maiores )?descontos?\b/g, ' ')
  }

  const syns = BRANDS.flatMap((b) => b.synonyms.filter((s) => !STORE_BLACKLIST.has(s)).map((s) => ({ s, b })))
    .filter(({ s }) => s.length > 2 || s === 'ml')
    .sort((x, y) => y.s.length - x.s.length)
  const explicitStore = syns
    .map(({ s, b }) => ({ b, match: storePhraseRe(s) }))
    .find(({ match }) => match.test(t))
  const implicitStore = explicitStore ? undefined : syns.find(({ s, b }) => {
    const match = phraseRe(s)
    return match.test(t) && (!PRODUCT_BRANDS.has(b.key) || queryWords(t.replace(match, ' ')).length === 0)
  })
  if (explicitStore) {
    filter.store = explicitStore.b.key
    t = t.replace(explicitStore.match, ' ')
  } else if (implicitStore) {
    filter.store = implicitStore.b.key
    t = t.replace(phraseRe(implicitStore.s), ' ')
  }

  // Categoria → chip
  let chipId: string | undefined
  let chipHit = ''
  for (const c of CHIPS) {
    for (const k of [...c.keywords].sort((a, b) => b.length - a.length)) {
      if (phraseRe(k).test(t) && k.length > chipHit.length) {
        chipId = c.id
        chipHit = k
      }
    }
  }

  const leadWords = new Set(recommendation ? recommendation[0].split(' ') : [])
  const words = queryWords(t
    .replace(/\b(rtx|gtx|rx|iphone)(?=\d)/g, '$1 ')
    .replace(new RegExp(String.raw`(\d)(${CAPACITY})`, 'g'), '$1 $2'))
    .filter((w) => !recommendation || (!leadWords.has(w) && !RECOMMENDATION_NOISE.has(w)))
  const chip = chipById(chipId)
  const chipWords = new Set((chip?.keywords ?? []).flatMap((k) => k.split(' ')))
  const extra = words.filter((w) => !chipWords.has(w))
  const residue = words.join(' ')
  const spellings = words.some((word) => word.endsWith('il')) ? stressedIlSpellings(input) : undefined
  const searchWords = spellings?.size ? words.map((word) => spellings.get(word) ?? word) : words

  const specificProduct = SPECIFIC_PRODUCT.test(residue) || words.some((word) => PRODUCT_BRANDS.has(word))
  if (chip && extra.length === 0 && !specificProduct) filter.chip = chip.id
  else if (residue) filter.q = searchWords.join(' ')
  else if (chip) filter.chip = chip.id

  // Pedido vago de recomendação fica em confiança baixa mesmo com loja/teto (a IA pode sugerir o produto);
  // “não sei qual X comprar” e buscas exatas seguem sendo busca de produto.
  const vague = !!recommendation && !specificProduct && !filter.chip
  const confidence = vague ? 'low' : specificProduct || namesProduct || filter.chip || filter.store || words.length <= 2 ? 'high' : 'low'
  return { filter, confidence, residue }
}

/**
 * IA só entra em pedidos conversacionais / com várias cláusulas.
 * Buscas exatas ("perfume malbec", "iphone 15") ficam no parser — mesmo se o modelo estiver ligado.
 */
export function isConversationalPrompt(input: string, parsed: Parsed): boolean {
  if (parsed.confidence !== 'low') return false
  const raw = input.trim()
  if (raw.length < 28) return false
  const n = norm(input)
  const words = raw.split(/\s+/).filter(Boolean)
  return words.length >= 8
    || /[,;]/.test(raw)
    || /\b(presente|pro meu|pra minha|para o meu|para a minha|que gosta|algo legal|me indica|sugestao|me sugere|meu pai|minha mae|minha esposa|meu filho)\b/.test(n)
    || RECOMMENDATION_REQUEST.test(n)
}

/* ----------------------------------------------------------------------------
 * Fala do Dealer
 * -------------------------------------------------------------------------- */

const brl = (n: number) => 'R$ ' + n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })

export function pitchFor(f: DealFilter): string {
  const chip = chipById(f.chip)
  const what = chip && chip.id !== 'hot' ? chip.noun : f.q ? `“${f.q}”` : f.store ? `ofertas ${brandByKey(f.store)?.name ?? ''}`.trim() : 'ofertas em alta'
  const bits: string[] = []
  if (f.disc) bits.push('com desconto')
  if (f.max) bits.push(`até ${brl(f.max)}`)
  if (f.free) bits.push('com frete grátis')
  const where = f.store && (chip || f.q) ? ` na ${brandByKey(f.store)?.name}` : ''
  return `Fechei uma mão de ${what}${bits.length ? ' ' + bits.join(' ') : ''}${where}.`
}

/* ----------------------------------------------------------------------------
 * Camada 2 — Workers AI (opcional). Qualquer falha = cai no parser, em silêncio.
 * -------------------------------------------------------------------------- */

/** Primário: 8B fast. Se o id não existir no account, o timeout/erro cai no parser. */
export const AI_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast'
export const AI_TIMEOUT_MS = 2500
type AiOut = { query?: string; maxPrice?: number | null; store?: string | null; category?: string | null; pitch?: string }

function parseAiJson(raw: string): AiOut | null {
  const m = /\{[\s\S]*\}/.exec(raw)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as AiOut
    const query = typeof j.query === 'string' ? norm(j.query).replace(/[^a-z0-9 ]/g, '').trim().slice(0, 50) : undefined
    const categoryRaw = typeof j.category === 'string' ? norm(j.category) : ''
    const chip = categoryRaw ? chipById(categoryRaw) ?? CHIPS.find((c) => c.id === categoryRaw || c.keywords.some((k) => k === categoryRaw)) : undefined
    return {
      query: query || undefined,
      maxPrice: typeof j.maxPrice === 'number' && j.maxPrice > 0 && j.maxPrice < 1_000_000 ? j.maxPrice : null,
      store: typeof j.store === 'string' ? (resolveBrand({ name: j.store })?.key ?? null) : null,
      category: chip?.id ?? null,
      pitch: typeof j.pitch === 'string' && /^Fechei/.test(j.pitch) && j.pitch.length <= 140 ? j.pitch : undefined,
    }
  } catch {
    return null
  }
}

async function askAi(env: Env, prompt: string): Promise<AiOut | null> {
  if (!env.AI) return null
  const key = 'ai:' + norm(prompt).slice(0, 120)
  try {
    const cached = await env.KV?.get(key)
    if (cached) return JSON.parse(cached) as AiOut
  } catch {
    /* ignora */
  }
  try {
    const stores = BRANDS.slice(0, 10).map((b) => b.name).join(', ')
    const chips = CHIPS.map((c) => c.id).slice(0, 16).join(', ')
    const out = (await Promise.race([
      env.AI.run(AI_MODEL, {
        max_tokens: 160,
        messages: [
          {
            role: 'system',
            content: `Você é o Dealer de um app brasileiro de ofertas de Black Friday. Converta o pedido do usuário em JSON puro, sem texto extra: {"query": termo curto de busca em português (1 a 4 palavras), "maxPrice": número em reais ou null, "store": uma de [${stores}] ou null, "category": uma de [${chips}] ou null, "pitch": frase curta em português do Brasil começando com "Fechei uma mão de"}.`,
          },
          { role: 'user', content: prompt.slice(0, 200) },
        ],
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('ai timeout')), AI_TIMEOUT_MS)),
    ])) as { response?: string }
    const clean = parseAiJson(typeof out === 'string' ? out : (out?.response ?? ''))
    if (!clean) return null
    ctxPut(env, key, clean)
    return clean
  } catch {
    return null
  }
}

function ctxPut(env: Env, key: string, v: AiOut) {
  void env.KV?.put(key, JSON.stringify(v), { expirationTtl: 24 * 3600 }).catch(() => undefined)
}

/* ----------------------------------------------------------------------------
 * Orquestração
 * -------------------------------------------------------------------------- */

export type DealerInput = { q: string; base?: DealFilter; withDeals?: boolean }

export async function runDealer(env: Env, ctx: Ctx, input: DealerInput): Promise<DealerResponse> {
  const parsed = parsePrompt(input.q)
  let filter: DealFilter = { ...parsed.filter }
  let via: 'rules' | 'ai' = 'rules'
  let aiPitch: string | undefined

  if (isConversationalPrompt(input.q, parsed)) {
    const ai = await askAi(env, input.q)
    if (ai && (ai.query || ai.maxPrice || ai.store || ai.category)) {
      // Parser vence no termo de busca já extraído (não troca um produto por um termo vago).
      if (ai.query && !filter.q) filter.q = ai.query
      if (ai.maxPrice && !filter.max) filter.max = ai.maxPrice
      if (ai.store && !filter.store) filter.store = ai.store
      if (ai.category && !filter.chip && !filter.q) filter.chip = ai.category
      if (ai.pitch) aiPitch = ai.pitch
      via = 'ai'
    }
  }

  // Parâmetros explícitos da UI (menu de preço, switches) só preenchem o que o texto não definiu.
  const b = input.base ?? {}
  filter = {
    ...filter,
    max: filter.max ?? b.max,
    store: filter.store ?? b.store,
    free: filter.free ?? b.free,
    disc: filter.disc ?? b.disc,
  }
  for (const k of Object.keys(filter) as (keyof DealFilter)[]) if (filter[k] === undefined || filter[k] === false || filter[k] === '') delete filter[k]

  const res: DealerResponse = { filter, pitch: aiPitch ?? pitchFor(filter), via }
  if (input.withDeals) res.result = await listDeals(env, ctx, filter)
  return res
}

/** Só para testes: expõe o parser do JSON da IA. */
export const _parseAiJson = parseAiJson
