/**
 * Abre uma aba cujo destino só fica pronto depois de um `await` sem tropeçar no bloqueador de pop-ups:
 * a aba em branco nasce de forma SÍNCRONA dentro do gesto do usuário e recebe o endereço depois.
 *
 * - `opened`  → aba aberta e navegada;
 * - `blocked` → o navegador bloqueou a aba; o chamador deve oferecer um link explícito (o destino já foi resolvido);
 * - `failed`  → não havia destino (a aba em branco, se existir, é fechada).
 */
export type OpenResult = 'opened' | 'blocked' | 'failed'

type TabLike = { opener: unknown; closed?: boolean; close(): void; location: { href: string } }
type WinLike = { open(url?: string, target?: string, features?: string): TabLike | null }

export async function openWhenReady(resolve: () => Promise<string | null>, win: WinLike = window as unknown as WinLike): Promise<OpenResult> {
  // IMPORTANTE: nenhuma operação assíncrona antes desta linha.
  const tab = win.open('', '_blank')
  if (tab) {
    try {
      tab.opener = null // equivalente ao rel="noopener": a nova aba não alcança esta janela
    } catch {
      /* alguns navegadores bloqueiam a escrita */
    }
  }
  let url: string | null = null
  try {
    url = await resolve()
  } catch {
    url = null
  }
  if (!url) {
    tab?.close()
    return 'failed'
  }
  if (!tab || tab.closed) return 'blocked'
  tab.location.href = url
  return 'opened'
}
