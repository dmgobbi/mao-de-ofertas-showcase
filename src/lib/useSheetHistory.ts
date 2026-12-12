import { useCallback, useEffect, useRef } from 'react'

type SheetState = { mdoSheet?: string }

/**
 * Folha com histórico do navegador: abrir faz pushState; Voltar, X, Esc e toque fora fecham
 * e devolvem a mesma tela (a carta não some). Devolve um `close` estável.
 */
export function useSheetHistory(open: boolean, onClose: () => void, key: string) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const pushed = useRef(false)

  useEffect(() => {
    if (!open) return
    history.pushState({ ...(history.state as SheetState | null), mdoSheet: key }, '')
    pushed.current = true
    const onPop = () => {
      pushed.current = false
      closeRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      // Fechou por outro caminho (ex.: a carta saiu): não deixa a entrada da folha no histórico.
      if (pushed.current && (history.state as SheetState | null)?.mdoSheet === key) {
        pushed.current = false
        history.back()
      }
    }
  }, [open, key])

  return useCallback(() => {
    if (pushed.current && (history.state as SheetState | null)?.mdoSheet === key) history.back()
    else closeRef.current()
  }, [key])
}
