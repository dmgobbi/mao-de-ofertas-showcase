import type { View } from './nav'

export type TabView = Exclude<View, 'shared'>

/**
 * Evita a corrida Descobrir → Carrinho: `history.go(-depth)` é assíncrono.
 * Enquanto a volta para a home está no ar, o próximo clique de aba fica na fila
 * e só é aplicado quando o `popstate` assentar.
 */
export function createTabQueue() {
  let inflight = false
  let queued: TabView | null = null

  return {
    /** true se este clique deve chamar history.go (voltar para Descobrir). */
    beginHome(depth: number): boolean {
      if (depth <= 0) {
        inflight = false
        queued = null
        return false
      }
      if (inflight) {
        queued = 'home'
        return false
      }
      inflight = true
      queued = null
      return true
    },
    /** Destino a aplicar agora, ou null se a navegação deve esperar o popstate. */
    request(v: Exclude<TabView, 'home'>): TabView | null {
      if (inflight) {
        queued = v
        return null
      }
      queued = null
      return v
    },
    /** Chamado no popstate: devolve um destino enfileirado, se houver. */
    settle(): TabView | null {
      inflight = false
      const next = queued
      queued = null
      return next
    },
    pending(): boolean {
      return inflight
    },
    queued(): TabView | null {
      return queued
    },
  }
}
