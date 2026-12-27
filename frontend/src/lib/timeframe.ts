import type { Timeframe } from '@/services/klineApi'

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d']

export const TIMEFRAME_LABELS: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1D',
}

// 1d has no fixed ms width (trading sessions aren't calendar-day aligned), so
// this is a sentinel, not a usable bucket width - never divide by it.
export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 0,
}

// Half-window size (in candles) requested on each side of a replay cut's
// anchor timestamp. Must stay in sync with ANCHOR_CANDLES_PER_SIDE in
// backend/app/api/kline.py.
export const ANCHOR_SIDE_CANDLES = 5000

export function isPlaybackEligible(tf: Timeframe): boolean {
  return tf !== '1d'
}

export function timeframeRank(tf: Timeframe): number {
  return TIMEFRAMES.indexOf(tf)
}

// Snaps a UTC-seconds timestamp down to the start of the bar that contains
// it for a given timeframe, using the same epoch-aligned bucketing the
// backend uses for intraday bars. Lets data anchored to one timeframe (e.g.
// a marker placed on 5m at 08:35) resolve to the right bar on a coarser
// panel (e.g. the 08:30 bar on 30m). Daily has no fixed bucket width (see
// TIMEFRAME_MS), so it's returned unchanged.
export function alignToBarTime(utcSec: number, tf: Timeframe): number {
  if (tf === '1d') return utcSec
  const bucketMs = TIMEFRAME_MS[tf]
  return (Math.floor((utcSec * 1000) / bucketMs) * bucketMs) / 1000
}

export function findSplitIndex<T>(data: T[], getTime: (item: T) => number, target: number): number {
  let lo = 0
  let hi = data.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (getTime(data[mid]) < target) lo = mid + 1
    else hi = mid
  }
  return lo
}
