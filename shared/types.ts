import type { PublicPriceHistory } from './priceHistory'
/** Tipos compartilhados entre o servidor (Functions) e o cliente (React). */

export type StoreInfo = {
  name: string
  slug: string
  /** Domínio exibido (derivado do hostname do link, não do slug instável da API). */
  domain?: string
  /** Chave da marca local (ver shared/brands.ts) — usada pelo selo SVG local. */
  brand?: string
}

/** pelando/gatry = comunidade; vtex/shopify = vitrine ao vivo da loja. */
export type DealSource = 'pelando' | 'gatry' | 'vtex' | 'shopify' | 'shopee' | 'catalog'
export type OriginalPriceSource = 'structured' | 'title'

/**
 * Oferta como o servidor guarda em cache. `sourceUrl` é a URL CRUA do lojista
 * (pré-monetize). Propositalmente NÃO existe `redirectUrl` aqui.
 */
export type Deal = {
  id: string
  slug?: string
  title: string
  price: number
  originalPrice?: number | null
  originalPriceSource?: OriginalPriceSource
  discountPercentage?: number | null
  currency: 'BRL'
  imageUrl: string
  sourceUrl: string
  /** Link de compra emitido pela Open API da Shopee para a conta que fez a consulta. */
  affiliateUrl?: string
  /** Página de busca em cache, que o servidor confere antes de reutilizar um link oficial. */
  shopeePageRef?: string
  store: StoreInfo
  temperature?: number | null
  commentCount?: number | null
  freeShipping?: boolean
  kind?: string
  status?: string
  postedAt?: string | null
  source: DealSource
  /** community = Pelando/Gatry; store = preço ao vivo da loja (VTEX ou Shopify BR). */
  origin?: 'community' | 'store'
  /** Código de cupom VERIFICADO pela comunidade (campo estruturado ou escrito no título). Ver shared/coupon.ts. */
  couponCode?: string
  /** Desconto nominal do cupom em reais, informado pela fonte. */
  couponDiscountAmount?: number
  /** Carta do catálogo das lojas (id `cat:<chave>`): degrau, fim da campanha e, no degrau A, o histórico já montado. */
  catalog?: CatalogMark & { ph?: PublicPriceHistory }
}

/** Marca de uma carta do catálogo: A = queda confirmada na nossa série; B = oferta da loja com sinal independente. */
export type CatalogMark = { tier: 'A' | 'B'; endsAt?: number }

/** Oferta como o cliente recebe: `url` já passou por monetize(); a URL crua não sai do servidor. */
export type PublicDeal = Omit<Deal, 'sourceUrl' | 'affiliateUrl' | 'catalog'> & {
  catalog?: CatalogMark
  url: string
  /** Par loja:item da Shopee para reconstruir a página do produto quando o link é opaco. */
  shopeeProductKey?: string
  /** Discussão na Pelando. NÃO é link de compra e não é renderizado em carta, carrinho, grade ou pack (#52). */
  proofUrl?: string
  /** Categoria da taxonomia fixa (shared/categories.ts), classificada no servidor. */
  category?: string
  /** true para assinatura/streaming/vale/serviço: nunca é “produto” nem vira a 1ª carta da Home. */
  digital?: boolean
  /** Título original da fonte, só quando o cartão mostra uma versão sem o prefixo `[Loja]`/`[Cupom]` (a condição de preço lê daqui). */
  titleRaw?: string
  /** Sinais de comportamento da comunidade (D1 → agregados em cache), já suavizados. Ausente = sem dados ainda. */
  signals?: DealSignals
  /** Histórico de preço confiável (selo + mini-linha) ou gráfico da Keepa. Ausente = sem dado seguro: o card não diz nada. */
  priceHistory?: PublicPriceHistory
  /** Nota de qualidade do deck "Em alta" (0–100, ver shared/feedRank.ts). Só vem no feed "Em alta"; o aparelho a usa para variar a ordem sem rebaixar o topo. */
  q?: number
}

/** Taxas suavizadas (Beta) + coocorrência “quem segurou X também segurou Y”. Todos opcionais e em [0,1]. */
export type DealSignals = {
  /** taxa de segurar: (holds + a·p0) / (holds + passes + a) */
  h?: number
  /** taxa de ir para a loja: (clicks + b·c0) / (impressions + b) */
  c?: number
  /** quanto esta oferta costuma ser segurada junto de outras (força média de coocorrência) */
  co?: number
  /** ids das ofertas mais co-seguradas com esta */
  nb?: string[]
}

export type DealFilter = {
  /** Texto de busca já limpo (sem preço/loja/frete). */
  q?: string
  chip?: string
  max?: number
  store?: string
  free?: boolean
  disc?: boolean
  /** Busca: pede as ofertas “parecidas” (mesma família de produto), não as exatas. Só por clique do usuário. */
  related?: boolean
}

export type MatchQuality = 'exact' | 'related' | 'none'

export type DealsResponse = {
  deals: PublicDeal[]
  next: string | null
  source: DealSource
  fetchedAt: string
  /** true quando servimos um snapshot salvo porque o upstream falhou. */
  stale: boolean
  savedAt?: string
  /** Filtro “soft” que precisou ser relaxado para não entregar mão vazia. */
  relaxed?: 'free' | 'disc' | null
  /** Só em buscas: quantas ofertas casam com TODAS as palavras / quantas são só da mesma família. */
  exactMatches?: number
  relatedMatches?: number
  matchQuality?: MatchQuality
  /** Só em buscas: quantas cartas ficaram de fora desta página por não terem desconto comprovado. */
  hiddenNoDiscount?: number
  /** Só em buscas finas (1ª página): ids das cartas ao final de `deals` que são PARECIDAS (todas com desconto comprovado), não a busca em si. */
  similar?: string[]
  /** Só em buscas: o servidor só entrega carta com desconto comprovado; o cliente mantém a regra ao alargar a busca (chip/variações). */
  discountOnly?: boolean
  /**
   * Só em buscas vazias ou finas (1ª página): links de SAÍDA para a busca da mesma consulta nas lojas grandes, já com a
   * nossa atribuição de afiliado (montados no servidor). Não são ofertas: sem preço, nunca entram no deck.
   */
  storeSearch?: StoreSearchLink[]
  /** Só em buscas: diagnóstico de quantas candidatas cada fonte trouxe (antes da relevância) e o estado das opcionais. */
  sources?: SearchSources
  filter: DealFilter
}

export type StoreSearchStore = 'mercadolivre' | 'shopee' | 'amazon'
export type StoreSearchLink = { store: StoreSearchStore; name: string; url: string }

/** `off` = sem credenciais; `skip` = não consultada nesta página; `timeout`/`error` = consultada e sem resposta útil. */
export type SourceState = number | 'off' | 'skip' | 'timeout' | 'error'
export type SearchSources = {
  pelando: number
  gatry: number
  vtex: SourceState
  shopify: SourceState
  shopee: SourceState
}

export type DealerResponse = {
  filter: DealFilter
  pitch: string
  via: 'rules' | 'ai'
  result?: DealsResponse
}

export type PackItem = {
  deal: PublicDeal
  qty: number
  bought?: boolean
  at: number
}

/** Snapshot enviado ao compartilhar um Pack. */
export type SharedPackPayload = {
  items: { deal: PublicDeal; qty: number }[]
  createdAt: string
}
