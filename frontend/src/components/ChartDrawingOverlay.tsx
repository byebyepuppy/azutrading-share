import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { IChartApi, ISeriesApi, Logical, UTCTimestamp } from 'lightweight-charts'

export type DrawingTool = 'none' | 'rect' | 'arrow'

interface RectShape {
  id: string
  kind: 'rect'
  t1: UTCTimestamp
  p1: number
  t2: UTCTimestamp
  p2: number
}
interface ArrowShape {
  id: string
  kind: 'arrow'
  t1: UTCTimestamp
  p1: number
  t2: UTCTimestamp
  p2: number
}
type Shape = RectShape | ArrowShape
type ShapePatch = Partial<Pick<Shape, 't1' | 'p1' | 't2' | 'p2'>>

// Screen-space projection of a Shape for the current viewport - purely
// derived, recomputed every animation frame from `shapesRef` (see the RAF
// loop below). Never written to from anywhere else, so it can't go stale
// or drift out of sync with the shapes it's projecting.
interface ShapePoint {
  id: string
  kind: 'rect' | 'arrow'
  x1: number
  y1: number
  x2: number
  y2: number
}

const RECT_COLOR = '#A78BFA'
const ARROW_COLOR = '#F59E0B'
const HOVER_WIDTH_BONUS = 1
const ARROW_HEAD_LEN = 10
const ARROW_HEAD_SPREAD = Math.PI / 7
const HANDLE_RADIUS = 5.5
// Below this, a mousedown+mouseup on a shape's body/handle counts as a
// click (delete, for a body; discard, for a handle drawing a brand-new
// shape) rather than a real drag.
const DRAG_THRESHOLD_PX = 3
const HOVER_LEAVE_DELAY_MS = 200
// Same values ShowFillOverlay.tsx's alignToTimeframe uses - duplicated per
// this codebase's per-file small-lookup convention rather than imported.
const BAR_INTERVAL_SECONDS: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 }

// `coordinateToTime`/`timeToCoordinate` do a direct lookup into the chart's
// loaded bar array and return null for any pixel outside it - so dragging a
// shape past the edge of the loaded candle range would otherwise just stop
// dead. `coordinateToLogical`/`logicalToCoordinate` (same ITimeScaleApi) are
// a pure, unbounded affine pixel<->bar-index transform with no such limit.
// These two helpers fall back to that unbounded transform - anchored
// against one real on-screen resolvable point and extrapolated using the
// timeframe's fixed bar duration - only once the direct lookup fails, so
// drawing isn't confined to wherever a candle happens to exist.
function resolveReference(chart: IChartApi, containerWidth: number): { logical: Logical; time: UTCTimestamp } | null {
  for (const frac of [0.5, 0.25, 0.75, 0.1, 0.9]) {
    const x = containerWidth * frac
    const time = chart.timeScale().coordinateToTime(x)
    const logical = chart.timeScale().coordinateToLogical(x)
    if (time !== null && logical !== null) return { logical, time: time as UTCTimestamp }
  }
  return null
}
function pixelToTime(chart: IChartApi, x: number, containerWidth: number, intervalSeconds: number): UTCTimestamp | null {
  const direct = chart.timeScale().coordinateToTime(x)
  if (direct !== null) return direct as UTCTimestamp
  const logical = chart.timeScale().coordinateToLogical(x)
  if (logical === null) return null
  const ref = resolveReference(chart, containerWidth)
  if (!ref) return null
  return (Number(ref.time) + (logical - ref.logical) * intervalSeconds) as UTCTimestamp
}
function timeToPixel(chart: IChartApi, time: UTCTimestamp, containerWidth: number, intervalSeconds: number): number | null {
  const direct = chart.timeScale().timeToCoordinate(time)
  if (direct !== null) return direct
  const ref = resolveReference(chart, containerWidth)
  if (!ref) return null
  const logical = (ref.logical + (Number(time) - Number(ref.time)) / intervalSeconds) as Logical
  return chart.timeScale().logicalToCoordinate(logical)
}

