export type View = 'home' | 'deck' | 'pack' | 'shared' | 'legal'

/** Cada carregamento de página tem seu id; entradas de histórico de antes de um reload não são “nossas”. */
export const newSessionId = () => Math.random().toString(36).slice(2, 10)

type NavState = { v?: View; sid?: string; depth?: number } | null | undefined

/** A entrada atual do histórico foi criada por ESTA sessão da página? */
export const ownsEntry = (state: unknown, sid: string): boolean => (state as NavState)?.sid === sid

/** Tela para uma entrada de histórico; entradas antigas (pós-reload, sem deck/pack em memória) caem na home. */
export function viewFromHistory(state: unknown, sid: string): View {
  const s = state as NavState
  return s && s.sid === sid && (s.v === 'deck' || s.v === 'pack' || s.v === 'legal') ? s.v : 'home'
}

/** A barra inferior (Descobrir · Mesa · Carrinho) fica reservada em todas as telas do app, menos na lista compartilhada. */
export const dockVisibleIn = (view: View): boolean => view !== 'shared'

/** Quantas entradas de histórico desta sessão existem acima da entrada inicial (Descobrir); 0 se a atual não é nossa. */
export const depthOf = (state: unknown, sid: string): number => {
  const s = state as NavState
  return s && s.sid === sid ? Math.max(1, s.depth ?? 1) : 0
}

/** Estado de uma NOVA entrada empilhada sobre a atual. */
export const pushedState = (v: View, state: unknown, sid: string): { v: View; sid: string; depth: number } => ({ v, sid, depth: depthOf(state, sid) + 1 })

/** Estado ao TROCAR de aba na entrada atual (substitui, sem empilhar): mantém a profundidade. */
export const replacedState = (v: View, state: unknown, sid: string): { v: View; sid: string; depth: number } => ({ v, sid, depth: Math.max(1, depthOf(state, sid)) })
