import type { StoreSearchLink } from '../../shared/types'
import { trackStoreSearch } from '../lib/clicks'
import { Icon } from './ui'

const IN: Record<StoreSearchLink['store'], string> = { mercadolivre: 'no', shopee: 'na', amazon: 'na' }

/**
 * “Não achou? Procure direto em: Mercado Livre · Shopee · Amazon” — busca vazia ou fina.
 * São links de SAÍDA para a busca da loja (montados e monetizados no servidor), não ofertas: sem preço, fora do deck.
 * `compact` é a versão do fim da mesa, que divide a altura com a última carta, a mensagem e o dock (cabe em 360×608).
 */
export function StoreSearchRow({ links, query, compact = false }: { links: StoreSearchLink[]; query: string; compact?: boolean }) {
  if (!links.length) return null
  return (
    <nav aria-label="Procurar direto nas lojas" data-store-search className={`flex w-full flex-col items-center ${compact ? 'gap-1' : 'gap-2'}`}>
      <p className="text-center text-sm text-muted">{compact ? 'Não achou? Abra a busca da loja:' : 'Não achou? Procure direto em:'}</p>
      <ul className="flex flex-wrap justify-center gap-2">
        {links.map((link) => (
          <li key={link.store}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => trackStoreSearch(link)}
              aria-label={`Buscar “${query}” ${IN[link.store] ?? 'em'} ${link.name} (abre a busca da loja)`}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-card text-sm font-medium outline-none transition hover:border-ink focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${compact ? 'px-3' : 'px-4'}`}
            >
              {link.name}
              {/* Na versão compacta, sem o ícone: as três lojas cabem numa linha em 360px (o rótulo e o aria-label já dizem que sai). */}
              {!compact && <Icon.out className="h-3.5 w-3.5 text-muted" />}
            </a>
          </li>
        ))}
      </ul>
      {!compact && <p className="text-center text-xs text-muted">Abre a busca da loja — não é oferta verificada por nós.</p>}
    </nav>
  )
}
