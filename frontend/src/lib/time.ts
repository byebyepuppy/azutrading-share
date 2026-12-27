const LOCAL_OFFSET_SEC = -new Date().getTimezoneOffset() * 60

export function formatLocalTime(utcSec: number, format: 'time' | 'datetime' | 'date' | 'datetimeSec'): string {
  const d = new Date((utcSec + LOCAL_OFFSET_SEC) * 1000)
  const year = d.getUTCFullYear()
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  if (format === 'date') return `${year}-${month}-${day}`
  const hours = String(d.getUTCHours()).padStart(2, '0')
  const minutes = String(d.getUTCMinutes()).padStart(2, '0')
  if (format === 'time') return `${hours}:${minutes}`
  if (format === 'datetimeSec') return `${year}-${month}-${day} ${hours}:${minutes}:${String(d.getUTCSeconds()).padStart(2, '0')}`
  return `${year}-${month}-${day} ${hours}:${minutes}`
}

// Ported from StarwayTrading's utils/trading.ts - Tradovate's Performance CSV
// report (backend/app/api/trades.py's `timezone: 480` request param) returns
// buy_time/sell_time as naive "+08:00" local strings with no zone suffix, so
// treat anything without one as Beijing time rather than letting `new Date`
// assume the viewer's own zone.
export function parseReportTimestamp(s: string): Date {
  const hasZone = /[Zz]|[+-]\d{2}:?\d{2}$/.test(s)
  return new Date(hasZone ? s : `${s}+08:00`)
}

// Formats a `trades` table timestamp (buy_time/sell_time) for display in the viewer's local time.
export function formatReportDateTime(s: string | null | undefined): string {
  if (!s) return '—'
  const d = parseReportTimestamp(s)
  if (isNaN(d.getTime())) return s.replace('T', ' ').slice(0, 16)
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Formats a plain `trade_date` ("YYYY-MM-DD", or the "Start" sentinel) chart label. Parses the
// date as calendar components (not through a UTC-anchored `new Date(string)`) so the displayed
// weekday/day never shifts with the viewer's timezone offset.
export function formatChartDateLabel(dateStr: string): string {
  if (dateStr === 'Start') return 'Start'
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return dateStr
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

// Ported from StarwayTrading's utils/trading.ts - Offset (ms) such that
// `chicagoWallClockAsUTC = utcMs + chicagoOffsetMs(utcMs)`. Auto-adjusts for CDT/CST.
function chicagoOffsetMs(utcMs: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(utcMs)
      .map((p) => [p.type, p.value]),
  )
  const asIfUTC = Date.UTC(
    +parts.year,
    +parts.month - 1,
    +parts.day,
    parts.hour === '24' ? 0 : +parts.hour,
    +parts.minute,
    +parts.second,
  )
  return asIfUTC - utcMs
}

// Minutes from `nowMs` until the next 4:00 PM America/Chicago (rolls to
// tomorrow if already past) - the "Lock all day" manual-lock duration.
export function minutesUntilChicago4pm(nowMs: number = Date.now()): number {
  const offset = chicagoOffsetMs(nowMs)
  const chicagoNowAsUTC = nowMs + offset
  const chicagoNow = new Date(chicagoNowAsUTC)
  let targetAsUTC = Date.UTC(chicagoNow.getUTCFullYear(), chicagoNow.getUTCMonth(), chicagoNow.getUTCDate(), 16, 0, 0)
  if (targetAsUTC <= chicagoNowAsUTC) targetAsUTC += 24 * 60 * 60 * 1000
  // Re-derive the offset at the target instant to stay correct across a DST transition.
  const targetOffset = chicagoOffsetMs(targetAsUTC - offset)
  const targetRealUTC = targetAsUTC - targetOffset
  return Math.max(1, Math.ceil((targetRealUTC - nowMs) / 60000))
}
