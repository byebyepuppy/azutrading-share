export type MarkerVerdict = 'conforming' | 'non_conforming'

export type MarkerDirection = 'long' | 'short'

export type MarkerTagsInputMode = 'checklist' | 'text'

export type MarkerContextTag = 'direction' | 'distance'

export type MarkerSignalTag = 'draw_line' | 'opposite_exhaustion' | 'cant_break_down'

// Only meaningful when the 'direction' context tag is checked - which of two
// states the direction move is in.
export type MarkerContextDirectionDetail = 'ongoing' | 'possible'

export const MARKER_VERDICT_LABELS: Record<MarkerVerdict, string> = {
  conforming: '符合',
  non_conforming: '不符合',
}

export const MARKER_DIRECTION_LABELS: Record<MarkerDirection, string> = {
  long: 'Long',
  short: 'Short',
}

export const MARKER_CONTEXT_LABELS: Record<MarkerContextTag, string> = {
  direction: '方向',
  distance: '距离',
}

export const MARKER_SIGNAL_LABELS: Record<MarkerSignalTag, string> = {
  draw_line: '划线',
  opposite_exhaustion: '对面衰竭',
  cant_break_down: '跌不下去',
}

export const MARKER_CONTEXT_DIRECTION_DETAIL_LABELS: Record<MarkerContextDirectionDetail, string> = {
  ongoing: '正在走',
  possible: '可能要走（空满+走平+更大格局没有逆势）',
}

// Everything the chart marker checklist records, bundled into one blob and
// persisted as a single JSON column on the backend (see sessionsApi.ts) -
// this tag vocabulary is still actively changing, so it deliberately isn't
// split into one DB column per field.
export interface MarkerTags {
  verdict: MarkerVerdict | null
  direction: MarkerDirection
  context: MarkerContextTag[]
  context_direction_detail: MarkerContextDirectionDetail | null
  signal: MarkerSignalTag[]
  // Free-text alternative to the context/signal checkboxes. Both modes'
  // contents are kept and saved side by side; input_mode only records which
  // one the popup shows. Optional so tags saved before this existed still
  // parse (missing input_mode reads as 'checklist').
  input_mode?: MarkerTagsInputMode
  context_text?: string
  signal_text?: string
}

// Last-used checklist/text mode, so a new marker/note opens in whichever mode
// was used most recently. Per-browser convenience only - storage can be
// unavailable, so every access falls back to 'checklist'.
const LAST_INPUT_MODE_KEY = 'markerTagsInputMode'

export function getLastMarkerInputMode(): MarkerTagsInputMode {
  try {
    return localStorage.getItem(LAST_INPUT_MODE_KEY) === 'text' ? 'text' : 'checklist'
  } catch {
    return 'checklist'
  }
}

export function setLastMarkerInputMode(mode: MarkerTagsInputMode): void {
  try {
    localStorage.setItem(LAST_INPUT_MODE_KEY, mode)
  } catch {
    // ignore - only a convenience default
  }
}
