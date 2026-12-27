import { useEffect, useMemo, useRef, useState } from 'react'
import Layout from '@/components/Layout'
import KlinePane from '@/components/KlinePane'
import ReplayToolbar from '@/components/ReplayToolbar'
import ReviewDateModal from '@/components/ReviewDateModal'
import ReviewMarkerEditor, { type ReviewMarkerEditorTarget } from '@/components/ReviewMarkerEditor'
import type { LocalMarker } from '@/components/SessionMarkerOverlay'
import { ReplayProvider } from '@/context/ReplayContext'
import { SYMBOLS, type Symbol, type Timeframe } from '@/services/klineApi'
import type { MarkerDirection, MarkerTags } from '@/lib/markerTags'

const SYMBOL_STORAGE_KEY = 'azutrading_review_symbol'
const TIMEFRAME_STORAGE_KEY = 'azutrading_review_timeframe'
const SHOW_MARKERS_STORAGE_KEY = 'azutrading_review_show_markers'

function ReviewPage() {
  const [symbol, setSymbol] = useState<Symbol>(() => {
    const stored = localStorage.getItem(SYMBOL_STORAGE_KEY)
    return stored && SYMBOLS.includes(stored as Symbol) ? (stored as Symbol) : 'NQ'
  })
  const [timeframe, setTimeframe] = useState<Timeframe>(() => {
    const stored = localStorage.getItem(TIMEFRAME_STORAGE_KEY)
    return (stored as Timeframe) || '15m'
  })
  const [dateModalOpen, setDateModalOpen] = useState(false)
  const [focusDate, setFocusDate] = useState<number | null>(null)
  const dateDropdownRef = useRef<HTMLDivElement>(null)
  const [showMarkers, setShowMarkers] = useState(() => localStorage.getItem(SHOW_MARKERS_STORAGE_KEY) !== 'false')

  // In-memory markers only: never written to a database or localStorage,
  // so refreshing the page clears them.
  const [markers, setMarkers] = useState<LocalMarker[]>([])
  const [editorTarget, setEditorTarget] = useState<ReviewMarkerEditorTarget | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const [draftDirection, setDraftDirection] = useState<MarkerDirection>('long')
  const editorOpenRef = useRef(false)
  editorOpenRef.current = editorTarget !== null

  const visibleMarkers = useMemo(() => markers.filter((m) => m.symbol === symbol), [markers, symbol])

  const markerDraft = useMemo(
    () => (editorTarget?.mode === 'create' ? { time: editorTarget.time, price: editorTarget.price, direction: draftDirection } : null),
    [editorTarget, draftDirection],
  )

  useEffect(() => {
    if (!dateModalOpen) return
    function handleClickAway(e: MouseEvent) {
      if (dateDropdownRef.current && !dateDropdownRef.current.contains(e.target as Node)) setDateModalOpen(false)
    }
    document.addEventListener('mousedown', handleClickAway)
    return () => document.removeEventListener('mousedown', handleClickAway)
  }, [dateModalOpen])

  function changeSymbol(s: Symbol) {
    setSymbol(s)
    localStorage.setItem(SYMBOL_STORAGE_KEY, s)
  }

  function changeTimeframe(tf: Timeframe) {
    setTimeframe(tf)
    localStorage.setItem(TIMEFRAME_STORAGE_KEY, tf)
  }

  function changeShowMarkers(v: boolean) {
    setShowMarkers(v)
    localStorage.setItem(SHOW_MARKERS_STORAGE_KEY, String(v))
  }

  function handleBarClick(time: number, price: number) {
    if (editorOpenRef.current) {
      setEditorTarget(null)
      return
    }
    setEditorKey((k) => k + 1)
    setDraftDirection('long')
    setEditorTarget({ mode: 'create', time, price })
  }

  function handleMarkerClick(id: string) {
    const marker = markers.find((m) => m.id === id)
    if (!marker) return
    setEditorKey((k) => k + 1)
    setDraftDirection(marker.tags?.direction ?? 'long')
    setEditorTarget({
      mode: 'edit',
      time: marker.time,
      price: marker.price,
      markerId: marker.id,
      note: marker.note,
      tags: marker.tags,
    })
  }

  function handleCreateMarker(note: string, tags: MarkerTags) {
    if (!editorTarget || editorTarget.mode !== 'create') return
    const next: LocalMarker = {
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `m_${Date.now()}_${Math.random()}`,
      time: editorTarget.time,
      price: editorTarget.price,
      symbol,
      note,
      tags,
    }
    setMarkers((prev) => [...prev, next])
    setEditorTarget(null)
  }

  function handleUpdateMarker(markerId: string, note: string, tags: MarkerTags) {
    setMarkers((prev) => prev.map((m) => (m.id === markerId ? { ...m, note, tags } : m)))
    setEditorTarget(null)
  }

  function handleDeleteMarker(markerId: string) {
    setMarkers((prev) => prev.filter((m) => m.id !== markerId))
    setEditorTarget(null)
  }

  return (
    <Layout noPadding>
      <div className="flex h-[calc(100vh-24px)] w-full flex-col gap-3 text-neutral-100">
        <ReplayProvider symbol={symbol}>
          <div className="flex items-center justify-center">
            <div ref={dateDropdownRef} className="relative flex justify-center">
              <button
                onClick={() => setDateModalOpen((o) => !o)}
                title="Jump to Date"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors"
                style={
                  dateModalOpen
                    ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' }
                    : { backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }
                }
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="5" width="18" height="16" rx="2" />
                  <line x1="3" y1="9" x2="21" y2="9" />
                  <line x1="8" y1="3" x2="8" y2="7" />
                  <line x1="16" y1="3" x2="16" y2="7" />
                </svg>
              </button>
              {dateModalOpen && (
                <div className="absolute top-full left-1/2 z-50 mt-2 -translate-x-1/2">
                  <ReviewDateModal onClose={() => setDateModalOpen(false)} onPick={(key) => setFocusDate(key)} focusDate={focusDate} />
                </div>
              )}
            </div>
          </div>
          <div className="min-h-0 min-w-0 flex-1">
            <KlinePane
              symbol={symbol}
              onSymbolChange={changeSymbol}
              timeframe={timeframe}
              onTimeframeChange={changeTimeframe}
              sessionMarkers={visibleMarkers}
              showMarkers={showMarkers}
              onShowMarkersChange={changeShowMarkers}
              onBarClick={handleBarClick}
              onMarkerClick={handleMarkerClick}
              markerDraft={markerDraft}
            />
          </div>
          <div>
            <ReplayToolbar onOpenMarkerCalendar={() => setDateModalOpen(true)} />
          </div>
          {editorTarget && (
            <ReviewMarkerEditor
              key={editorKey}
              target={editorTarget}
              onClose={() => setEditorTarget(null)}
              onCreate={handleCreateMarker}
              onUpdate={handleUpdateMarker}
              onDelete={handleDeleteMarker}
              onDirectionChange={setDraftDirection}
            />
          )}
        </ReplayProvider>
      </div>
    </Layout>
  )
}

export default ReviewPage
