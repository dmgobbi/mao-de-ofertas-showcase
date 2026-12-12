import { displayTitle } from '../../shared/title'
import { outboundHref, trackOutbound } from '../lib/clicks'
import type { PublicDeal, SharedPackPayload } from '../../shared/types'
import { money, plural, savedOf } from '../lib/format'
import { CouponPriceLabel, OriginalPrice, priceDisplay } from './DealPrice'
import { CouponChip, Icon, originTag, PriceBadge, PriceCondition, StoreBadge } from './ui'
import { ProductPhoto } from './ProductPhoto'
import { SavedAmount } from './DealPrice'

/** Pack compartilhado: somente leitura, sem login. */
export function SharedPackView({ pack, onAddAll, onHome }: { pack: SharedPackPayload; onAddAll: () => void; onHome: () => void }) {
  const subtotal = pack.items.reduce((n, i) => n + i.deal.price * i.qty, 0)
  const saved = pack.items.reduce((n, i) => n + savedOf(i.deal) * i.qty, 0)
  return (
    <div className="anim-fade mx-auto w-full max-w-2xl px-4 pb-20 pt-6">
      <button type="button" onClick={onHome} className="flex min-h-12 items-center gap-2 rounded-full border border-line px-4 text-sm hover:border-ink">
        <Icon.back /> Mão de Ofertas
      </button>
      <h1 className="mt-6 text-3xl font-semibold leading-tight tracking-tight">Uma mão de ofertas para você</h1>
      <p className="mt-2 text-sm text-muted">{plural(pack.items.length, 'oferta', 'ofertas')} · preços do momento em que a mão foi compartilhada — confira na loja antes de comprar.</p>
      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-2xl border border-line bg-card p-4">
        <div className="whitespace-nowrap font-mono text-3xl font-semibold tracking-tight">{money(subtotal)}</div>
        {saved > 0 && <SavedAmount value={saved} className="whitespace-nowrap text-sm font-semibold tabular-nums tracking-tight text-accent" />}
      </div>
      <ul className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
        {pack.items.map(({ deal, qty }) => <Row key={deal.id} deal={deal} qty={qty} />)}
      </ul>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" onClick={onAddAll} className="rounded-full bg-ink px-5 py-3 text-sm font-semibold text-bg">Adicionar à sua mão</button>
        <button type="button" onClick={onHome} className="rounded-full border border-line px-5 py-3 text-sm font-medium hover:border-ink">Ver mais ofertas</button>
      </div>
    </div>
  )
}

function Row({ deal: d, qty }: { deal: PublicDeal; qty: number }) {
  const { original, couponLabel, couponTone, badge } = priceDisplay(d)
  const origin = originTag(d)
  return (
    <li className="flex gap-3 p-4">
      <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-line bg-white">
        <ProductPhoto src={d.imageUrl} alt="" store={d.store} fallbackSize={28} sizes="5rem" padClassName="p-2" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex min-w-0 items-center gap-2 text-xs text-muted">
          <StoreBadge brand={d.store.brand} name={d.store.name} size={14} /> <span className="shrink-0">{d.store.name}</span>
          {origin && <span data-origin-tag className="shrink-0">· {origin}</span>}
          {d.store.domain && <span className="min-w-0 truncate font-mono">· {d.store.domain}</span>}
        </div>
        <h3 className="line-clamp-2 text-sm font-medium leading-snug">{displayTitle(d.title)}</h3>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-sm font-semibold">{money(d.price)}{qty > 1 && <span className="text-xs font-normal text-muted"> × {qty}</span>}</span>
          {badge?.kind !== 'amount' && <CouponPriceLabel label={couponLabel} tone={couponTone} />}
          <PriceBadge badge={badge} compact />
          <OriginalPrice value={original} />
        </div>
        <PriceCondition deal={d} omitCoupon={!!couponLabel} />
        <div className="mt-2 flex flex-wrap items-center gap-x-3">
          <a href={outboundHref(d, 'shared')} onClick={() => trackOutbound(d, 'shared')} target="_blank" rel="noopener noreferrer sponsored" className="inline-block rounded-full bg-ink px-4 py-2 text-sm font-semibold text-bg">Ir para a loja</a>
          <CouponChip code={d.couponCode} />
        </div>
      </div>
    </li>
  )
}
