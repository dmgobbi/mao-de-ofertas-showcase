import { MAGALU_HOSTS } from './magalu'

/**
 * Mapa local de marcas/lojas: usado para (1) selos SVG locais — nunca
 * hotlinkamos logos da API, os paths assinados dão 400 — e (2) sinônimos do Dealer.
 */
export type Brand = {
  key: string
  name: string
  /** Sufixos de hostname que identificam a loja. */
  hosts: string[]
  /** Sinônimos (sem acento, minúsculas) para o parser do Dealer. */
  synonyms: string[]
  bg: string
  fg: string
  /** Monograma exibido no selo. */
  mark: string
}

export const BRANDS: Brand[] = [
  { key: 'amazon', name: 'Amazon', hosts: ['amazon.com.br', 'amazon.com', 'a.co', 'link.amazon'], synonyms: ['amazon', 'amazom'], bg: '#232f3e', fg: '#ff9900', mark: 'a' },
  { key: 'mercadolivre', name: 'Mercado Livre', hosts: ['mercadolivre.com.br', 'mercadolivre.com', 'mercadolibre.com', 'meli.la'], synonyms: ['mercado livre', 'mercadolivre', 'mercado libre', 'ml'], bg: '#ffe600', fg: '#2d3277', mark: 'ML' },
  { key: 'magalu', name: 'Magalu', hosts: [...MAGALU_HOSTS, 'divulgador.magalu.com'], synonyms: ['magalu', 'magazine luiza', 'magazineluiza', 'magazine'], bg: '#0086ff', fg: '#ffffff', mark: 'M' },
  { key: 'shopee', name: 'Shopee', hosts: ['shopee.com.br', 's.shopee.com.br', 'shope.ee'], synonyms: ['shopee'], bg: '#ee4d2d', fg: '#ffffff', mark: 'S' },
  { key: 'lolacosmetics', name: 'Lola Cosmetics', hosts: ['lolacosmetics.com.br'], synonyms: ['lola cosmetics'], bg: '#ff4d8d', fg: '#ffffff', mark: 'Lo' },
  { key: 'desincha', name: 'Desinchá', hosts: ['desincha.com.br'], synonyms: ['desincha'], bg: '#2e7d32', fg: '#ffffff', mark: 'D' },
  { key: 'dailus', name: 'Dailus', hosts: ['dailus.com.br'], synonyms: ['dailus'], bg: '#8e24aa', fg: '#ffffff', mark: 'Da' },
  { key: 'yuool', name: 'Yuool', hosts: ['yuool.com.br'], synonyms: ['yuool'], bg: '#111111', fg: '#ffffff', mark: 'Y' },
  { key: 'zissou', name: 'Zissou', hosts: ['zissou.com.br'], synonyms: ['zissou'], bg: '#3e2723', fg: '#ffffff', mark: 'Zi' },
  { key: 'linus', name: 'Linus', hosts: ['uselinus.com.br'], synonyms: ['linus'], bg: '#c62828', fg: '#ffffff', mark: 'Li' },
  { key: 'cadernointeligente', name: 'Caderno Inteligente', hosts: ['cadernointeligente.com.br'], synonyms: ['caderno inteligente'], bg: '#1565c0', fg: '#ffffff', mark: 'CI' },
  { key: 'coffeemais', name: 'Coffee++', hosts: ['coffeemais.com'], synonyms: ['coffee++', 'coffee mais', 'coffeemais'], bg: '#5d4037', fg: '#ffffff', mark: 'C+' },
  { key: 'carenaturalbeauty', name: 'Care Natural Beauty', hosts: ['carenaturalbeauty.com.br'], synonyms: ['care natural beauty', 'care natural'], bg: '#00695c', fg: '#ffffff', mark: 'Ca' },

  { key: 'kabum', name: 'KaBuM!', hosts: ['kabum.com.br'], synonyms: ['kabum', 'ka bu m', 'kabuum', 'ka bum'], bg: '#ff6500', fg: '#ffffff', mark: 'K' },
  { key: 'pichau', name: 'Pichau', hosts: ['pichau.com.br'], synonyms: ['pichau'], bg: '#b51f24', fg: '#ffffff', mark: 'P' },
  { key: 'terabyteshop', name: 'TerabyteShop', hosts: ['terabyteshop.com.br'], synonyms: ['terabyteshop', 'terabyte shop'], bg: '#292929', fg: '#ffffff', mark: 'T' },
  { key: 'netshoes', name: 'Netshoes', hosts: ['netshoes.com.br'], synonyms: ['netshoes', 'net shoes'], bg: '#5a1bb5', fg: '#ffffff', mark: 'N' },
  { key: 'aliexpress', name: 'AliExpress', hosts: ['aliexpress.com', 's.click.aliexpress.com', 'a.aliexpress.com'], synonyms: ['aliexpress', 'ali express', 'ali'], bg: '#e62e04', fg: '#ffffff', mark: 'Ali' },
  { key: 'casasbahia', name: 'Casas Bahia', hosts: ['casasbahia.com.br'], synonyms: ['casas bahia', 'casasbahia'], bg: '#0a3d91', fg: '#ffffff', mark: 'CB' },
  { key: 'americanas', name: 'Americanas', hosts: ['americanas.com.br', 'americanas.com'], synonyms: ['americanas', 'lojas americanas'], bg: '#e60014', fg: '#ffffff', mark: 'a' },
  { key: 'submarino', name: 'Submarino', hosts: ['submarino.com.br'], synonyms: ['submarino'], bg: '#0a63d6', fg: '#ffffff', mark: 'Sub' },
  { key: 'pontofrio', name: 'Ponto', hosts: ['pontofrio.com.br', 'ponto.com.br', 'extra.com.br'], synonyms: ['ponto frio', 'pontofrio', 'extra'], bg: '#e30613', fg: '#ffffff', mark: 'P' },
  { key: 'fastshop', name: 'Fast Shop', hosts: ['fastshop.com.br'], synonyms: ['fast shop', 'fastshop'], bg: '#e4002b', fg: '#ffffff', mark: 'F' },
  { key: 'carrefour', name: 'Carrefour', hosts: ['carrefour.com.br'], synonyms: ['carrefour'], bg: '#004e9f', fg: '#ffffff', mark: 'C' },
  { key: 'nuuvem', name: 'Nuuvem', hosts: ['nuuvem.com'], synonyms: ['nuuvem'], bg: '#1ba3ff', fg: '#ffffff', mark: 'N' },
  { key: 'steam', name: 'Steam', hosts: ['store.steampowered.com', 'steampowered.com'], synonyms: ['steam'], bg: '#171a21', fg: '#c7d5e0', mark: 'St' },
  { key: 'google', name: 'Google', hosts: ['google.com', 'one.google.com', 'gemini.google', 'store.google.com'], synonyms: ['google'], bg: '#ffffff', fg: '#4285f4', mark: 'G' },
  { key: 'hbomax', name: 'HBO Max', hosts: ['hbomax.com', 'max.com'], synonyms: ['hbo', 'hbo max', 'max'], bg: '#5822b4', fg: '#ffffff', mark: 'HBO' },
  { key: 'netflix', name: 'Netflix', hosts: ['netflix.com'], synonyms: ['netflix'], bg: '#141414', fg: '#e50914', mark: 'N' },
  { key: 'mercadopago', name: 'Mercado Pago', hosts: ['mercadopago.com.br'], synonyms: ['mercado pago', 'mercadopago'], bg: '#009ee3', fg: '#ffffff', mark: 'MP' },
  { key: 'nubank', name: 'Nubank', hosts: ['nubank.com.br'], synonyms: ['nubank', 'nu'], bg: '#820ad1', fg: '#ffffff', mark: 'Nu' },
  { key: 'samsung', name: 'Samsung', hosts: ['samsung.com', 'samsung.com.br', 'shop.samsung.com.br'], synonyms: ['samsung'], bg: '#1428a0', fg: '#ffffff', mark: 'S' },
  { key: 'apple', name: 'Apple', hosts: ['apple.com'], synonyms: ['apple'], bg: '#000000', fg: '#ffffff', mark: 'A' },
  { key: 'dell', name: 'Dell', hosts: ['dell.com'], synonyms: ['dell'], bg: '#007db8', fg: '#ffffff', mark: 'D' },
  { key: 'lenovo', name: 'Lenovo', hosts: ['lenovo.com'], synonyms: ['lenovo'], bg: '#e2231a', fg: '#ffffff', mark: 'L' },
  { key: 'oboticario', name: 'O Boticário', hosts: ['boticario.com.br', 'oboticario.com.br'], synonyms: ['boticario', 'o boticario'], bg: '#0a6a3a', fg: '#ffffff', mark: 'B' },
  { key: 'natura', name: 'Natura', hosts: ['natura.com.br'], synonyms: ['natura'], bg: '#f26b21', fg: '#ffffff', mark: 'N' },
  { key: 'amobeleza', name: 'Amobeleza', hosts: ['amobeleza.com.br'], synonyms: ['amobeleza'], bg: '#c2185b', fg: '#ffffff', mark: 'Am' },
  { key: 'epocacosmeticos', name: 'Época Cosméticos', hosts: ['epocacosmeticos.com.br'], synonyms: ['epoca cosmeticos', 'epoca'], bg: '#1d1d1b', fg: '#ffffff', mark: 'É' },
  { key: 'drogariasaopaulo', name: 'Drogaria São Paulo', hosts: ['drogariasaopaulo.com.br'], synonyms: ['drogaria sao paulo', 'drogaria são paulo', 'dsp'], bg: '#c8102e', fg: '#ffffff', mark: 'DSP' },
  { key: 'cobasi', name: 'Cobasi', hosts: ['cobasi.com.br'], synonyms: ['cobasi'], bg: '#0b4ea2', fg: '#ffffff', mark: 'Co' },
  { key: 'telhanorte', name: 'Telhanorte', hosts: ['telhanorte.com.br'], synonyms: ['telhanorte', 'telha norte'], bg: '#e4002b', fg: '#ffffff', mark: 'T' },
  { key: 'oticasdiniz', name: 'Óticas Diniz', hosts: ['oticasdiniz.com.br'], synonyms: ['oticas diniz', 'diniz'], bg: '#1d1d1b', fg: '#ffffff', mark: 'D' },
  { key: 'cea', name: 'C&A', hosts: ['cea.com.br'], synonyms: ['cea', 'c&a', 'ce a'], bg: '#0033a0', fg: '#ffffff', mark: 'C&A' },
  { key: 'nike', name: 'Nike', hosts: ['nike.com.br', 'nike.com'], synonyms: ['nike'], bg: '#111111', fg: '#ffffff', mark: 'N' },
  { key: 'centauro', name: 'Centauro', hosts: ['centauro.com.br'], synonyms: ['centauro'], bg: '#e30613', fg: '#ffffff', mark: 'C' },
  { key: 'havan', name: 'Havan', hosts: ['havan.com.br'], synonyms: ['havan'], bg: '#00539f', fg: '#ffffff', mark: 'H' },
  { key: 'paguemenos', name: 'Pague Menos', hosts: ['paguemenos.com.br'], synonyms: ['pague menos', 'paguemenos'], bg: '#003b8e', fg: '#ffffff', mark: 'PM' },
  { key: 'polishop', name: 'Polishop', hosts: ['polishop.com.br'], synonyms: ['polishop'], bg: '#111111', fg: '#ffffff', mark: 'P' },
  { key: 'electrolux', name: 'Electrolux', hosts: ['electrolux.com.br'], synonyms: ['electrolux'], bg: '#041e50', fg: '#ffffff', mark: 'E' },
  { key: 'philco', name: 'Philco', hosts: ['philco.com.br'], synonyms: ['philco'], bg: '#00539b', fg: '#ffffff', mark: 'Ph' },
  { key: 'arno', name: 'Arno', hosts: ['arno.com.br'], synonyms: ['arno'], bg: '#d7001d', fg: '#ffffff', mark: 'A' },
  { key: 'oster', name: 'Oster', hosts: ['oster.com.br'], synonyms: ['oster'], bg: '#1a1a1a', fg: '#ffffff', mark: 'O' },
  { key: 'multilaser', name: 'Multilaser', hosts: ['multilaser.com.br'], synonyms: ['multilaser'], bg: '#e30613', fg: '#ffffff', mark: 'M' },
  { key: 'mondial', name: 'Mondial', hosts: ['mondial.com.br'], synonyms: ['mondial'], bg: '#e30613', fg: '#ffffff', mark: 'Mo' },
  { key: 'britania', name: 'Britânia', hosts: ['britania.com.br'], synonyms: ['britania'], bg: '#0033a0', fg: '#ffffff', mark: 'B' },
  { key: 'brastemp', name: 'Brastemp', hosts: ['brastemp.com.br'], synonyms: ['brastemp'], bg: '#ed1c24', fg: '#ffffff', mark: 'Br' },
  { key: 'consul', name: 'Consul', hosts: ['consul.com.br'], synonyms: ['consul'], bg: '#0090d0', fg: '#ffffff', mark: 'C' },
  { key: 'casaevideo', name: 'Casa e Vídeo', hosts: ['casaevideo.com.br'], synonyms: ['casa e video', 'casaevideo'], bg: '#e30613', fg: '#ffffff', mark: 'CV' },
  { key: 'lebiscuit', name: 'Le Biscuit', hosts: ['lebiscuit.com.br'], synonyms: ['le biscuit', 'lebiscuit'], bg: '#f4ede4', fg: '#3b2a20', mark: 'LB' },
  { key: 'trackfield', name: 'Track&Field', hosts: ['tf.com.br'], synonyms: ['track field', 'track&field', 'trackfield'], bg: '#000000', fg: '#ffffff', mark: 'TF' },
  { key: 'mizuno', name: 'Mizuno', hosts: ['mizuno.com.br'], synonyms: ['mizuno'], bg: '#001489', fg: '#ffffff', mark: 'Mz' },
  { key: 'asics', name: 'ASICS', hosts: ['asics.com.br'], synonyms: ['asics'], bg: '#001e62', fg: '#ffffff', mark: 'As' },
  { key: 'hering', name: 'Hering', hosts: ['hering.com.br'], synonyms: ['hering'], bg: '#0033a1', fg: '#ffffff', mark: 'H' },
  { key: 'reserva', name: 'Reserva', hosts: ['usereserva.com'], synonyms: ['reserva', 'usereserva'], bg: '#111111', fg: '#ffffff', mark: 'R' },
  { key: 'farm', name: 'FARM Rio', hosts: ['farmrio.com.br'], synonyms: ['farm', 'farm rio'], bg: '#f05a28', fg: '#ffffff', mark: 'F' },
  { key: 'sallve', name: 'Sallve', hosts: ['sallve.com.br'], synonyms: ['sallve'], bg: '#ffd6c9', fg: '#1d1d1b', mark: 'S' },
  { key: 'simpleorganic', name: 'Simple Organic', hosts: ['simpleorganic.com.br'], synonyms: ['simple organic', 'simpleorganic'], bg: '#1f3d2b', fg: '#ffffff', mark: 'SO' },
  { key: 'insider', name: 'Insider', hosts: ['insiderstore.com.br'], synonyms: ['insider', 'insider store'], bg: '#0d0d0d', fg: '#ffffff', mark: 'In' },
  { key: 'minimalclub', name: 'Minimal Club', hosts: ['minimalclub.com.br'], synonyms: ['minimal club', 'minimalclub'], bg: '#f2f0eb', fg: '#111111', mark: 'MC' },
  { key: 'pantys', name: 'Pantys', hosts: ['pantys.com.br'], synonyms: ['pantys'], bg: '#e5007e', fg: '#ffffff', mark: 'P' },
  { key: 'cariuma', name: 'Cariuma', hosts: ['cariuma.com.br', 'cariuma.com'], synonyms: ['cariuma'], bg: '#111111', fg: '#ffffff', mark: 'C' },
  { key: 'zerezes', name: 'Zerezes', hosts: ['zerezes.com.br'], synonyms: ['zerezes'], bg: '#c9a46a', fg: '#111111', mark: 'Z' },
  { key: 'stanley', name: 'Stanley', hosts: ['stanley1913.com.br', 'stanley1913.com'], synonyms: ['stanley'], bg: '#2e4a3a', fg: '#ffffff', mark: 'St' },
  { key: 'boldsnacks', name: 'BOLD', hosts: ['boldsnacks.com.br'], synonyms: ['bold snacks', 'boldsnacks'], bg: '#111111', fg: '#f5d200', mark: 'B' },
]

export function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return undefined
  }
}

export function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith('.' + suffix)
}

/** Resolve a marca por hostname (preferido) ou nome/slug da API. */
export function resolveBrand(opts: { host?: string; name?: string; slug?: string }): Brand | undefined {
  if (opts.host) {
    const h = opts.host
    const byHost = BRANDS.find((b) => b.hosts.some((s) => hostMatches(h, s)))
    if (byHost) return byHost
  }
  const label = (opts.name || opts.slug || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  if (!label) return undefined
  return BRANDS.find(
    (b) => b.synonyms.some((s) => s.length > 2 && label === s) || label === b.key || label === b.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''),
  )
}

export const brandByKey = (key?: string | null) => BRANDS.find((b) => b.key === key)
