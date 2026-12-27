import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IMAGE_LIGHTBOX_ATTR } from '@/lib/imageLightbox'

// Full-screen image viewer opened from NoteEditor: wheel zooms toward the
// cursor, drag pans, double-click resets, Esc / backdrop click closes.
//
// Portaled to <body> because every note popup positions itself with a CSS
// transform, which would otherwise turn this `fixed` overlay into one
// positioned relative to the popup. Popups with outside-click-to-close logic
// must treat anything under [data-image-lightbox] as inside (see
// ReviewMarkerEditor.tsx), since the portal puts it outside their DOM subtree.

const MIN_SCALE = 0.1
const MAX_SCALE = 20
const WHEEL_ZOOM_STEP = 0.0015 // per deltaY pixel, applied exponentially
const CLICK_MAX_MOVE_PX = 4

interface View {
  scale: number
  x: number
  y: number
}

const INITIAL_VIEW: View = { scale: 1, x: 0, y: 0 }

function ImageLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  const [view, setView] = useState<View>(INITIAL_VIEW)
  const [dragging, setDragging] = useState(false)
  const overlayRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ startX: number; startY: number; viewX: number; viewY: number; moved: boolean } | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  // Native, non-passive wheel listener: React's onWheel is passive, so it
  // can't preventDefault the page scroll underneath.
  useEffect(() => {
    const el = overlayRef.current
    if (!el) return
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      // Cursor position relative to the overlay centre (the image's
      // untransformed centre, since it's flex-centred).
      const px = e.clientX - rect.left - rect.width / 2
      const py = e.clientY - rect.top - rect.height / 2
      setView((v) => {
        const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * Math.exp(-e.deltaY * WHEEL_ZOOM_STEP)))
        const k = next / v.scale
        // Keep the image point under the cursor fixed while scaling.
        return { scale: next, x: px - (px - v.x) * k, y: py - (py - v.y) * k }
      })
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [])

  // Capture phase + stopPropagation so Esc closes only the lightbox, not
  // whatever popup/drawing tool is listening underneath.
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      onCloseRef.current()
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [])

  const handleMouseDown = (e: React.MouseEvent) => {
    // Portal events still bubble through the React tree into the host popup
    // (e.g. its drag handlers), so stop them here.
    e.stopPropagation()
    if (e.button !== 0) return
    e.preventDefault() // no native image drag / text selection
    dragRef.current = { startX: e.clientX, startY: e.clientY, viewX: view.x, viewY: view.y, moved: false }
    setDragging(true)
    const handleMove = (ev: MouseEvent) => {
      const d = dragRef.current
      if (!d) return
      const dx = ev.clientX - d.startX
      const dy = ev.clientY - d.startY
      if (Math.hypot(dx, dy) > CLICK_MAX_MOVE_PX) d.moved = true
      setView((v) => ({ ...v, x: d.viewX + dx, y: d.viewY + dy }))
    }
    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      setDragging(false)
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }

  // A plain click on the backdrop closes; a click that ended a pan doesn't.
  const handleBackdropClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    const moved = dragRef.current?.moved ?? false
    dragRef.current = null
    if (!moved && e.target === e.currentTarget) onClose()
  }

  const zoomBy = (factor: number) =>
    setView((v) => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
      const k = next / v.scale
      return { scale: next, x: v.x * k, y: v.y * k }
    })

  const toolbarBtn =
    'flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm text-zinc-300 transition-colors hover:bg-white/10 hover:text-white'

  return createPortal(
    <div
      {...{ [IMAGE_LIGHTBOX_ATTR]: '' }}
      ref={overlayRef}
      className="fixed inset-0 z-[20000] flex items-center justify-center overflow-hidden select-none"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.85)', cursor: dragging ? 'grabbing' : 'grab' }}
      onMouseDown={handleMouseDown}
      onClick={handleBackdropClick}
      onDoubleClick={(e) => {
        e.stopPropagation()
        setView(INITIAL_VIEW)
      }}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        className="max-h-[90vh] max-w-[90vw] rounded-md shadow-2xl"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          transition: dragging ? 'none' : 'transform 60ms ease-out',
          pointerEvents: 'none',
        }}
      />
      <div
        className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg px-2 py-1"
        style={{ backgroundColor: '#1a1a1e', border: '1px solid #232329', cursor: 'default' }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button type="button" className={toolbarBtn} onClick={() => zoomBy(1 / 1.25)} title="Zoom out">
          −
        </button>
        <button type="button" className={`${toolbarBtn} w-16 tabular-nums`} onClick={() => setView(INITIAL_VIEW)} title="Reset">
          {Math.round(view.scale * 100)}%
        </button>
        <button type="button" className={toolbarBtn} onClick={() => zoomBy(1.25)} title="Zoom in">
          +
        </button>
        <div className="mx-1 h-5 w-px" style={{ backgroundColor: '#232329' }} />
        <button type="button" className={toolbarBtn} onClick={onClose} title="Close (Esc)">
          ✕
        </button>
      </div>
    </div>,
    document.body,
  )
}

export default ImageLightbox
