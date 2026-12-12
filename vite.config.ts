import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { IncomingMessage } from 'node:http'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/** Lê .dev.vars (formato KEY=VALUE) — as mesmas variáveis que o Cloudflare usaria. */
function readDevVars(): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    for (const line of readFileSync('.dev.vars', 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
      if (m && !line.trim().startsWith('#') && m[2]) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  } catch {
    /* sem .dev.vars: tudo opcional */
  }
  return out
}

/**
 * `npm run dev` sem Wrangler: roda o MESMO roteador de /server dentro do Vite,
 * com cache em memória (sem KV / Workers AI). O proxy para a Pelando é sempre server-side.
 */
function apiDevServer(): Plugin {
  return {
    name: 'mao-api-dev',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        try {
          const { handleApi } = (await server.ssrLoadModule('/server/router.ts')) as typeof import('./server/router')
          const chunks: Buffer[] = []
          for await (const c of req) chunks.push(c as Buffer)
          const body = chunks.length ? Buffer.concat(chunks) : undefined
          const origin = `http://${req.headers.host ?? 'localhost:5173'}`
          const headers = new Headers()
          if (req.headers['content-type']) headers.set('content-type', String(req.headers['content-type']))
          if (req.headers.cookie) headers.set('cookie', String(req.headers.cookie))
          const request = new Request(origin + req.url, {
            method: req.method,
            headers,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
          })
          const response = await handleApi(request, readDevVars() as never, {})
          res.statusCode = response.status
          response.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (e) {
          server.config.logger.error(String(e))
          res.statusCode = 500
          res.end(JSON.stringify({ error: 'Falha interna no servidor de desenvolvimento.' }))
        }
      })
    },
  }
}

/** Gera dist/sobre.html, privacidade.html, termos.html e dados.html (HTTP 200 com o texto real, não o HTML da Home). */
function legalPages(): Plugin {
  let outDir = 'dist'
  return {
    name: 'mao-legal-pages',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      const { renderLegalHtml, legalFileName } = await import('./scripts/legalPages')
      const { ROUTED_LEGAL_KEYS, LEGAL_PAGES } = await import('./src/content/legal')
      const index = readFileSync(join(outDir, 'index.html'), 'utf8')
      // Moldura do app para /p/* e /pack/* (ver public/_redirects): com public/404.html, o Pages não cai mais em /index.html sozinho.
      writeFileSync(join(outDir, 'spa.html'), index)
      for (const key of ROUTED_LEGAL_KEYS) writeFileSync(join(outDir, legalFileName(LEGAL_PAGES[key])), renderLegalHtml(index, LEGAL_PAGES[key]))
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), apiDevServer(), legalPages()],
  build: { rollupOptions: { input: { main: resolve(process.cwd(), 'index.html'), painel: resolve(process.cwd(), 'painel.html') } } },
  server: { port: 5173 },
})
