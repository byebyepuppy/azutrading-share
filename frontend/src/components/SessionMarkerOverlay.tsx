import { useCallback, useEffect, useRef, useState } from 'react'
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts'
import type { Symbol, Timeframe } from '@/services/klineApi'
import { alignToBarTime } from '@/lib/timeframe'
import { formatLocalTime } from '@/lib/time'
import { stripHtmlToText } from '@/lib/richText'
import type { MarkerDirection, MarkerTags, MarkerVerdict } from '@/lib/markerTags'

const DRAFT_ID = '__draft__'

// In-memory marker (not persisted to any database; cleared on page refresh).
export interface LocalMarker {
  id: string
  time: number
  price: number
  symbol: Symbol
  note: string
  tags: MarkerTags | null
}

const MARKER_COLOR = '#C9A668'
const MARKER_COLOR_INVALID = '#A1A1AA'
const MARKER_STROKE_COLOR = '#1A1A1A'
const MARKER_SIZE = 5
const MARKER_HEIGHT = Math.round(MARKER_SIZE * 1.732)

function markerTrianglePoints(x: number, y: number, direction: MarkerDirection): string {
  const dy = direction === 'short' ? -MARKER_HEIGHT : MARKER_HEIGHT
  return `${x},${y} ${x - MARKER_SIZE},${y + dy} ${x + MARKER_SIZE},${y + dy}`
}

function markerColor(verdict: MarkerVerdict | null): string {
  return verdict === 'conforming' ? MARKER_COLOR : MARKER_COLOR_INVALID
}

interface MarkerPosition {
  id: string
  x: number
  y: number
  verdict: MarkerVerdict | null
  direction: MarkerDirection
}

interface SessionMarkerOverlayProps {
  chart: IChartApi | null
  series: ISeriesApi<'Candlestick'> | null
  containerEl: HTMLDivElement | null
  markers: LocalMarker[]
  timeframe: Timeframe
  onMarkerClick?: (id: string) => void
  draft?: { time: number; price: number; direction: MarkerDirection } | null
}

export default function SessionMarkerOverlay({ chart, series, containerEl, markers, timeframe, onMarkerClick, draft }: SessionMarkerOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const [positions, setPositions] = useState<MarkerPosition[]>([])
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const recalculate = useCallback(() => {
    if (!chart || !series || timeframe === '1d' || (markers.length === 0 && !draft)) {
      setPositions([])
      return
    }
    const timeScale = chart.timeScale()
    const next: MarkerPosition[] = []
    for (const marker of markers) {
      const alignedTime = alignToBarTime(marker.time, timeframe) as UTCTimestamp
      const x = timeScale.timeToCoordinate(alignedTime)
      const y = series.priceToCoordinate(marker.price)
      if (x === null || y === null) continue
      next.push({
        id: marker.id,
        x,
        y,
        verdict: marker.tags?.verdict ?? null,
        direction: marker.tags?.direction ?? 'long',
      })
    }
    if (draft) {
      const x = timeScale.timeToCoordinate(alignToBarTime(draft.time, timeframe) as UTCTimestamp)
      const y = series.priceToCoordinate(draft.price)
      if (x !== null && y !== null) next.push({ id: DRAFT_ID, x, y, verdict: 'conforming', direction: draft.direction })
    }
    setPositions(next)
  }, [chart, series, markers, timeframe, draft])

  useEffect(() => {
    requestAnimationFrame(() => recalculate())
  }, [recalculate])

  useEffect(() => {
    if (!chart) return
    chart.timeScale().subscribeVisibleLogicalRangeChange(recalculate)
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(recalculate)
    }
  }, [chart, recalculate])

  if (markers.length === 0 && !draft) return null

  const hoveredPos = hoveredId !== null ? positions.find((p) => p.id === hoveredId) : null
  const hoveredMarker = hoveredId !== null ? markers.find((m) => m.id === hoveredId) : undefined

  return (
    <div ref={overlayRef} className="absolute inset-0" style={{ pointerEvents: 'none', zIndex: 10 }}>
      <svg className="absolute inset-0 h-full w-full" style={{ pointerEvents: 'none' }}>
        {positions.map((pos) => {
          const hovered = hoveredId === pos.id
          if (pos.id === DRAFT_ID) {
            return (
              <polygon
                key={pos.id}
                points={markerTrianglePoints(pos.x, pos.y, pos.direction)}
                fill={markerColor(pos.verdict)}
                stroke={MARKER_STROKE_COLOR}
                strokeWidth={1}
                opacity={0.4}
              />
            )
          }
          return (
            <polygon
              key={pos.id}
              points={markerTrianglePoints(pos.x, pos.y, pos.direction)}
              fill={markerColor(pos.verdict)}
              stroke={MARKER_STROKE_COLOR}
              strokeWidth={1}
              opacity={hovered ? 1 : 0.9}
              style={{ pointerEvents: 'auto', cursor: onMarkerClick ? 'pointer' : 'default' }}
              onMouseEnter={() => setHoveredId(pos.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => {
                setHoveredId(null)
                onMarkerClick?.(pos.id)
              }}
            />
          )
        })}
      </svg>

      {hoveredPos && hoveredMarker && (
        <div
          className="pointer-events-none absolute z-20 rounded-lg border px-3 py-2 font-mono text-xs"
          style={{
            left: Math.min(hoveredPos.x + 10, (containerEl?.clientWidth ?? 0) - 160),
            top: Math.max(hoveredPos.y - 70, 4),
            backgroundColor: '#202024',
            border: '1px solid #2A282E',
            color: '#e5e7eb',
            minWidth: 140,
          }}
        >
          <div>{formatLocalTime(hoveredMarker.time, 'datetime')}</div>
          <div>价格 {hoveredMarker.price.toFixed(2)}</div>
          {hoveredMarker.note && <div style={{ color: '#979799' }}>{stripHtmlToText(hoveredMarker.note, 60)}</div>}
        </div>
      )}
    </div>
  )
}
