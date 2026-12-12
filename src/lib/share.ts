import { couponPricingForPack } from '../../shared/couponPricing'
import { cleanCouponFields } from '../../shared/coupon'
import { packOrigin } from '../../shared/packOrigin'
import { shopeePackSource, shopeeProductKey, validShopeePageRef } from '../../shared/shopeeUrls'
import type { DealSource, SharedPackPayload } from '../../shared/types'
import { money, plural } from './format'

/** Fallback sem KV: o pack inteiro vai no hash da URL (deflate + base64url). */
type Row = [string, string, number, number | null, number | null, string, string, string, string, string, string, number, number, number | null, string, string, productKey?: string, pageRef?: string, couponCode?: string, couponAmount?: number, originalPriceSource?: 'title']

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const buf = new Uint8Array(data).buffer as ArrayBuffer
  const out = new Response(new Blob([buf]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}

export const MAX_INLINE = 7000

export async function encodeInline(items: SharedPackPayload['items']): Promise<{ hash: string; included: number }> {
  let list = items
  for (;;) {
    const rows = list.map(({ deal, qty }): Row => {
      const d = couponPricingForPack(deal)
      const row: Row = [
        d.id, d.title, d.price, d.originalPrice ?? null, d.discountPercentage ?? null, d.imageUrl, d.url,
        d.store.name, d.store.slug, d.store.domain ?? '', d.store.brand ?? '', qty, d.freeShipping ? 1 : 0, d.temperature ?? null, d.slug ?? '', d.source,
      ]
      if (d.shopeeProductKey) row[16] = d.shopeeProductKey
      if (d.shopeePageRef) row[17] = d.shopeePageRef
      const coupon = cleanCouponFields(d.couponCode, d.couponDiscountAmount)
      if (coupon.couponCode) row[18] = coupon.couponCode
      if (coupon.couponDiscountAmount) row[19] = coupon.couponDiscountAmount
      if (d.originalPrice != null && d.originalPriceSource === 'title') row[20] = 'title'
      return row
    })
    const packed = b64(await pipe(new TextEncoder().encode(JSON.stringify(rows)), new CompressionStream('deflate-raw')))
    if (packed.length <= MAX_INLINE || list.length <= 1) return { hash: '#p=' + packed, included: list.length }
    list = list.slice(0, Math.max(1, Math.floor(list.length * 0.8)))
  }
}

export async function decodeInline(hash: string): Promise<SharedPackPayload | null> {
  const m = /^#p=([\w-]+)$/.exec(hash)
  if (!m) return null
  try {
    const rows = JSON.parse(new TextDecoder().decode(await pipe(unb64(m[1]), new DecompressionStream('deflate-raw')))) as Row[]
    const items: SharedPackPayload['items'] = []
    for (const r of rows.slice(0, 80)) {
      const id = String(r[0])
      const source: DealSource = id.startsWith('shopee:') || r[15] === 'shopee' ? 'shopee'
        : r[15] === 'gatry' || r[15] === 'vtex' || r[15] === 'shopify' ? r[15] : 'pelando'
      const rawUrl = String(r[6])
      const sourceUrl = shopeePackSource(id, source, rawUrl, r[16])
      if (sourceUrl === null) continue
      const url = sourceUrl ?? rawUrl
      const shopeePageRef = source === 'shopee' ? validShopeePageRef(r[17]) : undefined
      const price = Number(r[2])
      if (!/^https?:\/\//.test(url) || !(price > 0)) continue
      items.push({
        qty: Math.max(1, Math.min(99, r[11] | 0)),
        deal: couponPricingForPack({
          id, title: String(r[1]).slice(0, 240), price, originalPrice: r[3], discountPercentage: r[4],
          originalPriceSource: r[3] != null && r[20] === 'title' ? 'title' : undefined,
          ...cleanCouponFields(r[18], r[19]),
          currency: 'BRL', imageUrl: String(r[5]), url,
          store: { name: String(r[7]), slug: String(r[8]), domain: r[9] || undefined, brand: r[10] || undefined },
          freeShipping: !!r[12], temperature: r[13], slug: r[14] || undefined, source,
          ...(source === 'shopee' && sourceUrl ? { shopeeProductKey: shopeeProductKey(sourceUrl) ?? undefined } : {}),
          ...(shopeePageRef ? { shopeePageRef } : {}),
          proofUrl: r[14] && r[15] !== 'gatry' ? `https://www.pelando.com.br/d/${r[14]}` : undefined,
        }),
      })
    }
    return items.length ? { items, createdAt: new Date().toISOString() } : null
  } catch {
    return null
  }
}

/** Mensagem curta e direta para o WhatsApp: contagem real, total real e o link do Pack. */
export function whatsappMessage(o: { items: SharedPackPayload['items']; url: string }): string {
  const count = o.items.length
  const total = o.items.reduce((n, i) => n + i.deal.price * i.qty, 0)
  return `Olha a minha Mão de Ofertas da Black Friday 🔥 ${plural(count, 'oferta', 'ofertas')} somando ${money(total)} — ${o.url}`
}

export const whatsappUrl = (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`

/** Aviso persistente quando o link inline não comporta o Pack inteiro; `null` se tudo entrou. */
export function truncationNote(included: number, total: number): string | null {
  return included < total ? `O link inclui as ${included} primeiras ofertas (limite de tamanho).` : null
}

export type PackLink = { sig: string; link: string; included: number }

/**
 * Resolve o link do Pack atual: reaproveita o já criado para a mesma assinatura do conteúdo,
 * senão tenta o link curto (KV) e cai no link inline. O aviso de truncamento é recalculado SEMPRE,
 * inclusive quando o link é reaproveitado.
 */
export async function resolvePackLink(o: {
  items: SharedPackPayload['items']
  sig: string
  cache: PackLink | null
  createShared: (items: SharedPackPayload['items']) => Promise<{ mode: 'kv' | 'inline' | 'd1'; url: string | null }>
  origin: string
}): Promise<{ link: PackLink; note: string | null; reused: boolean }> {
  const total = o.items.length
  if (o.cache && o.cache.sig === o.sig) return { link: o.cache, note: truncationNote(o.cache.included, total), reused: true }
  let url: string | null = null
  try {
    const r = await o.createShared(o.items)
    if (r.url && r.mode !== 'inline') url = r.url
  } catch {
    /* cai no link inline */
  }
  let included = total
  if (!url) {
    const enc = await encodeInline(o.items)
    url = packOrigin(o.origin) + '/' + enc.hash
    included = enc.included
  }
  return { link: { sig: o.sig, link: url, included }, note: truncationNote(included, total), reused: false }
}

type ResolvedLink = Awaited<ReturnType<typeof resolvePackLink>>

/**
 * Resolvedor de link do Pack com cache e promessa em andamento: Compartilhar e WhatsApp acionados em sequência
 * rápida para o MESMO Pack compartilham uma única criação (uma gravação, um link).
 */
export function createPackLinkResolver(deps: {
  createShared: Parameters<typeof resolvePackLink>[0]['createShared']
  origin: () => string
}) {
  let cache: PackLink | null = null
  let pending: { sig: string; promise: Promise<ResolvedLink> } | null = null
  return {
    resolve(items: SharedPackPayload['items'], sig: string): Promise<ResolvedLink> {
      if (pending?.sig === sig) return pending.promise
      const promise: Promise<ResolvedLink> = resolvePackLink({ items, sig, cache, createShared: deps.createShared, origin: deps.origin() })
        .then((r) => {
          if (pending?.promise === promise) cache = r.link
          return r
        })
        .finally(() => {
          if (pending?.promise === promise) pending = null
        })
      pending = { sig, promise }
      return promise
    },
  }
}

/** Entrada (aviso, href…) só vale enquanto a assinatura do Pack for a mesma em que foi criada. */
export const forSig = <T extends { sig: string }>(entry: T | null, sig: string): T | null => (entry && entry.sig === sig ? entry : null)
