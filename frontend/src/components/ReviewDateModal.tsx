import { useEffect, useState } from 'react'
import { useReplay } from '@/context/ReplayContext'
import { useJumpToReviewDate } from '@/hooks/useJumpToReviewDate'

// Trimmed-down date-jump calendar for ReviewPage - same month-grid as
// ChartPage's MarkerCalendarModal (available trade dates lit up, click to
// jump replay there), but without any of its marker-list/count features
// (Review has no marker annotation yet). Rendered as a dropdown panel
// anchored under the header's calendar button (see ReviewPage.tsx) rather
// than a centered modal - the parent owns the open/close + outside-click
// dismissal, this is just the panel content.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

export type DayStats = Map<number, { pnl: number; count: number }>

const fmtPnl = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(0)}`

export default function ReviewDateModal({
  onClose,
  onPick,
  focusDate,
  dayStats,
}: {
  onClose: () => void
  // Called with the YYYYMMDD key the user picked, so the parent can
  // remember it as the next `focusDate`.
  onPick?: (key: number) => void
  // Day to open on and highlight (the deep-linked / last-picked day).
  // Without it, falls back to the replay's selectedDate - which is the day
  // *after* the reviewed one (see useJumpToReviewDate), so it's not
  // highlighted.
  focusDate?: number | null
  // Per-day net P&L + trade count for the deep-linked account, shown in
  // each cell when given.
  dayStats?: DayStats
}) {
  const { availableDates, selectedDate } = useReplay()
  const jumpToReviewDate = useJumpToReviewDate()
  const today = new Date()
  const anchor = focusDate ?? selectedDate
  const [viewYear, setViewYear] = useState(anchor !== null ? Math.floor(anchor / 10000) : today.getFullYear())
  const [viewMonth, setViewMonth] = useState(anchor !== null ? Math.floor((anchor % 10000) / 100) - 1 : today.getMonth())

  useEffect(() => {
    if (anchor === null) return
    setViewYear(Math.floor(anchor / 10000))
    setViewMonth(Math.floor((anchor % 10000) / 100) - 1)
  }, [anchor])

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const firstDow = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7

  function prevMonth() {
    if (viewMonth === 0) {
      setViewMonth(11)
      setViewYear((y) => y - 1)
    } else setViewMonth((m) => m - 1)
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewMonth(0)
      setViewYear((y) => y + 1)
    } else setViewMonth((m) => m + 1)
  }

  function selectDay(day: number) {
    const key = viewYear * 10000 + (viewMonth + 1) * 100 + day
    jumpToReviewDate(key)
    onPick?.(key)
    onClose()
  }

  return (
    <div className={`${dayStats ? 'w-[26rem]' : 'w-72'} rounded-2xl p-4`} style={{ backgroundColor: '#202024', border: '1px solid #2A282E' }}>
      <p className="mb-4 text-sm font-bold text-white">Jump to Date</p>
      <div className="mb-3 flex items-center justify-between">
        <button onClick={prevMonth} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-gray-400 hover:bg-white/10 hover:text-white">
          ‹
        </button>
        <span className="text-sm font-medium text-white">
          {MONTHS[viewMonth]} {viewYear}
        </span>
        <button onClick={nextMonth} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-gray-400 hover:bg-white/10 hover:text-white">
          ›
        </button>
      </div>
      <div className="mb-1 grid grid-cols-7">
        {DAYS.map((d) => (
          <div key={d} className="py-1 text-center text-xs text-gray-600">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array(firstDow)
          .fill(null)
          .map((_, i) => <div key={`e${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
          const key = viewYear * 10000 + (viewMonth + 1) * 100 + day
          const isToday = today.getFullYear() === viewYear && today.getMonth() === viewMonth && today.getDate() === day
          const disabled = !availableDates.has(key)
          const isFocus = focusDate === key
          const stats = dayStats?.get(key)
          return (
            <button
              key={day}
              onClick={() => selectDay(day)}
              disabled={disabled}
              className="relative flex items-center justify-center rounded-lg transition-colors"
              style={{
                height: dayStats ? 52 : 36,
                backgroundColor: 'transparent',
                border: isFocus ? '1px solid var(--color-brand)' : '1px solid #2A282E',
                color: disabled ? '#52525b' : isToday ? 'var(--color-brand-light)' : '#d1d5db',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.5 : 1,
              }}
              onMouseEnter={(e) => {
                if (!disabled) e.currentTarget.style.backgroundColor = '#2A282E'
              }}
              onMouseLeave={(e) => {
                if (!disabled) e.currentTarget.style.backgroundColor = 'transparent'
              }}
            >
              {dayStats ? (
                <div className="flex flex-col items-center leading-tight">
                  <span className="text-xs">{day}</span>
                  {stats && (
                    <>
                      <span className="text-[11px] font-medium" style={{ color: stats.pnl >= 0 ? '#22c55e' : '#ef4444' }}>
                        {fmtPnl(stats.pnl)}
                      </span>
                      <span className="text-[10px] text-gray-500">{stats.count}t</span>
                    </>
                  )}
                </div>
              ) : (
                <span className="text-sm">{day}</span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
