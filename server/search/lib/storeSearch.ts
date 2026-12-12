import type { StoreSearchLink, StoreSearchStore } from '../../../shared/types'
import type { Env } from '../../env'
import { monetize } from '../../monetize'

/** Abaixo disto (ofertas exatas na 1ª página), a busca também oferece procurar direto nas lojas grandes. */
export const STORE_SEARCH_MIN_EXACT = 3

const STORES: { store: StoreSearchStore; name: string; base: string; param: string }[] = [
  { store: 'mercadolivre', name: 'Mercado Livre', base: 'https://www.mercadolivre.com.br/jm/search', param: 'as_word' },
  { store: 'shopee', name: 'Shopee', base: 'https://shopee.com.br/search', param: 'keyword' },
  { store: 'amazon', name: 'Amazon', base: 'https://www.amazon.com.br/s', param: 'k' },
]

/**
 * Links de SAÍDA para a busca da própria consulta no Mercado Livre, na Shopee e na Amazon, para quando a nossa busca vem
 * vazia ou fina. Não são ofertas: sem preço, sem desconto, nunca entram no deck.
 * Passam por `monetize()`, que aplica só a atribuição já configurada no env (ML `matt_*`, Shopee `an_redir`, Amazon `tag`);
 * sem env, o link sai limpo. A consulta vai como o usuário digitou, cortada em 80 caracteres.
 */
export function storeSearchLinks(query: string, env: Env = {}): StoreSearchLink[] {
  const q = query.replace(/\s+/g, ' ').trim().slice(0, 80)
  if (!q) return []
  return STORES.map(({ store, name, base, param }) => {
    const target = new URL(base)
    target.searchParams.set(param, q)
    return { store, name, url: monetize(target.toString(), { name }, env) }
  })
}
