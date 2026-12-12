/**
 * Atalhos de teclado globais: quando ←/→ valem para a tela de baixo?
 * Não valem enquanto se digita, com modificadores, com folha/diálogo modal ou o menu ⋯ abertos.
 */
export function arrowKeysBlocked(e: Pick<KeyboardEvent, 'target' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'defaultPrevented'>, root: ParentNode = document): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return true
  const t = e.target
  if (t instanceof Element && t.closest('input, textarea, select, [contenteditable]')) return true
  return !!root.querySelector('[role="dialog"][aria-modal="true"], button[aria-label="Mais opções"][aria-expanded="true"]')
}
