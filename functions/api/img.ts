import { handleImageProxy } from '../../server/imageProxy'
import type { ImageProxyCache } from '../../server/imageProxy'

export const onRequest = (ctx: {
  request: Request
  waitUntil: (promise: Promise<unknown>) => void
}) => handleImageProxy(ctx.request, {
  fetch,
  cache: (caches as unknown as { default: ImageProxyCache }).default,
  waitUntil: ctx.waitUntil.bind(ctx),
})