// localStorage only (no backend) - survives a page refresh but, like every
// other per-pane/per-symbol key in this file's sibling components, is keyed
// by paneId+symbol so the main chart and 副图 sub-chart never clobber each
// other's shapes.
// `namespace` separates pages: 'trading' (default, the Trading page's live
// chart - kept as-is so existing saved drawings still load) vs
// `chart_<sessionId>` for the Chart page, so each replay session has its own
// drawings.
function drawingsStorageKey(namespace: string, paneId: string, symbol: string): string {
  return `azutrading_${namespace}_drawings_${paneId}_${symbol}`
}
function loadShapes(namespace: string, paneId: string, symbol: string): Shape[] {
  try {
    const raw = localStorage.getItem(drawingsStorageKey(namespace, paneId, symbol))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Shape[]) : []
  } catch {
    return []
  }
}
function saveShapes(namespace: string, paneId: string, symbol: string, shapes: Shape[]) {
  try {
    localStorage.setItem(drawingsStorageKey(namespace, paneId, symbol), JSON.stringify(shapes))
  } catch {
    // Storage full/unavailable - drawings just won't persist this time.
  }
}

interface ChartDrawingOverlayProps {
  // Distinguishes the main chart from the 副图 sub-chart for localStorage
  // persistence - without this they'd both read/write the same key and
  // clobber each other's shapes (they otherwise share the same symbol).
  paneId: string
  // localStorage key namespace - see drawingsStorageKey. Defaults to 'trading'.
  storageNamespace?: string
  // Clears all shapes on change - a price level from one contract is
  // meaningless on another. Timeframe switches deliberately do NOT clear
  // shapes (the time+price anchors stay meaningful across timeframes).
  symbol: string
  chart: IChartApi | null
  series: ISeriesApi<'Candlestick'> | null
  containerEl: HTMLDivElement | null
  activeTool: DrawingTool
  // Only used to know the bar duration for extrapolating past the loaded
  // candle range (see pixelToTime/timeToPixel above) - not persisted.
  timeframe: string
  // Called once a shape commits (or a drag is cancelled) so the toolbar
  // button can deactivate itself - draw-one-then-back-to-normal, not a
  // sticky mode.
  onToolComplete: () => void
  // Bump (any change) from the toolbar's "clear all" button.
  clearAllSignal: number
}

