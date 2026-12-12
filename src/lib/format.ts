import type { PublicDeal } from '../../shared/types'

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const money = (n: number) => brl.format(n).replace(/ /g, ' ')

export const temp = (n: number) => n.toLocaleString('pt-BR')

/** Economia real: preço original comprovado, ou o valor fixo do cupom quando não há “de”. */
export const savedOf = (d: Pick<PublicDeal, 'price' | 'originalPrice' | 'couponDiscountAmount'>): number => {
  if (d.originalPrice && d.originalPrice > d.price) return d.originalPrice - d.price
  const amount = d.couponDiscountAmount ?? 0
  return amount > 0 ? amount : 0
}

const hhmm = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
export const timeBR = (iso: string) => hhmm.format(new Date(iso))

export function ago(iso?: string | null): string | null {
  if (!iso) return null
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (!Number.isFinite(s) || s < 0) return null
  if (s < 90) return 'há instantes'
  if (s < 3600) return `há ${Math.round(s / 60)} min`
  if (s < 86400) return `há ${Math.round(s / 3600)} h`
  const d = Math.round(s / 86400)
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
