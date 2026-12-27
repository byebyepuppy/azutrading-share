import { NavLink } from 'react-router-dom'
import { CHART_BG } from '@/lib/chartColors'

interface LayoutProps {
  children: React.ReactNode
  noPadding?: boolean
}

export default function Layout({ children, noPadding = false }: LayoutProps) {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors ${
      isActive ? 'text-[var(--color-brand)]' : 'text-neutral-500 hover:text-[var(--color-brand-light)]'
    }`

  return (
    <div className="flex min-h-screen p-3 gap-3" style={{ backgroundColor: '#141118' }}>
      <aside
        className="flex flex-col py-6 px-3 shrink-0 rounded-2xl sticky top-3"
        style={{ backgroundColor: CHART_BG, border: '1px solid #2A282E', width: '224px', height: 'calc(100vh - 24px)' }}
      >
        <div className="flex items-center px-1 mb-8">
          <span className="text-lg font-bold pl-3" style={{ color: 'var(--color-brand)' }}>
            AzuTrading
          </span>
        </div>

        <nav className="flex flex-col gap-1">
          <NavLink to="/review" className={navClass} title="Review">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v16.5a1.5 1.5 0 0 0 1.5 1.5h16.5M3.75 15l4.5-4.5 3 3 6-6" />
            </svg>
            <span>Review</span>
          </NavLink>

          <NavLink to="/backtest" className={navClass} title="Backtest">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" />
            </svg>
            <span>Backtest</span>
          </NavLink>
        </nav>
      </aside>

      <main className={`flex-1 overflow-auto ${noPadding ? '' : 'p-6'}`}>{children}</main>
    </div>
  )
}