// Session-only (no persistence) rectangle/arrow drawing for a live chart
// pane (Trading page main chart and 副图 sub-chart alike - this component
// is mounted once per pane, each with its own independent shape list).
// Sibling to ShowFillOverlay/TradingMarkerOverlay (same chart/series/
// containerEl prop shape, same SVG-over-the-chart technique) rather than a
// fork of either - this overlay owns its own shape list and never touches
// order/position logic.
//
// Single source of truth design: `shapesRef` (a plain ref, not state) is
// the ONLY place a shape's time/price anchors live. Every drag - moving a
// body, resizing/re-angling a corner, or drawing a brand-new shape - writes
// straight into it on every mousemove, synchronously, nothing buffered in
// a separate "editing override" or "preview" object. A single
// requestAnimationFrame loop continuously reprojects `shapesRef` to screen
// pixels into `points` (the only React state involved in positioning),
// so rendering is never more than one frame behind the data, regardless of
// which lightweight-charts event does or doesn't fire for a given
// pan/zoom/live-tick update - there is no second copy of "where is this
// shape" that can drift out of sync with the first.
export default function ChartDrawingOverlay({
  paneId,
  storageNamespace = 'trading',
  symbol,
  chart,
  series,
  containerEl,
  activeTool,
  timeframe,
  onToolComplete,
  clearAllSignal,
}: ChartDrawingOverlayProps) {
  const intervalSeconds = BAR_INTERVAL_SECONDS[timeframe] ?? 900
  const shapesRef = useRef<Shape[]>([])
  const [points, setPoints] = useState<ShapePoint[]>([])
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  // The one shape currently being body/corner-dragged, if any - forces its
  // hover styling on regardless of native mouseenter/mouseleave (which lag
  // a frame behind a moving shape) and lets a brand-new not-yet-released
  // shape render with a dashed "still drawing" look.
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [drawingId, setDrawingId] = useState<string | null>(null)
  const clearSignalRef = useRef(clearAllSignal)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // At most one drag is ever "live" - starting any new one force-finishes
  // whatever the previous one was first.
  const activeDragFinishRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    shapesRef.current = loadShapes(storageNamespace, paneId, symbol)
  }, [storageNamespace, paneId, symbol])

  useEffect(() => {
    if (clearAllSignal === clearSignalRef.current) return
    clearSignalRef.current = clearAllSignal
    shapesRef.current = []
    saveShapes(storageNamespace, paneId, symbol, shapesRef.current)
  }, [clearAllSignal, storageNamespace, paneId, symbol])

  // Saved at the end of every drag/delete (not on every mousemove, which
  // would hammer localStorage during an active drag) - see call sites in
  // beginBodyDrag/beginCornerDrag below.
  function persist() {
    saveShapes(storageNamespace, paneId, symbol, shapesRef.current)
  }

  useEffect(() => {
    let raf = 0
    function tick() {
      if (chart && series && containerEl) {
        const containerWidth = containerEl.getBoundingClientRect().width
        const next: ShapePoint[] = []
        for (const s of shapesRef.current) {
          const x1 = timeToPixel(chart, s.t1, containerWidth, intervalSeconds)
          const x2 = timeToPixel(chart, s.t2, containerWidth, intervalSeconds)
          const y1 = series.priceToCoordinate(s.p1)
          const y2 = series.priceToCoordinate(s.p2)
          if (x1 !== null && x2 !== null && y1 !== null && y2 !== null) {
            next.push({ id: s.id, kind: s.kind, x1, y1, x2, y2 })
          }
        }
        setPoints(next)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [chart, series, containerEl, intervalSeconds])

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    }
  }, [])

  // Small delay before hover-driven handles disappear, so moving the mouse
  // from a shape's body to one of its (slightly separate) corner/endpoint
  // handles doesn't race the mouseleave that would otherwise remove the
  // handle before the cursor gets there.
  function hoverEnter(id: string) {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoveredId(id)
  }
  function hoverLeave(id: string) {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = setTimeout(() => {
      setHoveredId((prev) => (prev === id ? null : prev))
      hoverTimerRef.current = null
    }, HOVER_LEAVE_DELAY_MS)
  }

  function findShape(id: string): Shape | undefined {
    return shapesRef.current.find((s) => s.id === id)
  }
  function addShape(shape: Shape) {
    shapesRef.current = [...shapesRef.current, shape]
  }
  function removeShape(id: string) {
    shapesRef.current = shapesRef.current.filter((s) => s.id !== id)
  }
  function patchShape(id: string, patch: ShapePatch) {
    shapesRef.current = shapesRef.current.map((s) => (s.id === id ? { ...s, ...patch } : s))
  }
  function deleteShape(id: string) {
    removeShape(id)
    setHoveredId((prev) => (prev === id ? null : prev))
    persist()
  }

  // Drag the shape's body to move it (both points shift by the same pixel
  // delta, recomputed through the chart's time/price scale on every move -
  // not just translated as raw pixels - so it stays correct across any
  // scale). A plain click without a real drag falls back to the existing
  // delete-on-click affordance instead, same threshold convention as the
  // initial draw interaction.
  function beginBodyDrag(e: React.MouseEvent, id: string, basePixel: { x1: number; y1: number; x2: number; y2: number }) {
    if (!chart || !series || !containerEl) return
    activeDragFinishRef.current?.()
    e.preventDefault()
    e.stopPropagation()
    const rect = containerEl.getBoundingClientRect()
    const startMouseX = e.clientX - rect.left
    const startMouseY = e.clientY - rect.top
    const original = findShape(id)
    let moved = false
    setDraggingId(id)
    chart.applyOptions({ handleScroll: false, handleScale: false })

    function handleMove(ev: MouseEvent) {
      const r = containerEl!.getBoundingClientRect()
      const dx = ev.clientX - r.left - startMouseX
      const dy = ev.clientY - r.top - startMouseY
      if (Math.abs(dx) >= DRAG_THRESHOLD_PX || Math.abs(dy) >= DRAG_THRESHOLD_PX) moved = true
      // No edge clamp - pixelToTime/coordinateToPrice extrapolate past the
      // loaded candle range rather than being artificially pinned to it.
      const t1 = pixelToTime(chart!, basePixel.x1 + dx, r.width, intervalSeconds)
      const t2 = pixelToTime(chart!, basePixel.x2 + dx, r.width, intervalSeconds)
      const p1 = series!.coordinateToPrice(basePixel.y1 + dy)
      const p2 = series!.coordinateToPrice(basePixel.y2 + dy)
      if (t1 !== null && t2 !== null && p1 !== null && p2 !== null) {
        patchShape(id, { t1: t1 as UTCTimestamp, p1: Number(p1), t2: t2 as UTCTimestamp, p2: Number(p2) })
      }
    }
    function finish() {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      window.removeEventListener('keydown', handleEscape)
      chart!.applyOptions({ handleScroll: true, handleScale: true })
      setDraggingId((prev) => (prev === id ? null : prev))
      if (activeDragFinishRef.current === finish) activeDragFinishRef.current = null
    }
    function handleUp() {
      finish()
      if (!moved) deleteShape(id)
      else persist()
    }
    function handleEscape(ev: KeyboardEvent) {
      if (ev.key !== 'Escape') return
      finish()
      if (original) {
        shapesRef.current = shapesRef.current.map((s) => (s.id === id ? original : s))
        persist()
      }
    }
    activeDragFinishRef.current = finish
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    window.addEventListener('keydown', handleEscape)
  }

  // Drag a single corner/endpoint, leaving the other fixed - moveX/moveY
  // say which of the shape's two x-anchors (x1 or x2) and two y-anchors
  // (y1 or y2) this handle controls. Doubles as the "draw a brand-new
  // shape" interaction (opts.isNew): the caller first adds a zero-size
  // shape at the click point, then immediately starts dragging its (x2,y2)
  // corner - there's no separate preview representation, it's the exact
  // same shape, in the exact same `shapesRef`, from the very first pixel.
  function beginCornerDrag(
    e: React.MouseEvent,
    id: string,
    moveX: 'x1' | 'x2',
    moveY: 'y1' | 'y2',
    opts?: { isNew?: boolean },
  ) {
    if (!chart || !series || !containerEl) return
    activeDragFinishRef.current?.()
    e.preventDefault()
    e.stopPropagation()
    const original = findShape(id)
    if (!original) return
    const originalT = moveX === 'x1' ? original.t1 : original.t2
    const originalP = moveY === 'y1' ? original.p1 : original.p2
    const startClientX = e.clientX
    const startClientY = e.clientY
    let moved = false
    setDraggingId(id)
    chart.applyOptions({ handleScroll: false, handleScale: false })

    function handleMove(ev: MouseEvent) {
      if (Math.abs(ev.clientX - startClientX) >= DRAG_THRESHOLD_PX || Math.abs(ev.clientY - startClientY) >= DRAG_THRESHOLD_PX) {
        moved = true
      }
      const r = containerEl!.getBoundingClientRect()
      const x = ev.clientX - r.left
      const y = ev.clientY - r.top
      const t = pixelToTime(chart!, x, r.width, intervalSeconds)
      const p = series!.coordinateToPrice(y)
      if (t === null || p === null) return
      patchShape(id, {
        ...(moveX === 'x1' ? { t1: t } : { t2: t }),
        ...(moveY === 'y1' ? { p1: Number(p) } : { p2: Number(p) }),
      })
    }
    function finish() {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      window.removeEventListener('keydown', handleEscape)
      chart!.applyOptions({ handleScroll: true, handleScale: true })
      setDraggingId((prev) => (prev === id ? null : prev))
      if (opts?.isNew) setDrawingId((prev) => (prev === id ? null : prev))
      if (activeDragFinishRef.current === finish) activeDragFinishRef.current = null
    }
    function handleUp() {
      finish()
      if (!moved && opts?.isNew) deleteShape(id)
      else persist()
      if (opts?.isNew) onToolComplete()
    }
    function handleEscape(ev: KeyboardEvent) {
      if (ev.key !== 'Escape') return
      finish()
      if (opts?.isNew) {
        deleteShape(id)
        onToolComplete()
      } else {
        patchShape(id, {
          ...(moveX === 'x1' ? { t1: originalT } : { t2: originalT }),
          ...(moveY === 'y1' ? { p1: originalP } : { p2: originalP }),
        })
        persist()
      }
    }
    activeDragFinishRef.current = finish
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    window.addEventListener('keydown', handleEscape)
  }

  // Starts a brand-new rect/arrow: added as a zero-size shape at the click
  // point, then immediately handed to beginCornerDrag to grow from there.
  function handleCaptureMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (!chart || !series || !containerEl || e.button !== 0) return
    if (activeTool !== 'rect' && activeTool !== 'arrow') return
    const rect = containerEl.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const t = pixelToTime(chart, x, rect.width, intervalSeconds)
    const p = series.coordinateToPrice(y)
    if (t === null || p === null) {
      onToolComplete()
      return
    }
    const id = crypto.randomUUID()
    addShape({ id, kind: activeTool, t1: t, p1: Number(p), t2: t, p2: Number(p) })
    setDrawingId(id)
    beginCornerDrag(e, id, 'x2', 'y2', { isNew: true })
  }

  function arrowHead(x1: number, y1: number, x2: number, y2: number) {
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const leftAngle = angle + Math.PI - ARROW_HEAD_SPREAD
    const rightAngle = angle + Math.PI + ARROW_HEAD_SPREAD
    const leftX = x2 + ARROW_HEAD_LEN * Math.cos(leftAngle)
    const leftY = y2 + ARROW_HEAD_LEN * Math.sin(leftAngle)
    const rightX = x2 + ARROW_HEAD_LEN * Math.cos(rightAngle)
    const rightY = y2 + ARROW_HEAD_LEN * Math.sin(rightAngle)
    return `${x2},${y2} ${leftX},${leftY} ${rightX},${rightY}`
  }

  const canDelete = activeTool === 'none'

  return (
    <div className="absolute inset-0" style={{ pointerEvents: activeTool === 'none' ? 'none' : 'auto', zIndex: 20 }}>
      <svg className="absolute inset-0 h-full w-full" style={{ pointerEvents: 'none' }}>
        {points.map((p) => {
          const hovered = hoveredId === p.id || draggingId === p.id
          const isDrawing = drawingId === p.id
          const color = p.kind === 'rect' ? RECT_COLOR : ARROW_COLOR
          const strokeColor = isDrawing ? 'var(--color-brand)' : color
          const dash = isDrawing ? '4 3' : undefined
          if (p.kind === 'rect') {
            const x = Math.min(p.x1, p.x2)
            const y = Math.min(p.y1, p.y2)
            const width = Math.abs(p.x2 - p.x1)
            const height = Math.abs(p.y2 - p.y1)
            // All 4 corners (not just the 2 the rect happened to be drawn
            // from) are independently draggable, so resizing works no
            // matter which corner you naturally reach for.
            const corners: { cx: number; cy: number; moveX: 'x1' | 'x2'; moveY: 'y1' | 'y2'; oppX: number; oppY: number }[] = [
              { cx: p.x1, cy: p.y1, moveX: 'x1', moveY: 'y1', oppX: p.x2, oppY: p.y2 },
              { cx: p.x2, cy: p.y2, moveX: 'x2', moveY: 'y2', oppX: p.x1, oppY: p.y1 },
              { cx: p.x1, cy: p.y2, moveX: 'x1', moveY: 'y2', oppX: p.x2, oppY: p.y1 },
              { cx: p.x2, cy: p.y1, moveX: 'x2', moveY: 'y1', oppX: p.x1, oppY: p.y2 },
            ]
            return (
              <g key={p.id}>
                <rect
                  x={x}
                  y={y}
                  width={width}
                  height={height}
                  stroke={strokeColor}
                  strokeDasharray={dash}
                  strokeWidth={hovered ? 1.5 + HOVER_WIDTH_BONUS : 1.5}
                  fill={isDrawing ? 'color-mix(in srgb, var(--color-brand) 10%, transparent)' : hovered ? 'rgba(167,139,250,0.16)' : 'rgba(167,139,250,0.08)'}
                  style={canDelete ? { pointerEvents: 'auto', cursor: 'move' } : undefined}
                  onMouseEnter={canDelete ? () => hoverEnter(p.id) : undefined}
                  onMouseLeave={canDelete ? () => hoverLeave(p.id) : undefined}
                  onMouseDown={canDelete ? (e) => beginBodyDrag(e, p.id, p) : undefined}
                />
                {canDelete &&
                  hovered &&
                  corners.map((c) => (
                    <circle
                      key={`${c.moveX}-${c.moveY}`}
                      cx={c.cx}
                      cy={c.cy}
                      r={HANDLE_RADIUS}
                      fill="#0c0c0e"
                      stroke={RECT_COLOR}
                      strokeWidth={1.5}
                      style={{
                        pointerEvents: 'auto',
                        cursor: (c.cx < c.oppX) === (c.cy < c.oppY) ? 'nwse-resize' : 'nesw-resize',
                      }}
                      onMouseEnter={() => hoverEnter(p.id)}
                      onMouseLeave={() => hoverLeave(p.id)}
                      onMouseDown={(e) => beginCornerDrag(e, p.id, c.moveX, c.moveY)}
                    />
                  ))}
              </g>
            )
          }
          // arrow - any angle, no snapping, since this stands in for a
          // trendline in the user's method rather than a separate tool.
          return (
            <g key={p.id}>
              <line
                x1={p.x1}
                y1={p.y1}
                x2={p.x2}
                y2={p.y2}
                stroke={strokeColor}
                strokeDasharray={dash}
                strokeWidth={hovered ? 1.5 + HOVER_WIDTH_BONUS : 1.5}
              />
              <polygon points={arrowHead(p.x1, p.y1, p.x2, p.y2)} fill={strokeColor} opacity={isDrawing ? 0.7 : 1} />
              {canDelete && (
                <line
                  x1={p.x1}
                  y1={p.y1}
                  x2={p.x2}
                  y2={p.y2}
                  stroke="transparent"
                  strokeWidth={12}
                  style={{ pointerEvents: 'auto', cursor: 'move' }}
                  onMouseEnter={() => hoverEnter(p.id)}
                  onMouseLeave={() => hoverLeave(p.id)}
                  onMouseDown={(e) => beginBodyDrag(e, p.id, p)}
                />
              )}
              {canDelete && hovered && (
                <>
                  <circle
                    cx={p.x1}
                    cy={p.y1}
                    r={HANDLE_RADIUS}
                    fill="#0c0c0e"
                    stroke={ARROW_COLOR}
                    strokeWidth={1.5}
                    style={{ pointerEvents: 'auto', cursor: 'crosshair' }}
                    onMouseEnter={() => hoverEnter(p.id)}
                    onMouseLeave={() => hoverLeave(p.id)}
                    onMouseDown={(e) => beginCornerDrag(e, p.id, 'x1', 'y1')}
                  />
                  <circle
                    cx={p.x2}
                    cy={p.y2}
                    r={HANDLE_RADIUS}
                    fill="#0c0c0e"
                    stroke={ARROW_COLOR}
                    strokeWidth={1.5}
                    style={{ pointerEvents: 'auto', cursor: 'crosshair' }}
                    onMouseEnter={() => hoverEnter(p.id)}
                    onMouseLeave={() => hoverLeave(p.id)}
                    onMouseDown={(e) => beginCornerDrag(e, p.id, 'x2', 'y2')}
                  />
                </>
              )}
            </g>
          )
        })}
      </svg>
      {activeTool !== 'none' && (
        <div className="absolute inset-0" style={{ cursor: 'crosshair' }} onMouseDown={handleCaptureMouseDown} />
      )}
    </div>
  )
}

