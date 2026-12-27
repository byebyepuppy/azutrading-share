import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

if (!window.location.pathname.startsWith('/azutrading')) {
  window.location.replace('/azutrading')
}

createRoot(document.getElementById('root')!).render(<App />)
