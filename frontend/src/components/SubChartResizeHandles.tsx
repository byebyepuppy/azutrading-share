// Four-corner resize handles for the floating 副图 (sub-chart) dialogs -
// shared by KlineChart, KlinePane and LiveTradovateChart so every page with a
// sub-chart resizes it the same way. Dragging a corner moves that corner and
// keeps the opposite one pinned; once a minimum size is hit, the pinned
// corner still stays put (x/y are derived from the clamped width/height
// rather than tracking the mouse).

export interface SubChartRect {
  x: number
  y: number
  width: number
  height: number
}

type Corner = 'nw' | 'ne' | 'sw' | 'se'

const HANDLE_PX = 14
const CORNERS: { corner: Corner; className: string; cursor: string; flip: string }[] = [
  { corner: 'nw', className: 'top-0 left-0', cursor: 'nwse-resize', flip: 'scale(-1,-1)' },
  { corner: 'ne', className: 'top-0 right-0', cursor: 'nesw-resize', flip: 'scale(1,-1)' },
  { corner: 'sw', className: 'bottom-0 left-0', cursor: 'nesw-resize', flip: 'scale(-1,1)' },
  { corner: 'se', className: 'bottom-0 right-0', cursor: 'nwse-resize', flip: '' },
]

interface SubChartResizeHandlesProps {
  rect: SubChartRect
  onRectChange: (rect: SubChartRect) => void
  color: string
  minWidth?: number
  minHeight?: number
}

export default function SubChartResizeHandles({ rect, onRectChange, color, minWidth = 320, minHeight = 220 }: SubChartResizeHandlesProps) {
  function startResize(e: React.MouseEvent, corner: Corner) {
    e.preventDefault()
    // Also keeps LiveTradovateChart's whole-frame move handler from firing.
    e.stopPropagation()
    const start = { mouseX: e.clientX, mouseY: e.clientY, ...rect }
    const fromLeft = corner === 'nw' || corner === 'sw'
    const fromTop = corner === 'nw' || corner === 'ne'
    const handleMove = (ev: MouseEvent) => {
      const dx = ev.clientX - start.mouseX
      const dy = ev.clientY - start.mouseY
      const width = Math.max(minWidth, start.width + (fromLeft ? -dx : dx))
      const height = Math.max(minHeight, start.height + (fromTop ? -dy : dy))
      onRectChange({
        x: fromLeft ? start.x + start.width - width : start.x,
        y: fromTop ? start.y + start.height - height : start.y,
        width,
        height,
      })
    }
    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }

  return (
    <>
      {CORNERS.map(({ corner, className, cursor, flip }) => (
        <div
          key={corner}
          onMouseDown={(e) => startResize(e, corner)}
          className={`absolute z-40 ${className}`}
          style={{ width: HANDLE_PX, height: HANDLE_PX, cursor, color }}
        >
          <svg width={HANDLE_PX} height={HANDLE_PX} viewBox="0 0 16 16" style={{ transform: flip || undefined }}>
            <path d="M14 2 L2 14 M14 7 L7 14 M14 12 L12 14" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </div>
      ))}
    </>
  )
}