// Rect / arrow / clear-all button row - same look as the Trading page's
// drawingControls (LiveTradovateChart). `compact` shrinks it for sub-chart
// dialogs.
export function DrawingControls({
  activeTool,
  onSelectTool,
  onClearAll,
  compact = false,
}: {
  activeTool: DrawingTool
  onSelectTool: (tool: DrawingTool) => void
  onClearAll: () => void
  compact?: boolean
}) {
  const sizeClass = compact ? 'h-6 w-6 rounded-md' : 'h-8 w-8 rounded-lg'
  const iconSize = compact ? 11 : 13
  const border = compact ? '1px solid #2A282E' : '2px solid #2A282E'
  const toggleStyle = (on: boolean) =>
    on ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' } : { backgroundColor: '#202024', color: '#979799', border }
  const btn = (title: string, onClick: () => void, style: React.CSSProperties, icon: ReactNode) => (
    <button
      onClick={onClick}
      title={title}
      className={`flex ${sizeClass} cursor-pointer items-center justify-center transition-colors`}
      style={style}
    >
      {icon}
    </button>
  )
  return (
    <>
      {btn(
        activeTool === 'rect' ? '取消画矩形' : '画矩形',
        () => onSelectTool('rect'),
        toggleStyle(activeTool === 'rect'),
        <svg width={iconSize} height={iconSize} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.3">
          <rect x="1" y="2.5" width="8" height="5" rx="0.5" />
        </svg>,
      )}
      {btn(
        activeTool === 'arrow' ? '取消画箭头' : '画箭头',
        () => onSelectTool('arrow'),
        toggleStyle(activeTool === 'arrow'),
        <svg width={iconSize} height={iconSize} viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <line x1="1.5" y1="8.5" x2="8.5" y2="1.5" />
          <path d="M4.5 1.5H8.5V5.5" fill="none" />
        </svg>,
      )}
      {btn(
        '清除所有画线',
        onClearAll,
        toggleStyle(false),
        <svg width={iconSize} height={iconSize} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 3h6" />
          <path d="M4 1.5h2" />
          <path d="M2.7 3l.5 5.3c.05.4.4.7.8.7h2c.4 0 .75-.3.8-.7L7.3 3" />
          <path d="M4.3 4.5v3" />
          <path d="M5.7 4.5v3" />
        </svg>,
      )}
    </>
  )
}
