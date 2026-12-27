import {
  MARKER_CONTEXT_LABELS,
  MARKER_SIGNAL_LABELS,
  setLastMarkerInputMode,
  type MarkerContextTag,
  type MarkerSignalTag,
  type MarkerTagsInputMode,
} from '@/lib/markerTags'

// Presentation constants local to this component, same convention as the
// other marker-popup files (KlineChart.tsx/ShowFillOverlay.tsx) duplicating
// their own small POPUP_* constants rather than importing them.
const POPUP_BORDER_STRONG = '#2a2a30'
const POPUP_BUTTON_BG = '#18181b'

// Two checkbox groups side by side - Context (方向/距离) on the left, Signal
// (划线/对面衰竭/跌不下去) on the right - each a header with a rule below it
// and a vertical stack of checkable option cards.
//
// A 勾选/文本 toggle above swaps both columns to free-text textareas
// instead. The two modes' contents are independent - switching never
// clears the other one, and callers save both.
//
// Shared between ChartPage's marker popup (KlineChart.tsx) and the Trading
// page's fill-note popup (ShowFillOverlay.tsx) - this widget has no
// live-trading-specific logic, so unlike LiveTradovateChart/
// useTradovateMarket it's imported rather than duplicated.
export default function MarkerTagsChecklist({
  context,
  signal,
  onContextChange,
  onSignalChange,
  mode,
  onModeChange,
  contextText,
  signalText,
  onContextTextChange,
  onSignalTextChange,
}: {
  context: Set<MarkerContextTag>
  signal: Set<MarkerSignalTag>
  onContextChange: (tags: Set<MarkerContextTag>) => void
  onSignalChange: (tags: Set<MarkerSignalTag>) => void
  mode: MarkerTagsInputMode
  onModeChange: (mode: MarkerTagsInputMode) => void
  contextText: string
  signalText: string
  onContextTextChange: (text: string) => void
  onSignalTextChange: (text: string) => void
}) {
  function toggled<T extends string>(current: Set<T>, tag: T, checked: boolean): Set<T> {
    const next = new Set(current)
    if (checked) next.add(tag)
    else next.delete(tag)
    return next
  }

  function changeMode(next: MarkerTagsInputMode) {
    setLastMarkerInputMode(next)
    onModeChange(next)
  }

  return (
    <div className="mb-4">
      <div className="mb-3 flex gap-1">
        {(['checklist', 'text'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => changeMode(m)}
            className="cursor-pointer rounded-md px-2.5 py-0.5 text-xs font-medium transition-colors"
            style={
              mode === m
                ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' }
                : { backgroundColor: POPUP_BUTTON_BG, color: '#d4d4d8', border: `1px solid ${POPUP_BORDER_STRONG}` }
            }
          >
            {m === 'checklist' ? '勾选' : '文本'}
          </button>
        ))}
      </div>
      {mode === 'text' ? (
        <div className="grid grid-cols-2 gap-6 text-sm" style={{ color: '#d4d4d8' }}>
          <TextColumn title="Context" value={contextText} onChange={onContextTextChange} />
          <TextColumn title="Signal" value={signalText} onChange={onSignalTextChange} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-6 text-sm" style={{ color: '#d4d4d8' }}>
          <div>
            <ColumnHeader title="Context" />
            <div className="flex flex-col gap-2">
              {(Object.keys(MARKER_CONTEXT_LABELS) as MarkerContextTag[]).map((tag) => (
                <OptionCard
                  key={tag}
                  checked={context.has(tag)}
                  label={MARKER_CONTEXT_LABELS[tag]}
                  onClick={() => onContextChange(toggled(context, tag, !context.has(tag)))}
                />
              ))}
            </div>
          </div>
          <div>
            <ColumnHeader title="Signal" />
            <div className="flex flex-col gap-2">
              {(Object.keys(MARKER_SIGNAL_LABELS) as MarkerSignalTag[]).map((tag) => (
                <OptionCard
                  key={tag}
                  checked={signal.has(tag)}
                  label={MARKER_SIGNAL_LABELS[tag]}
                  onClick={() => onSignalChange(toggled(signal, tag, !signal.has(tag)))}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ColumnHeader({ title }: { title: string }) {
  return (
    <div
      className="mb-2 pb-1.5 text-xs font-medium tracking-wide uppercase"
      style={{ color: '#6b6b72', borderBottom: `1px solid ${POPUP_BORDER_STRONG}` }}
    >
      {title}
    </div>
  )
}

function TextColumn({ title, value, onChange }: { title: string; value: string; onChange: (text: string) => void }) {
  return (
    <div>
      <ColumnHeader title={title} />
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={6}
        placeholder={`${title}…`}
        className="w-full resize-y rounded-lg px-3 py-2 text-sm outline-none"
        style={{ backgroundColor: POPUP_BUTTON_BG, color: '#e5e7eb', border: `1px solid ${POPUP_BORDER_STRONG}` }}
      />
    </div>
  )
}

// A single checkbox option: a rounded-rectangle card with a checkmark glyph
// to the left of its label.
function OptionCard({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <div
      onClick={onClick}
      className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 transition-colors"
      style={
        checked
          ? {
              backgroundColor: 'color-mix(in srgb, var(--color-brand) 14%, transparent)',
              borderColor: 'color-mix(in srgb, var(--color-brand) 50%, transparent)',
            }
          : { backgroundColor: 'transparent', borderColor: POPUP_BORDER_STRONG }
      }
    >
      <span
        className="flex h-4 w-4 shrink-0 items-center justify-center rounded"
        style={
          checked
            ? { backgroundColor: 'var(--color-brand)' }
            : { backgroundColor: POPUP_BUTTON_BG, border: `1px solid ${POPUP_BORDER_STRONG}` }
        }
      >
        {checked && (
          <svg viewBox="0 0 16 16" className="h-2.5 w-2.5" fill="none">
            <path
              d="M3 8.5L6.2 11.5L13 4.5"
              stroke="#ffffff"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <span style={{ color: checked ? '#f4f4f5' : '#d4d4d8' }}>{label}</span>
    </div>
  )
}
