import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import NoteEditor from '@/components/NoteEditor'
import { isInsideImageLightbox } from '@/lib/imageLightbox'
import { formatLocalTime } from '@/lib/time'
import {
  MARKER_DIRECTION_LABELS,
  type MarkerDirection,
  type MarkerTags,
} from '@/lib/markerTags'

const POPUP_BG = '#0c0c0e'
const POPUP_BORDER = '#1e1e22'
const POPUP_BORDER_STRONG = '#2a2a30'
const POPUP_BUTTON_BG = '#18181b'
const OUTSIDE_CLICK_MAX_MOVE_PX = 4

export type ReviewMarkerEditorTarget =
  | { mode: 'create'; time: number; price: number }
  | {
      mode: 'edit'
      time: number
      price: number
      markerId: string
      note: string
      tags: MarkerTags | null
    }

interface ReviewMarkerEditorProps {
  target: ReviewMarkerEditorTarget
  onClose: () => void
  onCreate: (note: string, tags: MarkerTags) => void
  onUpdate: (markerId: string, note: string, tags: MarkerTags) => void
  onDelete: (markerId: string) => void
  onDirectionChange?: (d: MarkerDirection) => void
}

function DirectionToggle({ value, onChange }: { value: MarkerDirection; onChange: (d: MarkerDirection) => void }) {
  return (
    <div className="flex gap-1" onMouseDown={(e) => e.stopPropagation()}>
      {(['long', 'short'] as const).map((d) => (
        <button
          key={d}
          onClick={() => onChange(d)}
          className="cursor-pointer rounded-md px-2.5 py-0.5 text-xs font-medium transition-colors"
          style={
            value === d
              ? { backgroundColor: d === 'long' ? '#16a34a' : '#dc2626', color: '#ffffff' }
              : { backgroundColor: POPUP_BUTTON_BG, color: '#d4d4d8', border: `1px solid ${POPUP_BORDER_STRONG}` }
          }
        >
          {MARKER_DIRECTION_LABELS[d]}
        </button>
      ))}
    </div>
  )
}

export default function ReviewMarkerEditor({
  target,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
  onDirectionChange,
}: ReviewMarkerEditorProps) {
  const isEdit = target.mode === 'edit'
  const tags = isEdit ? target.tags : null
  const [note, setNote] = useState(isEdit ? target.note : '')
  const [direction, setDirection] = useState<MarkerDirection>(tags?.direction ?? 'long')
  const [dragDelta, setDragDelta] = useState({ dx: 0, dy: 0 })
  const dragStateRef = useRef<{ startX: number; startY: number; startDx: number; startDy: number } | null>(null)

  const popupRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  useEffect(() => {
    let downAt: { x: number; y: number } | null = null
    const isOutside = (e: MouseEvent) => !popupRef.current?.contains(e.target as Node) && !isInsideImageLightbox(e.target)
    const handleDown = (e: MouseEvent) => {
      downAt = e.button === 0 && isOutside(e) ? { x: e.clientX, y: e.clientY } : null
    }
    const handleClick = (e: MouseEvent) => {
      const down = downAt
      downAt = null
      if (!down || !isOutside(e)) return
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > OUTSIDE_CLICK_MAX_MOVE_PX) return
      onCloseRef.current()
    }
    window.addEventListener('mousedown', handleDown, true)
    window.addEventListener('click', handleClick, true)
    return () => {
      window.removeEventListener('mousedown', handleDown, true)
      window.removeEventListener('click', handleClick, true)
    }
  }, [])

  function startDrag(e: React.MouseEvent) {
    e.preventDefault()
    dragStateRef.current = { startX: e.clientX, startY: e.clientY, startDx: dragDelta.dx, startDy: dragDelta.dy }
    const handleMove = (ev: MouseEvent) => {
      const drag = dragStateRef.current
      if (!drag) return
      setDragDelta({ dx: drag.startDx + (ev.clientX - drag.startX), dy: drag.startDy + (ev.clientY - drag.startY) })
    }
    const handleUp = () => {
      dragStateRef.current = null
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }

  function save() {
    const nextTags: MarkerTags = {
      verdict: 'conforming',
      direction,
      context: [],
      context_direction_detail: null,
      signal: [],
      input_mode: 'checklist',
      context_text: '',
      signal_text: '',
    }
    if (target.mode === 'edit') onUpdate(target.markerId, note, nextTags)
    else onCreate(note, nextTags)
  }

  return createPortal(
    <div
      ref={popupRef}
      className="fixed z-[10050] flex flex-col rounded-2xl shadow-2xl"
      style={{
        left: '50%',
        top: '50%',
        width: '60vw',
        maxHeight: '90vh',
        transform: `translate(calc(-50% + ${dragDelta.dx}px), calc(-50% + ${dragDelta.dy}px))`,
        backgroundColor: POPUP_BG,
        border: `1px solid ${POPUP_BORDER}`,
        color: '#e5e7eb',
      }}
    >
      <div
        onMouseDown={startDrag}
        className="flex shrink-0 cursor-move items-center gap-3 px-8 pt-6 pb-4 text-sm font-medium"
        style={{ color: '#e5e7eb' }}
      >
        <span>
          {formatLocalTime(target.time, 'datetime')} · {target.price.toFixed(2)}
        </span>
        <DirectionToggle
          value={direction}
          onChange={(d) => {
            setDirection(d)
            onDirectionChange?.(d)
          }}
        />
        <span className="ml-auto text-xs" style={{ color: '#6b7280' }}>
          临时标记（刷新后清空）
        </span>
      </div>
      <div className="min-h-0 overflow-y-auto px-8 pb-8">
        <div className="mb-4">
          <NoteEditor
            content={note}
            onChange={setNote}
            placeholder="备注（可选，仅保存在当前页面内存中）"
            autoFocus
          />
        </div>
        <div className={`flex gap-2 ${isEdit ? 'justify-between' : 'justify-end'}`}>
          {target.mode === 'edit' && (
            <button
              onClick={() => onDelete(target.markerId)}
              className="cursor-pointer rounded-lg px-4 py-2 text-sm"
              style={{ backgroundColor: '#3a1d1d', color: '#f87171', border: '1px solid #5c2424' }}
            >
              删除
            </button>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="cursor-pointer rounded-lg px-4 py-2 text-sm"
              style={{ backgroundColor: POPUP_BUTTON_BG, color: '#d4d4d8', border: `1px solid ${POPUP_BORDER_STRONG}` }}
            >
              取消
            </button>
            <button
              onClick={save}
              className="cursor-pointer rounded-lg px-4 py-2 text-sm font-medium"
              style={{
                backgroundColor: 'var(--color-brand)',
                color: '#ffffff',
              }}
            >
              {isEdit ? '保存' : '确认'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
