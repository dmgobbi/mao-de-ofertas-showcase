/** Tipos mínimos dos bindings — evita depender de @cloudflare/workers-types (conflita com a lib DOM). */
export interface KVLike {
  get(key: string, type?: 'text'): Promise<string | null>
  getMany?(keys: string[]): Promise<Map<string, string | null>>
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>
}

export interface AiLike {
  run(model: string, input: unknown): Promise<unknown>
}

export interface D1Meta {
  changes?: number
}

export interface D1Prepared<T = unknown> {
  bind(...values: unknown[]): D1Prepared<T>
  run(): Promise<{ success: boolean; meta: D1Meta }>
  first<U = T>(): Promise<U | null>
  all<U = T>(): Promise<{ results: U[]; success: boolean }>
}

export interface D1Like {
  prepare(query: string): D1Prepared
  /** Vários comandos numa ida só (uma consulta contra o limite por invocação). Opcional: o código cai para execução em série. */
  batch?(statements: D1Prepared[]): Promise<unknown[]>
}

export interface Env {
  KV?: KVLike
  /** Workers Analytics Engine (dataset `mdo_events`). Layout dos pontos em server/analytics.ts. Ausente em testes e dev. */
  ANALYTICS?: { writeDataPoint(p: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void }
  AI?: AiLike
  DB?: D1Like
  AMAZON_BR_TAG?: string
  ML_MATT_TOOL?: string
  ML_MATT_WORD?: string
  MAGALU_STORE?: string
  MAGALU_PARTNER_ID?: string
  /** Aliases/novas lojas de afiliado (todas opcionais; em branco = URL limpa). */
  AFFILIATE_AMAZON_TAG?: string
  AFFILIATE_MAGALU_TAG?: string
  /** Kabum: Publisher ID da Awin (numérico). */
  AFFILIATE_KABUM_TAG?: string
  /** Shopee BR: ID de afiliado (numérico, 11 dígitos). */
  AFFILIATE_SHOPEE_TAG?: string
  /**
   * Deep link da Lomadee (ex.: https://lmdee.link/deep/seu-canal).
   * Enquanto a Open API da Shopee não estiver liberada, as URLs shopee.com.br saem por este canal.
   */
  LOMADEE_DEEPLINK_BASE?: string
  /**
   * Shopee Affiliate Open API BR (busca `productOfferV2`). AppId + Secret saem da página Open API do painel de afiliados
   * e são DIFERENTES do `AFFILIATE_SHOPEE_TAG` acima (o ID numérico que embrulha o link de saída). Sem as duas: a Shopee some da busca, sem erro.
   */
  SHOPEE_AFFILIATE_APP_ID?: string
  SHOPEE_AFFILIATE_SECRET?: string
  /** `off` desliga a UTM própria nas vitrines VTEX / Shopify BR. */
  OUTBOUND_UTM?: string
  /** Login (todas opcionais): sem elas o botão Entrar explica que o provedor ainda não está ativo. */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  APPLE_CLIENT_ID?: string
  APPLE_TEAM_ID?: string
  APPLE_KEY_ID?: string
  APPLE_PRIVATE_KEY?: string
  RESEND_API_KEY?: string
  AUTH_SECRET?: string
  /** `on` liga o histórico de preço (coleta no cron + selo no card). Qualquer outro valor: desligado, sem custo. */
  PRICE_HISTORY?: string
  /** Segredo do painel admin do histórico (Bearer): desligar fonte, status, ingestão externa. Sem ele, as rotas somem (404). */
  PRICE_ADMIN_TOKEN?: string
  /** Catálogo das lojas: `paid` | `free` (ausente = free). Única chave de plano; ver server/catalog/limits.ts. */
  PLAN_TIER?: string
  /** Sobrescreve o teto diário de linhas escritas no D1 pelo catálogo. */
  CATALOG_WRITE_BUDGET?: string
  /** `off` tira o catálogo do deck. */
  CATALOG_DECK?: string
  /** `on`: a busca só mostra cartas com desconto comprovado (mesma regra da Mesa). Outro valor volta ao comportamento antigo. */
  SEARCH_DISCOUNT_ONLY?: string
  /** Bearer do coletor do catálogo (ingest, publish, status). Sem ele, as rotas somem (404). */
  MDO_INGEST_TOKEN?: string
  /** Keepa BR (histórico de preço): base pública da API e token (secret). Sem os dois, só o histórico próprio. */
  KEEPA_BR_URL?: string
  KEEPA_BR_TOKEN?: string
  /** Lojas do Keepa BR a consultar, separadas por vírgula (padrão: kabum,americanas). */
  KEEPA_BR_STORES?: string
  /** Bearer do painel de números (`GET /api/admin/stats`). Sem ele, a rota some (404). */
  MDO_STATS_TOKEN?: string
  /** SQL API do Analytics Engine (secrets opcionais): sem os dois, o painel mostra só o que está no D1. */
  CF_ACCOUNT_ID?: string
  CF_ANALYTICS_TOKEN?: string
  /** Project ID público do Clarity. Sem ele, nenhum script de gravação é carregado. */
  CLARITY_ID?: string
}

export interface Ctx {
  waitUntil?: (p: Promise<unknown>) => void
}
