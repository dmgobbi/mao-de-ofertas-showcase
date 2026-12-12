import { mergeCarts } from '../../../shared/cartMerge'
import type { PackItem } from '../../../shared/types'
import type { Env } from '../../env'
import { sanitizePack } from '../../pack'
import { CART_MAX_BYTES, CART_MAX_ITEMS, json } from './http'
import { getAuthUser } from './session'

export function sanitizeCart(raw: unknown, env: Env): PackItem[] {
  if (!Array.isArray(raw)) return []
  const out: PackItem[] = []
  for (const it of raw.slice(0, CART_MAX_ITEMS)) {
    const one = sanitizePack({ items: [{ deal: (it as { deal?: unknown })?.deal, qty: (it as { qty?: unknown })?.qty }] }, env, { maxItems: 1 })
    if (!one) continue
    const at = (it as { at?: unknown }).at
    out.push({ deal: one.items[0].deal, qty: one.items[0].qty, bought: (it as { bought?: unknown }).bought === true, at: typeof at === 'number' && Number.isFinite(at) ? at : Date.now() })
  }
  return out
}

export async function loadCart(env: Env, userId: string): Promise<{ items: PackItem[]; updatedAt: number | null }> {
  const row = await env.DB!.prepare('SELECT items_json, updated_at FROM user_carts WHERE user_id = ?').bind(userId).first<{ items_json: string; updated_at: number }>()
  if (!row) return { items: [], updatedAt: null }
  try {
    return { items: sanitizeCart(JSON.parse(row.items_json), env), updatedAt: row.updated_at }
  } catch {
    return { items: [], updatedAt: row.updated_at }
  }
}

export async function cartRoute(request: Request, env: Env): Promise<Response> {
  const user = await getAuthUser(env, request)
  if (!user) return json({ error: 'login_required', message: 'Entre na sua conta para sincronizar a sua mão.' }, 401)
  if (request.method === 'GET') return json(await loadCart(env, user.id))
  if (request.method !== 'PUT') return json({ error: 'método não permitido' }, 405)
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > CART_MAX_BYTES) return json({ error: 'mão grande demais' }, 413)
  let body: { items?: unknown; merge?: unknown }
  try {
    body = JSON.parse(text)
  } catch {
    return json({ error: 'JSON inválido' }, 400)
  }
  let items = sanitizeCart(body.items, env)
  // Ao entrar, o aparelho manda o carrinho local com `merge`: une com o da conta em vez de substituir.
  if (body.merge === true) items = mergeCarts((await loadCart(env, user.id)).items, items).slice(0, CART_MAX_ITEMS)
  const now = Date.now()
  await env.DB!
    .prepare('INSERT INTO user_carts (user_id, items_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET items_json = excluded.items_json, updated_at = excluded.updated_at')
    .bind(user.id, JSON.stringify(items), now)
    .run()
  return json({ items, updatedAt: now })
}
