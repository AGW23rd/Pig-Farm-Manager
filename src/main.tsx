import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import PigFarmApp from './PigFarmApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PigFarmApp />
  </StrictMode>,
)

// Keeps the app opening without a signal, once it has been opened online.
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js').catch(() => undefined)
