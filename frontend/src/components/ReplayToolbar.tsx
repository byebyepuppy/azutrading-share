import { useEffect, useRef, useState } from 'react'
import { SPEEDS, useReplay } from '@/context/ReplayContext'
import { TIMEFRAME_LABELS } from '@/lib/timeframe'
import { formatLocalTime } from '@/lib/time'
import { CHART_BG } from '@/lib/chartColors'

interface ReplayToolbarProps {
  onOpenMarkerCalendar?: () => void
}

function ReplayToolbar({ onOpenMarkerCalendar }: ReplayToolbarProps) {
  const {
    replayMode,
    selectingBar,
    playing,
    speed,
    displayTimeSec,
    playbackTimeframe,
    playbackTimeframeOptions,
    anyFutureLeft,
    allPanelsReady,
    toggleReplay,
    setSelectingBar,
    setSpeed,
    setPlaying,
    setPlaybackTimeframe,
    step,
  } = useReplay()
  const [speedDropdownOpen, setSpeedDropdownOpen] = useState(false)
  const speedDropdownRef = useRef<HTMLDivElement>(null)
  const [tfDropdownOpen, setTfDropdownOpen] = useState(false)
  const tfDropdownRef = useRef<HTMLDivElement>(null)
  const canStep = anyFutureLeft && allPanelsReady && playbackTimeframe !== null

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (speedDropdownRef.current && !speedDropdownRef.current.contains(e.target as Node)) {
        setSpeedDropdownOpen(false)
      }
      if (tfDropdownRef.current && !tfDropdownRef.current.contains(e.target as Node)) {
        setTfDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center rounded-2xl border border-gray-800 px-4 py-3" style={{ backgroundColor: CHART_BG }}>
      <div className="flex justify-start">
        <button
          onClick={toggleReplay}
          disabled={!replayMode && !allPanelsReady}
          className="flex h-7 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors"
          style={
            replayMode
              ? { backgroundColor: 'var(--color-brand)', color: '#ffffff', cursor: 'pointer' }
              : {
                  backgroundColor: '#202024',
                  color: allPanelsReady ? '#979799' : '#52525b',
                  border: '2px solid #2A282E',
                  opacity: allPanelsReady ? 1 : 0.5,
                  cursor: allPanelsReady ? 'pointer' : 'not-allowed',
                }
          }
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <polygon points="11,6 11,18 2,12" />
            <polygon points="22,6 22,18 13,12" />
          </svg>
          REPLAY
        </button>
      </div>
      <div className="flex items-center justify-center gap-3">
        {replayMode && (
          <>
            <button
              onClick={() => setSelectingBar(!selectingBar)}
              title="Select Bar"
              className="flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors"
              style={
                selectingBar
                  ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' }
                  : { backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }
              }
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="7" y1="2" x2="7" y2="22" />
                <polyline points="20,7 11,12 20,17" />
              </svg>
              Select Bar
            </button>

            <div className="h-4 w-px" style={{ backgroundColor: '#2A282E' }} />

            <button
              onClick={() => setPlaying(!playing)}
              disabled={!canStep}
              className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors"
              style={{
                backgroundColor: '#202024',
                color: !canStep ? '#52525b' : '#ffffff',
                border: '2px solid #2A282E',
                opacity: !canStep ? 0.5 : 1,
                cursor: !canStep ? 'not-allowed' : 'pointer',
              }}
            >
              {playing ? (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="5" y="4" width="5" height="16" />
                  <rect x="14" y="4" width="5" height="16" />
                </svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="6,4 20,12 6,20" />
                </svg>
              )}
            </button>

            <button
              onClick={step}
              disabled={!canStep}
              className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors"
              style={{
                backgroundColor: '#202024',
                color: !canStep ? '#52525b' : '#ffffff',
                border: '2px solid #2A282E',
                opacity: !canStep ? 0.5 : 1,
                cursor: !canStep ? 'not-allowed' : 'pointer',
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="4,4 15,12 4,20" />
                <rect x="17" y="4" width="3" height="16" />
              </svg>
            </button>

            {playbackTimeframeOptions.length > 1 && (
              <>
                <div className="h-4 w-px" style={{ backgroundColor: '#2A282E' }} />
                <div ref={tfDropdownRef} className="relative">
                  <button
                    onClick={() => setTfDropdownOpen((o) => !o)}
                    className="flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors"
                    style={{ backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }}
                  >
                    {playbackTimeframe !== null ? TIMEFRAME_LABELS[playbackTimeframe] : '—'}
                    <svg
                      width="9"
                      height="9"
                      viewBox="0 0 6 6"
                      style={{ transform: tfDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}
                    >
                      <polygon points="0,0 6,0 3,5" fill="#979799" />
                    </svg>
                  </button>
                  {tfDropdownOpen && (
                    <div
                      className="absolute bottom-full left-0 z-50 mb-1 min-w-[64px] overflow-hidden rounded-xl"
                      style={{ backgroundColor: '#202024', border: '1px solid #2A282E' }}
                    >
                      {playbackTimeframeOptions.map((tf) => (
                        <div
                          key={tf}
                          className="cursor-pointer px-4 py-2 text-sm"
                          style={{ color: tf === playbackTimeframe ? '#ffffff' : '#979799' }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.backgroundColor = '#2A282E'
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.backgroundColor = 'transparent'
                          }}
                          onClick={() => {
                            setPlaybackTimeframe(tf)
                            setTfDropdownOpen(false)
                          }}
                        >
                          {TIMEFRAME_LABELS[tf]}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            <div ref={speedDropdownRef} className="relative">
              <button
                onClick={() => setSpeedDropdownOpen((o) => !o)}
                className="flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors"
                style={{ backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }}
              >
                {speed}x
                <svg
                  width="9"
                  height="9"
                  viewBox="0 0 6 6"
                  style={{ transform: speedDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.15s' }}
                >
                  <polygon points="0,0 6,0 3,5" fill="#979799" />
                </svg>
              </button>
              {speedDropdownOpen && (
                <div
                  className="absolute bottom-full left-0 z-50 mb-1 min-w-[64px] overflow-hidden rounded-xl"
                  style={{ backgroundColor: '#202024', border: '1px solid #2A282E' }}
                >
                  {SPEEDS.map((s) => (
                    <div
                      key={s}
                      className="cursor-pointer whitespace-nowrap px-4 py-2 text-sm"
                      style={{ color: s === speed ? '#ffffff' : '#979799' }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = '#2A282E'
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'transparent'
                      }}
                      onClick={() => {
                        setSpeed(s)
                        setSpeedDropdownOpen(false)
                      }}
                    >
                      {s}x
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <div className="flex items-center justify-end gap-3">
        {replayMode && displayTimeSec !== null && (
          <span
            onClick={() => onOpenMarkerCalendar?.()}
            title="Jump to Date"
            className="cursor-pointer rounded px-1 font-mono text-xs transition-colors hover:bg-white/10"
            style={{ color: '#e5e7eb' }}
          >
            {formatLocalTime(displayTimeSec, 'datetime')}
          </span>
        )}
      </div>
    </div>
  )
}

export default ReplayToolbar
