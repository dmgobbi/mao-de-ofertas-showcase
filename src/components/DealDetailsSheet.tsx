import type { PublicDeal } from '../../shared/types'
import { displayTitle } from '../../shared/title'
import { money, savedOf } from '../lib/format'
import { outboundHref, trackOutbound } from '../lib/clicks'
import { CouponPriceLabel, OriginalPrice, SavedAmount, priceDisplay } from './DealPrice'
import { Modal } from './Modal'
import { useSheetHistory } from '../lib/useSheetHistory'
import { ProductPhoto } from './ProductPhoto'
import { PriceHistoryBody } from './PriceHistory'
import { StoreBadge } from './ui'

/**
 * Folha de detalhes da carta: foto, preço com a economia em destaque e histórico, quando existe.
 * “Ver na loja” é a única saída para a loja. Fechar volta para a Mesa.
 */
export function DealDetailsSheet({ deal, open, onClose }: { deal: PublicDeal; open: boolean; onClose: () => void }) {
  const { original, couponLabel, couponTone } = priceDisplay(deal)
  const saved = savedOf(deal)
  const title = displayTitle(deal.title)
  const close = useSheetHistory(open, onClose, `details:${deal.id}`)
  return (
    <Modal open={open} onClose={close} title={title}>
      <div className="pr-10">
        <div className="relative mx-auto aspect-square w-full max-w-[16rem] overflow-hidden rounded-xl bg-white">
          <ProductPhoto src={deal.imageUrl} alt="" store={deal.store} sizes="16rem" eager padClassName="p-4" />
        </div>
        <div className="mt-3 flex items-center gap-2 text-xs text-muted">
          <StoreBadge brand={deal.store.brand} name={deal.store.name} size={16} />
          <span className="truncate font-medium text-ink">{deal.store.name}</span>
        </div>
        <h2 className="mt-1 text-base font-semibold leading-snug tracking-tight">{title}</h2>
        <p className="mt-2 font-mono text-2xl font-semibold tabular-nums tracking-tight">{money(deal.price)}</p>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <CouponPriceLabel label={couponLabel} tone={couponTone} />
          <OriginalPrice value={original} />
          {saved > 0 ? <SavedAmount value={saved} /> : null}
        </div>
        <p className="mt-1 text-xs text-muted">Confira o preço final na loja.</p>
        <PriceHistoryBody history={deal.priceHistory} />
        <a
          href={outboundHref(deal, 'card')}
          onClick={() => trackOutbound(deal, 'card')}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="mt-4 flex h-12 w-full items-center justify-center rounded-full bg-ink text-sm font-semibold text-bg transition hover:opacity-90 active:scale-[0.98]"
        >
          Ver na loja
        </a>
      </div>
    </Modal>
  )
}
