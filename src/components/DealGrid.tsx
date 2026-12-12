import type { PublicDeal } from '../../shared/types'
import { outboundHref, trackOutbound } from '../lib/clicks'
import { displayTitle } from '../../shared/title'
import { useCouponDeal } from '../lib/coupons'
import { money, savedOf } from '../lib/format'
import { CouponPriceLabel, OriginalPrice, SavedAmount, priceDisplay } from './DealPrice'
import { CouponChip, Icon, OriginBadge, PriceBadge, PriceCondition, StoreBadge } from './ui'
import { ProductPhoto } from './ProductPhoto'

/** Alvo de 44px, foco visível e o mesmo “aperto” dos botões da Mesa. */
const PAIR = 'grid h-11 place-items-center rounded-full outline-none transition active:scale-95 disabled:cursor-default disabled:active:scale-100 focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-card'

export function DealGrid({ deals, heldIds, onHold, onFold }: { deals: PublicDeal[]; heldIds: Set<string>; onHold: (d: PublicDeal) => void; onFold: (d: PublicDeal) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-3 lg:grid-cols-4">
      {deals.map((deal) => (
        <DealTile key={deal.id} deal={deal} held={heldIds.has(deal.id)} onHold={onHold} onFold={onFold} />
      ))}
    </ul>
  )
}

function DealTile({ deal, held, onHold, onFold }: { deal: PublicDeal; held: boolean; onHold: (d: PublicDeal) => void; onFold: (d: PublicDeal) => void }) {
  const d = useCouponDeal(deal)
  const saved = savedOf(d)
  const title = displayTitle(d.title)
  const { original, couponLabel, couponTone, badge } = priceDisplay(d)
  return (
    <li className="anim-rise flex flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-card">
      <div className="relative aspect-square bg-white">
        <ProductPhoto src={d.imageUrl} alt={title} store={d.store} fallbackSize={44} sizes="(min-width: 64rem) 12rem, 45vw" padClassName="p-3" />
        <div className="absolute left-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1">
          <OriginBadge deal={deal} withTemp={!badge} compact />
          <PriceBadge badge={badge} compact={badge?.kind === 'amount'} />
        </div>
        <a
          href={outboundHref(d, 'grid')}
          onClick={() => trackOutbound(d, 'grid')}
          target="_blank"
          rel="noopener noreferrer sponsored"
          aria-label={`Abrir na loja: ${d.store.name}`}
          title="Abrir na loja"
          className="absolute bottom-1 right-1 grid h-12 w-12 place-items-center text-neutral-900"
        >
          <span className="grid h-8 w-8 place-items-center rounded-full border border-black/10 bg-white"><Icon.out /></span>
        </a>
      </div>
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="mb-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted">
          <StoreBadge brand={d.store.brand} name={d.store.name} size={16} />
          <span className="truncate">{d.store.name}</span>
        </div>
        <h3 className="line-clamp-2 min-h-10 text-sm font-semibold leading-snug tracking-tight">{title}</h3>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-lg font-semibold tabular-nums tracking-tight">{money(d.price)}</span>
          <CouponPriceLabel label={couponLabel} tone={couponTone} />
          <OriginalPrice value={original} />
        </div>
        <PriceCondition deal={d} compact omitCoupon={!!couponLabel} />
        {saved > 0 && <SavedAmount value={saved} className="text-sm font-semibold tabular-nums tracking-tight text-accent" />}
        <CouponChip code={d.couponCode} className="-my-1 self-start" />
        {/* Par equilibrado, como na dock da Mesa: Passar contornado, Segurar cheio; mesmo tamanho, mesmos ícones e traço. */}
        <div className="mt-auto grid grid-cols-2 gap-2 pt-3">
          <button
            type="button"
            onClick={() => onFold(d)}
            aria-label={`Passar: ${title}`}
            title="Passar"
            className={`${PAIR} border-[1.5px] border-ink bg-card text-ink hover:bg-soft`}
          >
            <Icon.x className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => onHold(d)}
            disabled={held}
            aria-label={held ? 'Na sua mão' : `Segurar: ${title}`}
            title={held ? 'Na sua mão' : 'Segurar'}
            className={`${PAIR} border-[1.5px] border-ink bg-ink text-bg hover:opacity-85 disabled:border-line disabled:bg-soft disabled:text-muted disabled:opacity-100`}
          >
            <Icon.check className="h-5 w-5" />
          </button>
        </div>
      </div>
    </li>
  )
}
