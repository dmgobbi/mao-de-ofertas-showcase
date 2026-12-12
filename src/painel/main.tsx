import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import PainelApp from './PainelApp'

createRoot(document.getElementById('root')!).render(<StrictMode><PainelApp /></StrictMode>)
