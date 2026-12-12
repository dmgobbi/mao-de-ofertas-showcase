import { useSyncExternalStore } from 'react'
import { anchorPct } from '../../shared/anchor'
import { couponSourceKey, hasIntermediateTitlePrice, matchesCouponPrice, matchesCouponSource, withCouponPricing, type CouponPricingEvidence } from '../../shared/couponPricing'
import type { PublicDeal } from '../../shared/types'

/**
 * Cupons descobertos depois da resposta (as primeiras cartas já chegam com o código do servidor).
 * Uma resposta, inclusive sem cupom, só serve para a identidade da oferta consultada.
 */
const known = new Map<string, CouponPricingEvidence>()
const inflight = new Map<string, symbol>()
const lastSeen = new Map<string, string>()
const needsRefresh = new Set<string>()
const subs = new Set<() => void>()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function emit() {
  subs.forEach((f) => f())
}

export const coupons = {
  subscribe(f: () => void) {
    subs.add(f)
    return () => subs.delete(f)
  },
  /** Só para testes. */
  reset() {
    known.clear()
    inflight.clear()
    lastSeen.clear()
    needsRefresh.clear()
    emit()
  },
}

type CouponRef = Pick<PublicDeal, 'id' | 'couponCode'> & Partial<Pick<PublicDeal, 'price' | 'url'>>

function couponKey({ id, price, url }: CouponRef): string {
  return JSON.stringify([id, price === undefined ? null : Math.round(price * 100), url ? couponSourceKey(url) ?? url : null])
}

function useCouponEvidence(deal: CouponRef): CouponPricingEvidence | undefined {
  const key = couponKey(deal)
  const snapshot = () => known.get(key)
  return useSyncExternalStore(coupons.subscribe, snapshot, snapshot)
}

/** O código que vale para a oferta: o que veio nela ou o descoberto depois. */
export function couponOf(deal: CouponRef): string | undefined {
  return deal.couponCode ?? known.get(couponKey(deal))?.couponCode
}

export function useCoupon(deal: CouponRef): string | undefined {
  const evidence = useCouponEvidence(deal)
  return deal.couponCode ?? evidence?.couponCode
}

export function dealWithCoupon(deal: PublicDeal): PublicDeal {
  const evidence = known.get(couponKey(deal))
  return evidence ? withCouponPricing(deal, evidence) : deal
}

export function useCouponDeal(deal: PublicDeal): PublicDeal {
  const evidence = useCouponEvidence(deal)
  return evidence ? withCouponPricing(deal, evidence) : deal
}

type CouponPrefetchOffer = CouponRef & Pick<PublicDeal, 'source'>
  & Partial<Pick<PublicDeal, 'originalPrice' | 'title' | 'titleRaw' | 'couponDiscountAmount'>>
type CouponTarget = Pick<CouponRef, 'id' | 'price' | 'url'>

/** Pede o detalhe das próximas cartas Pelando com código ou âncora pendentes. */
export async function prefetchCoupons(deals: CouponPrefetchOffer[], fetcher?: typeof fetch): Promise<void> {
  const request = Symbol()
  const targets = new Map<string, CouponTarget>()
  const changedIds = new Set<string>()
  for (const d of deals) {
    if (d.source !== 'pelando' || !UUID.test(d.id)) continue
    const key = couponKey(d)
    const previous = lastSeen.get(d.id)
    lastSeen.set(d.id, key)
    if (known.has(key) || inflight.has(key)) continue
    if (previous !== undefined && previous !== key) needsRefresh.add(key)
    if (d.couponCode) {
      if (d.price === undefined) continue
      const title = d.titleRaw ?? d.title
      const needsAmountCheck = !d.couponDiscountAmount && title !== undefined && hasIntermediateTitlePrice(title, d.price)
      if (anchorPct({ price: d.price, originalPrice: d.originalPrice }) !== null && !needsAmountCheck) continue
    }
    targets.set(key, { id: d.id, price: d.price, url: d.url })
    inflight.set(key, request)
    if (needsRefresh.has(key)) changedIds.add(d.id)
    if (targets.size === 8) break
  }
  if (!targets.size) return
  const fetchCoupons = fetcher ?? globalThis.fetch
  let pending = targets
  try {
    for (let attempt = 0; attempt < 2 && pending.size; attempt++) {
      const ids = [...new Set([...pending.values()].map(({ id }) => id))]
      const changed = attempt === 0 ? [...changedIds] : ids
      const path = '/api/coupons?ids=' + ids.join(',')
      const res = await (changed.length
        ? fetchCoupons(path + '&changed=' + changed.join(','), { cache: 'no-store' })
        : fetchCoupons(path, { cache: 'no-cache' }))
      if (!res.ok) throw new Error(String(res.status))
      const data = (await res.json()) as { coupons?: Record<string, string | null>; pricing?: Record<string, CouponPricingEvidence> }
      const mismatched = new Map<string, CouponTarget>()
      let updated = false
      for (const [key, target] of pending) {
        const { id, price, url } = target
        if (inflight.get(key) !== request || !data.coupons || !(id in data.coupons)) continue
        const evidence = data.pricing?.[id]
        if ((price !== undefined && !matchesCouponPrice(price, evidence?.price)) || !matchesCouponSource(url, evidence?.sourceKey)) {
          needsRefresh.add(key)
          mismatched.set(key, target)
          continue
        }
        known.set(key, { ...evidence, couponCode: evidence?.couponCode ?? data.coupons[id] ?? undefined })
        needsRefresh.delete(key)
        updated = true
      }
      if (updated) emit()
      pending = mismatched
    }
  } catch {
    /* Sem resposta: pode tentar de novo depois. */
  } finally {
    for (const key of targets.keys()) if (inflight.get(key) === request) inflight.delete(key)
  }
}

/** Copia o código: Clipboard API e, sem ela (http, WebView antiga), o velho execCommand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* cai no fallback */
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}
