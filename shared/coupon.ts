/**
 * Cupom de desconto: só código VERIFICADO entra na carta.
 * Fontes, em ordem de confiança: campo estruturado da comunidade (`couponCode` da Pelando, `code` do Gatry)
 * e, como reforço, o código escrito explicitamente no título/descrição (“cupom: BLACK15”).
 * Nunca adivinhamos: palavra comum em maiúsculas (USB, SSD, 110V, LED, PIX, PRO…) não é cupom.
 */

/** Siglas e palavras de vitrine que aparecem em maiúsculas nos títulos e NUNCA são código de cupom. */
const NOT_A_CODE = new Set([
  'PIX', 'USB', 'USBC', 'SSD', 'HDD', 'HDMI', 'LED', 'LCD', 'OLED', 'QLED', 'PRO', 'MAX', 'PLUS', 'ULTRA', 'MINI', 'LITE',
  'OFF', 'APP', 'APPS', 'SITE', 'LOJA', 'FRETE', 'GRATIS', 'GRÁTIS', 'PRIME', 'MELI', 'BRL', 'REAIS', 'DESCONTO', 'CUPOM', 'CUPONS',
  'NOVO', 'NOVA', 'AQUI', 'ABAIXO', 'NA', 'NO', 'DE', 'DO', 'DA', 'COM', 'SEM', 'PARA', 'VALIDO', 'VÁLIDO', 'ATIVO', 'ATIVE',
  'BIVOLT', 'WIFI', 'NFC', 'GPS', 'RAM', 'ROM', 'CPU', 'GPU', 'RGB', 'DDR4', 'DDR5', 'NVME', 'PCIE', 'SATA', 'IPS', 'VA',
  'SMART', 'TV', 'PS4', 'PS5', 'XBOX', 'PC', 'KIT', 'COMBO', 'PACK', 'UNID', 'UN', 'CX', 'ML', 'KG', 'LT',
])

/** Medidas e especificações (110V, 512GB, 5G, 4K, 120HZ, 10000MAH, 2X…). */
const SPEC = /^(?:\d+(?:[.,]\d+)?(?:V|W|GB|TB|MB|MAH|HZ|K|G|MM|CM|M|ML|L|KG|G|X|P|PC|PCS|UN|POL|IN)|[A-Z]?\d+[A-Z]?)$/i

const SHAPE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,23}$/

/** Normaliza um código vindo de campo estruturado; `undefined` se não parecer um cupom digitável. */
export function cleanCouponCode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const code = raw.trim().replace(/^["'“”«»`]+|["'“”«»`.,;:!]+$/g, '').replace(/\s+/g, '')
  if (!SHAPE.test(code)) return undefined
  if (!/[A-Za-z]/.test(code)) return undefined
  const upper = code.toUpperCase()
  if (NOT_A_CODE.has(upper) || SPEC.test(code)) return undefined
  return code
}

/** O desconto fixo pode vir da fonte antes de o código ser conhecido. */
export function cleanCouponFields(rawCode: unknown, rawAmount: unknown) {
  const couponCode = cleanCouponCode(rawCode)
  const couponDiscountAmount = typeof rawAmount === 'number' && Number.isFinite(rawAmount) && rawAmount > 0 && rawAmount < 1e7
    ? rawAmount : undefined
  return { ...(couponCode && { couponCode }), ...(couponDiscountAmount && { couponDiscountAmount }) }
}

/**
 * Código escrito no texto: exige a palavra “cupom”/“código” imediatamente antes e o código em MAIÚSCULAS
 * (com ao menos uma letra). “cupom de R$ 50”, “com cupom”, “Cupom Magazine Luiza” → nada.
 */
const IN_TEXT = /(?:^|[^\p{L}])(?:cupom|cupons|c[óo]digo|code)(?![\p{L}\p{N}_])(?:\s+de\s+desconto)?\s*(?::|=|-|–|—)?\s*["'“«]?([A-Z0-9][A-Z0-9_-]{3,23})(?![\p{L}\p{N}_-])/giu

export function couponFromText(text: unknown): string | undefined {
  if (typeof text !== 'string' || !text) return undefined
  for (const m of text.matchAll(IN_TEXT)) {
    const raw = m[1]
    // A flag `i` só serve para “Cupom/CUPOM”: o código em si tem de vir em maiúsculas no original.
    if (raw !== raw.toUpperCase() || !/[A-Z]/.test(raw)) continue
    const code = cleanCouponCode(raw)
    if (code && code.length >= 4) return code
  }
  return undefined
}
