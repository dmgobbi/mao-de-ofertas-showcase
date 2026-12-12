/**
 * Título para exibir: o feed traz prefixos de canal/promoção (`[Whats Magalu]`, `[Zap da Lu]`, `[Samsung Vip]`,
 * `[APP/Compra Em Grupo]`, `(Prime)`…) que não fazem parte do produto. Só a exibição muda — o título
 * original continua nos dados (busca, relevância e deduplicação seguem usando o texto cru).
 */

/**
 * Etiqueta de canal/promoção: o CONTEÚDO INTEIRO do colchete ou parêntese (sem acento, minúsculo) precisa casar
 * com uma destas formas — por isso `app` não pega `Apple`, `pix` não pega `Pixel` e `rec` não pega `Recarga`.
 * Qualquer outro colchete/parêntese inicial descreve o produto (`[Estudantes]`, `(Apple)`, `(R$3,16/un)`, `[2x 1TB]`) e fica.
 */
const CHANNEL_TAG = new RegExp(
  '^(?:' +
    [
      String.raw`whats(?:app)?(?: [\w ]+)?`, //            Whats Magalu, WhatsApp
      String.raw`zap(?: [\w ]+)?`, //                      Zap da Lu
      String.raw`app(?:[ /][\w /+-]+)?`, //                 App, APP/Compra Em Grupo — refinado em isChannelTag
      String.raw`(?:[\w]+ )*vip`, //                        Samsung Vip — mas não [212 VIP]
      String.raw`(?:amazon )?prime`, //                     Prime, Amazon Prime
      String.raw`compra em grupo`,
      'rec',
      'pix',
      'cupom',
      'oficial',
      'lojista',
      'mobile',
      'site',
    ].join('|') +
    ')$',
)

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/** APP de canal (`App`, `APP/Compra Em Grupo`, `App Exclusivo`); não `APP 2x 1TB` (especificação do produto). */
function isAppChannel(tag: string): boolean {
  if (tag !== 'app' && !tag.startsWith('app/') && !tag.startsWith('app ')) return true
  if (tag === 'app') return true
  if (/\d/.test(tag) || /\b(?:gb|tb|mb|ml|kg|cm|un|mm)\b/.test(tag)) return false
  return true
}

/** VIP de canal (`Samsung Vip`); não `[212 VIP]` (nome de produto, o token anterior é numérico). */
function isVipChannel(tag: string): boolean {
  if (!/(?:^| )vip$/.test(tag)) return true
  return tag === 'vip' || /^(?:[a-z][\w]* )+vip$/.test(tag)
}

export function isChannelTag(raw: string): boolean {
  const tag = fold(raw)
  if (!CHANNEL_TAG.test(tag)) return false
  return isAppChannel(tag) && isVipChannel(tag)
}

/** Remove prefixos de canal/promoção; devolve o original se a limpeza deixaria o título vazio ou curto demais. */
export function displayTitle(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 4; i++) {
    const m = /^(\[([^\]]{1,40})\]|\(([^)]{1,40})\))\s*[-–—:|]?\s*/.exec(t)
    if (!m) break
    if (!isChannelTag(m[2] ?? m[3] ?? '')) break
    t = t.slice(m[0].length)
  }
  t = t.replace(/^[-–—:|·\s]+/, '').trim()
  return t.length >= 3 ? t : raw.trim()
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Vitrines Shopify/VTEX costumam terminar o título com o nome da própria loja (`… - XGG Insider Store`), o que repete
 * o selo da loja logo acima. Remove SÓ o sufixo final que é o nome da loja (ou `<nome> Store/Oficial/Brasil/BR`,
 * ou o rótulo do domínio, ex.: `insiderstore`). Nunca no meio do título, e nunca se sobrar pouco texto.
 */
export function stripStoreSuffix(title: string, store: { name?: string; domain?: string }): string {
  const t = title.replace(/\s+/g, ' ').trim()
  const name = (store.name ?? '').replace(/\s+/g, ' ').trim()
  const label = (store.domain ?? '').toLowerCase().replace(/^www\./, '').split('.')[0] ?? ''
  const names = [name, label].filter((n) => n.length >= 3)
  if (!names.length) return t
  const alts = names.map((n) => `${escapeRe(n)}(?:\\s+(?:store|oficial|brasil|br))?`).join('|')
  const re = new RegExp(`(?:\\s*[-–—|·:]\\s*|\\s+)(?:loja\\s+)?(?:${alts})[\\s™®.]*$`, 'iu')
  const m = re.exec(t)
  if (!m) return t
  const rest = t.slice(0, m.index).replace(/[\s\-–—|·:,]+$/, '').trim()
  return rest.length >= 8 && rest.split(' ').length >= 2 ? rest : t
}

/** Especificação do produto dentro do colchete (`[2x 1TB]`, `[500ml]`): isto descreve o produto e fica. */
const SPEC_TAG = /\d\s?(?:gb|tb|mb|ml|l|kg|g|cm|mm|w|v|un|pcs?|pecas?)\b/i
/** Parênteses no começo só saem quando são etiqueta de canal/promoção (`(Grupo de 3)`, `(Prime)`, `(Cupom)`). */
const PAREN_PROMO = /^(?:grupo de \d+|cupom(?:\s*:?\s*[\w-]+)?|\d+\s*(?:un|itens?|unidades?)[\w\s$.,/]*)$/

/**
 * Título para o CARTÃO: tira os prefixos `[Loja]`, `[Cupom]`, `[Grupo de 3]`, `[Whats Magalu]`… que sobram do feed da Pelando.
 * Mais agressivo que {@link displayTitle}: qualquer colchete inicial vai embora, exceto os que trazem especificação do produto.
 * Aplicado só na saída da API: o título cru continua alimentando busca, relevância, cupom e condição de preço.
 */
export function stripLeadingTags(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim()
  const kept: string[] = []
  for (let i = 0; i < 6; i++) {
    const m = /^(?:\[([^\]]{0,60})\]|\(([^)]{1,40})\))\s*[-–—:|]?\s*/.exec(t)
    if (!m) break
    const bracket = m[1]
    const paren = m[2]
    if (bracket !== undefined) {
      if (SPEC_TAG.test(bracket)) {
        // Especificação do produto: não é prefixo de loja, mas também não abre o título — vai para o fim.
        kept.push(`[${bracket.trim()}]`)
        t = t.slice(m[0].length)
        continue
      }
    } else if (!(isChannelTag(paren) || PAREN_PROMO.test(fold(paren)))) break
    t = t.slice(m[0].length)
  }
  t = t.replace(/^[-–—:|·\s]+/, '').trim()
  if (t.length < 3) return raw.trim()
  return kept.length ? `${t} ${kept.join(' ')}` : t
}
