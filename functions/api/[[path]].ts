import { handleApi } from '../../server/router'
import { withEdgeResponseCache } from '../../server/edgeResponseCache'
import type { Env, KVLike } from '../../server/env'

type PagesKV = KVLike & { get(keys: string[]): Promise<Map<string, string | null>> }
type PagesEnv = Omit<Env, 'KV'> & { KV?: PagesKV }

/** Adaptador fino: toda a lógica vive em /server (agnóstica de runtime). Atende todo /api/*, inclusive o /api/go/:id (#52). */
export const onRequest = (ctx: { request: Request; env: PagesEnv; waitUntil: (p: Promise<unknown>) => void }) => {
  const kv = ctx.env.KV
  const env: Env = kv ? {
    ...ctx.env,
    KV: { get: (key) => kv.get(key), put: (key, value, opts) => kv.put(key, value, opts), getMany: (keys) => kv.get(keys) },
  } : ctx.env
  const waitUntil = ctx.waitUntil.bind(ctx)
  return withEdgeResponseCache(ctx.request, waitUntil, () => handleApi(ctx.request, env, { waitUntil }), undefined)
}
