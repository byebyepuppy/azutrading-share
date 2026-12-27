import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import ReviewPage from '@/pages/ReviewPage'
import BacktestPage from '@/pages/BacktestPage'

function App() {
  return (
    <BrowserRouter basename="/azutrading">
      <Routes>
        <Route path="/" element={<Navigate to="/review" replace />} />
        <Route path="/review" element={<ReviewPage />} />
        <Route path="/backtest" element={<BacktestPage />} />
        <Route path="*" element={<Navigate to="/review" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
