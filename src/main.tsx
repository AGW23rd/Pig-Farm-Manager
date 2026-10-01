import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import PigFarmApp from './PigFarmApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PigFarmApp />
  </StrictMode>,
)
