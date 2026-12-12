import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'

type ClarityFn = ((...args: unknown[]) => void) & { q?: unknown[] }

async function loadClarity() {
  try {
    const response = await fetch('/api/config')
    const config: { clarityId?: unknown } | null = response.ok ? await response.json() : null
    const id = typeof config?.clarityId === 'string' && /^[A-Za-z0-9]{5,32}$/.test(config.clarityId) ? config.clarityId : null
    if (!id || document.querySelector('script[data-mdo-clarity]')) return

    // Stub oficial: o tag do Clarity espera window.clarity (fila) já existir.
    const w = window as typeof window & { clarity?: ClarityFn }
    if (!w.clarity) {
      const clarity: ClarityFn = (...args) => {
        ;(clarity.q ||= []).push(args)
      }
      w.clarity = clarity
    }

    const script = document.createElement('script')
    script.dataset.mdoClarity = 'true'
    script.async = true
    script.src = `https://www.clarity.ms/tag/${id}`
    script.onerror = () => {}
    document.head.appendChild(script)
  } catch {
    // Analytics é opcional: falhas não podem afetar a inicialização do app.
  }
}

void loadClarity()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
