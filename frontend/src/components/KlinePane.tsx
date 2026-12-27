import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CANDLE_UP_COLOR, CANDLE_DOWN_COLOR, CHART_BG } from '@/lib/chartColors'
import SubChartResizeHandles from '@/components/SubChartResizeHandles'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { getKline, SYMBOLS, type Candle, type Symbol, type Timeframe } from '@/services/klineApi'
import { TIMEFRAMES, TIMEFRAME_LABELS, TIMEFRAME_MS, ANCHOR_SIDE_CANDLES, alignToBarTime, findSplitIndex, timeframeRank } from '@/lib/timeframe'
import { formatLocalTime } from '@/lib/time'
import SessionMarkerOverlay, { type LocalMarker } from '@/components/SessionMarkerOverlay'
import ChartDrawingOverlay, { DrawingControls, type DrawingTool } from '@/components/ChartDrawingOverlay'
import { useReplay } from '@/context/ReplayContext'
import type { MarkerDirection } from '@/lib/markerTags'

// Historical candlestick + volume pane for ReviewPage - styled after
// TradingPage's live chart card (same dark palette/pill controls/hover
// symbol switcher/副图 sub-chart) but a standalone component, deliberately
// not shared with either LiveTradovateChart (the live-trading execution
// path - see the "Isolate live-trading code" memory) or KlineChart
// (ChartPage's marker-annotation tool, which this is meant to eventually
// replace but shouldn't destabilize in the meantime).
//
// The replay cut/reveal/forming-bar engine below IS ported from KlineChart
// (minus markers/hover-sync/click-to-annotate, which Review doesn't have
// yet) - unlike the live-trading path, ReplayContext is already a generic,
// domain-plain provider designed for exactly this multi-panel registration
// pattern (see its panelId-keyed report*/unregisterPanel calls), so both
// this pane and its own 副图 instance register as two independent panels
// under one shared ReplayProvider (owned by ReviewPage) and stay in sync
// automatically - that's the whole mechanism ChartPage's own multi-panel
// grid already relies on, just reused here for two panes instead of N.

const LAST_PRICE_COLOR = '#6b7280'
const VOLUME_COLOR = '#71717a66'
const RIGHT_MARGIN_BARS = 30
const DEFAULT_VISIBLE_CANDLES = 200
const VOLUME_PANE_STRETCH_FACTOR = 0.2
const POPUP_BG = '#0c0c0e'
const POPUP_BORDER = '#1e1e22'
const POPUP_BORDER_STRONG = '#2a2a30'
const SUBCHART_OPEN_STORAGE_KEY = 'azutrading_review_subchart_open'
const SUBCHART_RECT_STORAGE_KEY = 'azutrading_review_subchart_rect'
const SUBCHART_TIMEFRAME_STORAGE_KEY = 'azutrading_review_subchart_timeframe'
const SUBCHART_SHOW_MARKERS_STORAGE_KEY = 'azutrading_review_subchart_show_markers'

interface HoverInfo {
  time: string
  open: number
  high: number
  low: number
  close: number
}

interface Bar extends CandlestickData {
  volume: number
}

interface FormingBar extends Bar {
  bucketKey: number
}

function toChartData(candles: Candle[]): Bar[] {
  return candles
    .map((c) => ({
      time: Math.floor(c.ts / 1000) as UTCTimestamp,
      open: c.open_price,
      high: c.high_price,
      low: c.low_price,
      close: c.close_price,
      volume: c.volume,
    }))
    .sort((a, b) => (a.time as number) - (b.time as number))
}

function barToVolume(bar: Bar): HistogramData {
  return { time: bar.time, value: bar.volume, color: VOLUME_COLOR }
}

function splitIndex(data: Bar[], cutSec: number): number {
  return findSplitIndex(data, (d) => d.time as number, cutSec)
}

function bucketKeyOf(c: Candle, tf: Timeframe): number {
  return tf === '1d' ? c.trade_date : Math.floor(c.ts / TIMEFRAME_MS[tf])
}

function findNearestBar(data: Bar[], time: number): Bar | null {
  if (data.length === 0) return null
  let lo = 0
  let hi = data.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((data[mid].time as number) <= time) lo = mid
    else hi = mid - 1
  }
  return data[lo]
}

function positionAtEnd(chart: IChartApi, length: number) {
  chart.timeScale().setVisibleLogicalRange({ from: length - DEFAULT_VISIBLE_CANDLES, to: length + RIGHT_MARGIN_BARS })
}

// Keeps at least a sliver of the 副图 sub-chart's drag handle (its full-width
// top strip) on screen, so it can never be dragged somewhere it can't be
// dragged back from - most importantly never above y=0, where the handle
// itself would end up off-screen with nothing left to grab.
const SUBCHART_MIN_VISIBLE = 40
function clampSubChartRect(rect: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const maxX = window.innerWidth - SUBCHART_MIN_VISIBLE
  const minX = SUBCHART_MIN_VISIBLE - rect.width
  const maxY = window.innerHeight - SUBCHART_MIN_VISIBLE
  return { ...rect, x: Math.min(maxX, Math.max(minX, rect.x)), y: Math.min(maxY, Math.max(0, rect.y)) }
}

interface KlineCandlestickPaneProps {
  // Stable per-instance id registered with ReplayContext - "review-main" and
  // "review-sub" below, so both panes' reveal/forming-bar progress and
  // playback-timeframe options stay unified under the one shared context.
  panelId: string
  symbol: Symbol
  timeframe: Timeframe
  onTimeframeChange: (tf: Timeframe) => void
  compact?: boolean
  symbolSwitcher?: ReactNode
  extraControls?: ReactNode
  sessionMarkers?: LocalMarker[]
  onBarClick?: (time: number, price: number) => void
  onMarkerClick?: (id: string) => void
  markerDraft?: { time: number; price: number; direction: MarkerDirection } | null
}

function KlineCandlestickPane({
  panelId,
  symbol,
  timeframe,
  onTimeframeChange,
  compact = false,
  symbolSwitcher,
  extraControls,
  sessionMarkers = [],
  onBarClick,
  onMarkerClick,
  markerDraft = null,
}: KlineCandlestickPaneProps) {
  const {
    replayMode,
    selectingBar,
    cutTs,
    cutVersion,
    playbackTimeframe,
    stepBoundaryMs,
    lastStepBar,
    lastStepBarVersion,
    allPanelsReady,
    jumpToTs,
    getConsumedBarsSince,
    reportFutureCount,
    reportReady,
    reportTimeframe,
    reportLastVisibleBar,
    unregisterPanel,
  } = useReplay()

  // Rect/arrow drawing tools - same as the Trading/Chart pages. Tool
  // selection is per-pane and auto-resets after each shape; shapes persist
  // in localStorage under the 'review' namespace, keyed by panelId+symbol,
  // so the main pane and 副图 keep separate drawings.
  const [drawingTool, setDrawingTool] = useState<DrawingTool>('none')
  const [clearDrawingsSignal, setClearDrawingsSignal] = useState(0)

  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const timeframeRef = useRef<Timeframe>(timeframe)
  timeframeRef.current = timeframe

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMessage, setErrorMessage] = useState('')
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null)
  // Dims everything right of the cursor while "Select Bar" is active, so
  // it's visible which bars a click would cut away - same as KlineChart's
  // hoverMaskX.
  const [hoverMaskX, setHoverMaskX] = useState<number | null>(null)

  // `all` = revealed/visible bars (drives the series), `future` = withheld
  // bars past the cut point, consumed progressively as replay advances.
  // `full` = whatever the last fetch returned, before any cut is applied -
  // same three-ref split as KlineChart's allCandlesRef/futureCandlesRef/
  // fullCandlesRef.
  const allCandlesRef = useRef<Bar[]>([])
  const futureCandlesRef = useRef<Bar[]>([])
  const fullCandlesRef = useRef<Bar[]>([])
  const selectingBarRef = useRef(false)
  const onBarClickRef = useRef(onBarClick)
  onBarClickRef.current = onBarClick
  const allPanelsReadyRef = useRef(false)
  const stepBoundaryMsRef = useRef<number | null>(null)
  const prevReplayModeRef = useRef(false)
  const requestSeqRef = useRef(0)
  const windowBoundaryMsRef = useRef<number | null>(null)
  const refillInFlightRef = useRef(false)
  const formingBarRef = useRef<FormingBar | null>(null)

  const isCoarserThanPlayback = playbackTimeframe !== null && timeframeRank(timeframe) > timeframeRank(playbackTimeframe)

  useEffect(() => {
    selectingBarRef.current = selectingBar
  }, [selectingBar])
  useEffect(() => {
    allPanelsReadyRef.current = allPanelsReady
  }, [allPanelsReady])
  useEffect(() => {
    stepBoundaryMsRef.current = stepBoundaryMs
  }, [stepBoundaryMs])
  useEffect(() => {
    reportTimeframe(panelId, timeframe)
  }, [timeframe])

  // A panel's own-timeframe/playback-granularity relationship changed, so
  // whatever partial bar was being folded no longer applies - re-seed from
  // whatever's already elapsed in the (possibly new) current bucket.
  useEffect(() => {
    formingBarRef.current = null
    seedFormingBar(stepBoundaryMsRef.current)
  }, [timeframe, playbackTimeframe])

  // The anchor window loaded on cut only covers ~ANCHOR_SIDE_CANDLES bars
  // past the cut point - re-anchor on the last played bar and pull the next
  // batch so playback doesn't stop prematurely once that buffer empties.
  function maybeRefillFuture() {
    if (refillInFlightRef.current || timeframe === '1d') return
    const boundary = windowBoundaryMsRef.current
    const lastBar = allCandlesRef.current[allCandlesRef.current.length - 1]
    if (boundary === null || !lastBar) return

    const lastBarMs = (lastBar.time as number) * 1000
    const bucketMs = TIMEFRAME_MS[timeframe]
    if (boundary - lastBarMs > bucketMs * 2) return

    refillInFlightRef.current = true
    const seq = ++requestSeqRef.current
    getKline(symbol, timeframe, { anchorTime: lastBarMs })
      .then((candles) => {
        refillInFlightRef.current = false
        if (seq !== requestSeqRef.current || !seriesRef.current) return
        const more = toChartData(candles).filter((c) => (c.time as number) > (lastBar.time as number))
        if (more.length === 0) return
        futureCandlesRef.current = [...futureCandlesRef.current, ...more]
        windowBoundaryMsRef.current = lastBarMs + ANCHOR_SIDE_CANDLES * bucketMs
        reportFutureCount(panelId, futureCandlesRef.current.length)
      })
      .catch(() => {
        refillInFlightRef.current = false
      })
  }

  // timeframe finer than or equal to playbackTimeframe - already-complete
  // pre-fetched bars, just reveal everything up to the step boundary.
  function revealUpTo(boundaryMs: number) {
    if (!seriesRef.current) return
    const idx = splitIndex(futureCandlesRef.current, Math.floor(boundaryMs / 1000))
    if (idx === 0) {
      // Nothing buffered to reveal right now. If the buffer's merely empty
      // (not just "nothing new yet"), keep retrying the refill every tick
      // instead of giving up - otherwise a single refill that's slow or
      // misses its window (e.g. still in flight, or the boundary check
      // below briefly fails) permanently stalls this pane even though the
      // shared step-stream (and any other registered panel) keeps advancing.
      if (futureCandlesRef.current.length === 0) maybeRefillFuture()
      return
    }
    const toReveal = futureCandlesRef.current.slice(0, idx)
    futureCandlesRef.current = futureCandlesRef.current.slice(idx)
    allCandlesRef.current = [...allCandlesRef.current, ...toReveal]
    toReveal.forEach((bar) => {
      seriesRef.current!.update(bar)
      volumeSeriesRef.current?.update(barToVolume(bar))
    })
    reportLastVisibleBar(panelId, timeframe, allCandlesRef.current[allCandlesRef.current.length - 1].time as number)
    reportFutureCount(panelId, futureCandlesRef.current.length)
    if (futureCandlesRef.current.length === 0) maybeRefillFuture()
  }

  useEffect(() => {
    if (!isCoarserThanPlayback && stepBoundaryMs !== null) revealUpTo(stepBoundaryMs)
  }, [stepBoundaryMs])

  // timeframe coarser than playbackTimeframe - fold each incoming step-stream
  // bar into a locally-built forming bar until the bucket seals (replaced by
  // the authoritative pre-fetched bar once the next chunk belongs to a
  // different bucket).
  // Seals the forming bucket with the authoritative pre-fetched bar(s) once a
  // step-stream bar lands in a later bucket (starting at newBucketSec).
  // Every buffered bar before the new bucket is revealed, not just the first:
  // tick playback can skip whole buckets (silent-stretch jumps, or Databento
  // vs local-bar mismatches), and a skipped bar left at the head of the
  // buffer would otherwise be sealed later, behind a newer forming bar -
  // lightweight-charts throws "Cannot update oldest data" on that.
  // Returns the time of the last bar now on the series.
  function sealForming(newBucketSec: number): number | null {
    const forming = formingBarRef.current
    const buf = futureCandlesRef.current
    // Daily bars have no fixed bucket alignment (see alignToBarTime), so the
    // forming bar's time is the first step bar's - just seal one bar there.
    const take = timeframe === '1d' ? Math.min(1, buf.length) : splitIndex(buf, newBucketSec)
    const sealed = buf.slice(0, take)
    if (take > 0) futureCandlesRef.current = buf.slice(take)
    // Never update anything older than what's already drawn.
    const prevAll = allCandlesRef.current
    const lastDrawn = Math.max(
      prevAll.length > 0 ? (prevAll[prevAll.length - 1].time as number) : -Infinity,
      forming ? (forming.time as number) : -Infinity,
    )
    // The forming bar itself is replaceable (same time), and in the 1d case
    // the real daily bar may start slightly before the first tick.
    const minTime = forming ? Math.min(forming.time as number, lastDrawn) : lastDrawn
    const usable = sealed.filter((b) => (b.time as number) >= minTime)
    if (usable.length > 0 && timeframe === '1d' && forming && (usable[0].time as number) < (forming.time as number)) {
      // Real daily bar starts before the tick-built one: swap it in wholesale.
      allCandlesRef.current = [...prevAll.filter((b) => (b.time as number) < (usable[0].time as number)), ...usable]
      seriesRef.current?.setData(allCandlesRef.current)
      volumeSeriesRef.current?.setData(allCandlesRef.current.map(barToVolume))
    } else if (usable.length > 0) {
      const firstSec = usable[0].time as number
      allCandlesRef.current = [...prevAll.filter((b) => (b.time as number) < firstSec), ...usable]
      usable.forEach((bar) => {
        seriesRef.current?.update(bar)
        volumeSeriesRef.current?.update(barToVolume(bar))
      })
    } else if (forming && !prevAll.some((b) => (b.time as number) === (forming.time as number))) {
      // No real bar for this bucket - keep the tick-built one as history.
      const { bucketKey: _bucketKey, ...bar } = forming
      allCandlesRef.current = [...prevAll, bar]
    }
    reportFutureCount(panelId, futureCandlesRef.current.length)
    if (futureCandlesRef.current.length === 0) maybeRefillFuture()
    const all = allCandlesRef.current
    return all.length > 0 ? (all[all.length - 1].time as number) : null
  }

  useEffect(() => {
    if (!isCoarserThanPlayback || lastStepBar === null || !seriesRef.current) return
    const key = bucketKeyOf(lastStepBar, timeframe)
    const forming = formingBarRef.current
    const isNewBucket = forming === null || forming.bucketKey !== key
    const stepSec = Math.floor(lastStepBar.ts / 1000)
    let newTime = alignToBarTime(stepSec, timeframe)
    let lastDrawn: number | null = null
    if (forming !== null && isNewBucket) lastDrawn = sealForming(newTime)
    else if (allCandlesRef.current.length > 0) lastDrawn = allCandlesRef.current[allCandlesRef.current.length - 1].time as number
    if (isNewBucket && timeframe === '1d') {
      // Use the real daily bar's start when it's next in the buffer, so the
      // seal later replaces this bar instead of landing before it.
      const head = futureCandlesRef.current[0]
      if (head && (head.time as number) <= stepSec && (lastDrawn === null || (head.time as number) > lastDrawn)) newTime = head.time as number
    }
    const next: FormingBar = isNewBucket
      ? {
          time: newTime as UTCTimestamp,
          open: lastStepBar.open_price,
          high: lastStepBar.high_price,
          low: lastStepBar.low_price,
          close: lastStepBar.close_price,
          volume: lastStepBar.volume,
          bucketKey: key,
        }
      : {
          ...forming!,
          high: Math.max(forming!.high, lastStepBar.high_price),
          low: Math.min(forming!.low, lastStepBar.low_price),
          close: lastStepBar.close_price,
          volume: forming!.volume + lastStepBar.volume,
        }
    // Last-resort guard: a forming bar behind what's drawn can't be shown
    // (lightweight-charts would throw and blank the page) - drop the step.
    if (isNewBucket && lastDrawn !== null && (next.time as number) < lastDrawn) return
    formingBarRef.current = next
    seriesRef.current.update(next)
    volumeSeriesRef.current?.update(barToVolume(next))
  }, [lastStepBarVersion])

  // Re-attempt the seed once the context's step-stream catches up to a new
  // cut/playbackTimeframe - see KlineChart's identical comment on this same
  // pattern for why it reacts to stepBoundaryMs rather than cutTs directly.
  useEffect(() => {
    seedFormingBar(stepBoundaryMs)
  }, [stepBoundaryMs])

  // Exiting replay mode restores the withheld future bars instead of
  // leaving them hidden.
  useEffect(() => {
    if (prevReplayModeRef.current && !replayMode) {
      const all = allCandlesRef.current
      const future = futureCandlesRef.current
      const dedupedAll =
        all.length > 0 && future.length > 0 && (all[all.length - 1].time as number) === (future[0].time as number) ? all.slice(0, -1) : all
      const restored = [...dedupedAll, ...future]
      allCandlesRef.current = restored
      futureCandlesRef.current = []
      seriesRef.current?.setData(restored)
      volumeSeriesRef.current?.setData(restored.map(barToVolume))
      reportFutureCount(panelId, 0)
    }
    prevReplayModeRef.current = replayMode
  }, [replayMode])

  function applyLocalCut(ts: number | null) {
    if (!seriesRef.current || !chartRef.current) return
    const full = fullCandlesRef.current
    let visible: Bar[]
    let future: Bar[]

    if (ts === null) {
      visible = full
      future = []
    } else {
      const cutSec = Math.floor(ts / 1000)
      const splitSec = isCoarserThanPlayback
        ? timeframe === '1d'
          ? ((findNearestBar(full, cutSec)?.time as number | undefined) ?? cutSec)
          : alignToBarTime(cutSec, timeframe)
        : cutSec
      const idx = splitIndex(full, splitSec)
      visible = full.slice(0, idx)
      future = full.slice(idx)
    }

    allCandlesRef.current = visible
    futureCandlesRef.current = future
    if (ts !== null && visible.length > 0) {
      reportLastVisibleBar(panelId, timeframe, visible[visible.length - 1].time as number)
    }
    reportFutureCount(panelId, future.length)
    seriesRef.current.setData(visible)
    volumeSeriesRef.current?.setData(visible.map(barToVolume))
    positionAtEnd(chartRef.current, visible.length)
  }

  // Seeds formingBarRef with the true partial aggregate of the current
  // (isCoarserThanPlayback) bucket's already-elapsed sub-bars.
  function seedFormingBar(boundaryMs: number | null) {
    if (!isCoarserThanPlayback || boundaryMs === null || !seriesRef.current) return
    if (formingBarRef.current !== null) return

    let elapsed: Candle[]
    let bucketStartSec: number
    if (timeframe === '1d') {
      const consumed = getConsumedBarsSince(0).filter((c) => c.ts < boundaryMs)
      if (consumed.length === 0) return
      const tradeDate = consumed[consumed.length - 1].trade_date
      elapsed = consumed.filter((c) => c.trade_date === tradeDate)
      bucketStartSec = Math.floor(elapsed[0].ts / 1000)
    } else {
      bucketStartSec = alignToBarTime(Math.floor(boundaryMs / 1000), timeframe)
      const bucketStartMs = bucketStartSec * 1000
      if (bucketStartMs >= boundaryMs) return
      elapsed = getConsumedBarsSince(bucketStartMs).filter((c) => c.ts < boundaryMs)
      if (elapsed.length === 0) return
    }
    const lastVisible = allCandlesRef.current[allCandlesRef.current.length - 1]
    if (lastVisible && bucketStartSec <= (lastVisible.time as number)) return
    const seeded: FormingBar = {
      time: bucketStartSec as UTCTimestamp,
      open: elapsed[0].open_price,
      high: Math.max(...elapsed.map((c) => c.high_price)),
      low: Math.min(...elapsed.map((c) => c.low_price)),
      close: elapsed[elapsed.length - 1].close_price,
      volume: elapsed.reduce((sum, c) => sum + c.volume, 0),
      bucketKey: bucketKeyOf(elapsed[0], timeframe),
    }
    formingBarRef.current = seeded
    allCandlesRef.current = [...allCandlesRef.current, seeded]
    seriesRef.current.update(seeded)
    volumeSeriesRef.current?.update(barToVolume(seeded))
  }

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: CHART_BG },
        textColor: '#a3a3a3',
        panes: { separatorColor: '#1f2937', separatorHoverColor: 'rgba(55, 65, 81, 0.5)' },
      },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      localization: {
        timeFormatter: (time: number) => formatLocalTime(time, timeframeRef.current === '1d' ? 'date' : 'datetime'),
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(156, 163, 175, 0.35)', labelBackgroundColor: '#4b5563' },
        horzLine: { color: 'rgba(156, 163, 175, 0.35)', labelBackgroundColor: '#4b5563' },
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#262626',
        tickMarkFormatter: (time: number) => formatLocalTime(time, timeframeRef.current === '1d' ? 'date' : 'time'),
      },
      rightPriceScale: { borderColor: '#262626' },
    })
    const series = chart.addSeries(CandlestickSeries, {
      upColor: CANDLE_UP_COLOR,
      downColor: CANDLE_DOWN_COLOR,
      borderVisible: false,
      wickUpColor: CANDLE_UP_COLOR,
      wickDownColor: CANDLE_DOWN_COLOR,
      priceLineColor: LAST_PRICE_COLOR,
    })

    const volumePane = chart.addPane()
    volumePane.setStretchFactor(VOLUME_PANE_STRETCH_FACTOR)
    const volumeSeries = chart.addSeries(
      HistogramSeries,
      {
        priceScaleId: 'right',
        priceFormat: { type: 'custom', formatter: (val: number) => Math.round(val).toLocaleString() },
        lastValueVisible: false,
        priceLineVisible: false,
      },
      1,
    )
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0 }, autoScale: true, visible: true, minimumWidth: 60 })
    volumeSeriesRef.current = volumeSeries

    chart.subscribeCrosshairMove((param) => {
      if (param.point === undefined || !param.time || param.point.x < 0 || param.point.y < 0) {
        setHoverInfo(null)
        setHoverMaskX(null)
        return
      }
      setHoverMaskX(selectingBarRef.current ? param.point.x : null)
      const data = param.seriesData.get(series) as CandlestickData | undefined
      if (!data || data.open === undefined) {
        setHoverInfo(null)
        return
      }
      setHoverInfo({
        time: formatLocalTime(param.time as number, timeframeRef.current === '1d' ? 'date' : 'datetime'),
        open: data.open,
        high: data.high,
        low: data.low,
        close: data.close,
      })
    })

    // "Select Bar" (ReplayToolbar) - clicking a candle while active sets the
    // shared cut point every registered panel reveals/folds from.
    chart.subscribeClick((param) => {
      if (selectingBarRef.current) {
        if (!allPanelsReadyRef.current) return
        if (param.time === undefined || param.time === null) return
        jumpToTs((param.time as number) * 1000)
        return
      }
      // Otherwise: marker creation (same hit rule as ChartPage - the click
      // must land within the candle's high/low). Daily bars can't carry
      // markers (they're not epoch-aligned, see SessionMarkerOverlay).
      const handler = onBarClickRef.current
      if (!handler || timeframeRef.current === '1d') return
      if (!param.point || param.time === undefined || param.time === null) return
      const data = param.seriesData.get(series) as CandlestickData | undefined
      if (!data || data.high === undefined) return
      const price = series.coordinateToPrice(param.point.y)
      if (price === null || price < data.low || price > data.high) return
      handler(param.time as number, Number(price))
    })

    chartRef.current = chart
    seriesRef.current = series
    return () => {
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
      volumeSeriesRef.current = null
      unregisterPanel(panelId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Tracks the last cutVersion THIS panel has already applied a fetch for,
  // so a brand-new cut (jumpToTs bumping cutVersion) can be told apart from
  // this panel merely joining/resuming an already-stable one (mount, or a
  // symbol/timeframe switch with the cut unchanged).
  const appliedCutVersionRef = useRef<number | null>(null)

  // Fetch whenever symbol/timeframe switches, or a new cut lands (anchored
  // at the cut point instead of "now" when one's set) - mirrors KlineChart's
  // identical effect.
  useEffect(() => {
    const seq = ++requestSeqRef.current
    setStatus('loading')
    reportReady(panelId, false)

    const ts = cutTs
    // A fresh cut means ReplayContext's own step-stream is (intentionally)
    // still anchored at the *previous* cut's stepBoundaryMs until its own
    // re-fetch resolves (see its [cutTs,cutVersion,playbackTimeframe]
    // effect) - trusting stepBoundaryMsRef as a catch-up hint here would
    // apply the wrong boundary. Only use it when this panel is joining an
    // already-stable cut (its own first mount, or an unrelated
    // symbol/timeframe change) rather than reacting to the cut itself.
    const isFreshCut = ts !== null && appliedCutVersionRef.current !== null && appliedCutVersionRef.current !== cutVersion
    appliedCutVersionRef.current = cutVersion
    const req = timeframe === '1d' ? getKline(symbol, '1d') : getKline(symbol, timeframe, ts !== null ? { anchorTime: ts } : undefined)

    req
      .then((candles) => {
        if (seq !== requestSeqRef.current || !seriesRef.current || !chartRef.current) return
        fullCandlesRef.current = toChartData(candles)
        windowBoundaryMsRef.current = timeframe !== '1d' && ts !== null ? ts + ANCHOR_SIDE_CANDLES * TIMEFRAME_MS[timeframe] : null
        formingBarRef.current = null
        // Catch up to wherever playback currently is, not just the original
        // cut point, so a newly-opened/retargeted panel (e.g. the 副图
        // sub-chart just opened mid-playback) matches the other panel - but
        // never for a fresh cut, see isFreshCut above.
        const catchUpTs = isFreshCut ? ts : stepBoundaryMsRef.current ?? ts
        applyLocalCut(catchUpTs)
        seedFormingBar(catchUpTs)
        setStatus('ready')
        reportReady(panelId, true)
      })
      .catch((err: unknown) => {
        if (seq !== requestSeqRef.current) return
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load kline')
        setStatus('error')
      })
  }, [symbol, timeframe, cutTs, cutVersion])

  return (
    <div className="relative h-full w-full">
      {/* isolate: lightweight-charts gives its pane-separator drag handle an
          inline z-index:50 with no stacking context around it, so without
          this it competes at page level and pokes through the fixed z-40 副图. */}
      <div ref={containerRef} className="isolate h-full w-full" />
      {selectingBar && hoverMaskX !== null && (
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10" style={{ left: hoverMaskX, backgroundColor: 'rgba(0, 0, 0, 0.5)' }} />
      )}
      <SessionMarkerOverlay
        chart={chartRef.current}
        series={seriesRef.current}
        containerEl={containerRef.current}
        markers={sessionMarkers}
        timeframe={timeframe}
        onMarkerClick={onMarkerClick}
        draft={markerDraft}
      />
      <ChartDrawingOverlay
        paneId={panelId}
        storageNamespace="review"
        symbol={symbol}
        chart={chartRef.current}
        series={seriesRef.current}
        containerEl={containerRef.current}
        timeframe={timeframe}
        activeTool={drawingTool}
        onToolComplete={() => setDrawingTool('none')}
        clearAllSignal={clearDrawingsSignal}
      />
      {/* Bottom-right, clear of the price axis and time axis. */}
      <div className={`absolute z-30 flex items-center gap-1.5 ${compact ? 'bottom-8 right-16' : 'bottom-10 right-20'}`}>
        <DrawingControls
          activeTool={drawingTool}
          onSelectTool={(tool) => setDrawingTool((prev) => (prev === tool ? 'none' : tool))}
          onClearAll={() => setClearDrawingsSignal((n) => n + 1)}
          compact={compact}
        />
      </div>
      <div className={`absolute z-10 flex items-center gap-3 ${compact ? 'top-2 left-2' : 'top-3 left-3'}`}>
        {symbolSwitcher}
        <div className="flex space-x-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => onTimeframeChange(tf)}
              className={compact ? 'h-5 w-8 cursor-pointer rounded-md text-[10px] font-medium transition-colors' : 'h-6 w-10 cursor-pointer rounded-lg text-xs font-medium transition-colors'}
              style={
                timeframe === tf
                  ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' }
                  : { backgroundColor: '#202024', color: '#979799', border: compact ? '1px solid #2A282E' : '2px solid #2A282E' }
              }
              onMouseEnter={(e) => {
                if (timeframe !== tf) e.currentTarget.style.backgroundColor = '#2A282E'
              }}
              onMouseLeave={(e) => {
                if (timeframe !== tf) e.currentTarget.style.backgroundColor = '#202024'
              }}
            >
              {TIMEFRAME_LABELS[tf]}
            </button>
          ))}
        </div>
        {extraControls}
        {hoverInfo && (
          <div className={`pointer-events-none font-mono ${compact ? 'text-[10px]' : 'text-xs'}`} style={{ color: '#9ca3af' }}>
            <span style={{ color: '#e5e7eb' }}>{hoverInfo.time}</span>{' '}
            <span>O </span>
            <span style={{ color: '#e5e7eb' }}>{hoverInfo.open.toFixed(2)}</span>{' '}
            <span>H </span>
            <span style={{ color: '#e5e7eb' }}>{hoverInfo.high.toFixed(2)}</span>{' '}
            <span>L </span>
            <span style={{ color: '#e5e7eb' }}>{hoverInfo.low.toFixed(2)}</span>{' '}
            <span>C </span>
            <span style={{ color: '#e5e7eb' }}>{hoverInfo.close.toFixed(2)}</span>
          </div>
        )}
      </div>
      {status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 bg-neutral-950/60 text-neutral-400">
          <div className={compact ? 'h-3 w-3 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-200' : 'h-4 w-4 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-200'} />
          {!compact && (
            <>
              Loading {symbol} {TIMEFRAME_LABELS[timeframe]}…
            </>
          )}
        </div>
      )}
      {status === 'error' && (
        <div className={`pointer-events-none absolute z-10 text-red-400 ${compact ? 'bottom-2 left-2 right-2 text-[10px]' : 'bottom-2 left-3 right-3 text-xs'}`}>{errorMessage}</div>
      )}
    </div>
  )
}

interface KlinePaneProps {
  symbol: Symbol
  onSymbolChange: (symbol: Symbol) => void
  timeframe: Timeframe
  onTimeframeChange: (tf: Timeframe) => void
  sessionMarkers?: LocalMarker[]
  showMarkers?: boolean
  onShowMarkersChange?: (show: boolean) => void
  onBarClick?: (time: number, price: number) => void
  onMarkerClick?: (id: string) => void
  markerDraft?: { time: number; price: number; direction: MarkerDirection } | null
}

export default function KlinePane({
  symbol,
  onSymbolChange,
  timeframe,
  onTimeframeChange,
  sessionMarkers = [],
  showMarkers = true,
  onShowMarkersChange,
  onBarClick,
  onMarkerClick,
  markerDraft = null,
}: KlinePaneProps) {
  const symbolSwitcher = (
    <div className="group relative">
      <button className="flex h-6 cursor-pointer items-center gap-1 rounded-lg px-3 text-xs font-medium transition-colors" style={{ backgroundColor: 'var(--color-brand)', color: '#ffffff' }}>
        {symbol}
        <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.3">
          <path d="M1.5 3L4 5.5L6.5 3" />
        </svg>
      </button>
      {SYMBOLS.filter((s) => s !== symbol).length > 0 && (
        <div className="absolute top-full left-0 z-20 hidden flex-col gap-1 pt-1 group-hover:flex">
          {SYMBOLS.filter((s) => s !== symbol).map((s) => (
            <button
              key={s}
              onClick={() => onSymbolChange(s)}
              className="flex h-6 cursor-pointer items-center justify-center rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors"
              style={{ backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = '#2A282E'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = '#202024'
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )

  // 副图 (sub-chart) floating dialog - same drag/resize mechanics and
  // default rect as TradingPage's live chart card. Its own independent
  // timeframe, but registers under the same ReplayProvider as the main
  // pane (panelId "review-sub"), so replay/cut/reveal stays in sync with it.
  const [subChartOpen, setSubChartOpen] = useState(() => localStorage.getItem(SUBCHART_OPEN_STORAGE_KEY) === '1')
  const [subChartRect, setSubChartRect] = useState(() => {
    const stored = localStorage.getItem(SUBCHART_RECT_STORAGE_KEY)
    if (stored) {
      try {
        return clampSubChartRect(JSON.parse(stored) as { x: number; y: number; width: number; height: number })
      } catch {
        // fall through to default
      }
    }
    return { x: 120, y: 120, width: 460, height: 320 }
  })
  const [subTimeframe, setSubTimeframe] = useState<Timeframe>(() => {
    const stored = localStorage.getItem(SUBCHART_TIMEFRAME_STORAGE_KEY)
    return (stored as Timeframe) || '30m'
  })
  const [subShowMarkers, setSubShowMarkers] = useState(() => localStorage.getItem(SUBCHART_SHOW_MARKERS_STORAGE_KEY) !== 'false')
  const subChartDragRef = useRef<{ startX: number; startY: number; startRectX: number; startRectY: number } | null>(null)

  function toggleSubChartOpen() {
    setSubChartOpen((prev) => {
      const next = !prev
      localStorage.setItem(SUBCHART_OPEN_STORAGE_KEY, next ? '1' : '0')
      return next
    })
  }

  function closeSubChart() {
    setSubChartOpen(false)
    localStorage.setItem(SUBCHART_OPEN_STORAGE_KEY, '0')
  }

  useEffect(() => {
    localStorage.setItem(SUBCHART_RECT_STORAGE_KEY, JSON.stringify(subChartRect))
  }, [subChartRect])

  function changeSubTimeframe(tf: Timeframe) {
    setSubTimeframe(tf)
    localStorage.setItem(SUBCHART_TIMEFRAME_STORAGE_KEY, tf)
  }

  function toggleSubShowMarkers() {
    setSubShowMarkers((prev) => {
      const next = !prev
      localStorage.setItem(SUBCHART_SHOW_MARKERS_STORAGE_KEY, next ? 'true' : 'false')
      return next
    })
  }

  function startSubChartDrag(e: React.MouseEvent) {
    e.preventDefault()
    subChartDragRef.current = { startX: e.clientX, startY: e.clientY, startRectX: subChartRect.x, startRectY: subChartRect.y }
    const handleMove = (ev: MouseEvent) => {
      const drag = subChartDragRef.current
      if (!drag) return
      setSubChartRect((prev) =>
        clampSubChartRect({ ...prev, x: drag.startRectX + (ev.clientX - drag.startX), y: drag.startRectY + (ev.clientY - drag.startY) }),
      )
    }
    const handleUp = () => {
      subChartDragRef.current = null
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }


  return (
    <div className="relative flex h-full w-full flex-col rounded-2xl border border-gray-800" style={{ backgroundColor: CHART_BG }}>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-t-2xl">
        <KlineCandlestickPane
          panelId="review-main"
          symbol={symbol}
          timeframe={timeframe}
          onTimeframeChange={onTimeframeChange}
          symbolSwitcher={symbolSwitcher}
          sessionMarkers={showMarkers ? sessionMarkers : []}
          onBarClick={onBarClick}
          onMarkerClick={onMarkerClick}
          markerDraft={markerDraft}
          extraControls={
            <>
              <button
                onClick={() => onShowMarkersChange?.(!showMarkers)}
                title={showMarkers ? '隐藏 Marker 标记' : '显示 Marker 标记'}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg transition-colors"
                style={showMarkers ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' } : { backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }}
              >
                <svg width="10" height="10" viewBox="0 0 10 10" strokeLinejoin="round">
                  <line x1="2" y1="0.5" x2="2" y2="9.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                  <path d="M2 1H8.5L7 3.25L8.5 5.5H2Z" fill={showMarkers ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1" />
                </svg>
              </button>
              <button
                onClick={toggleSubChartOpen}
                title={subChartOpen ? '关闭副图' : '打开副图'}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg transition-colors"
                style={subChartOpen ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' } : { backgroundColor: '#202024', color: '#979799', border: '2px solid #2A282E' }}
              >
                <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <rect x="0.5" y="0.5" width="10" height="10" rx="1" />
                  <rect x="4.5" y="4.5" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
                </svg>
              </button>
            </>
          }
        />
      </div>
      {/* z-40: above the main pane's own layers (z-10..30) but below every
          dialog/popup (Dialog + calendars z-50, marker popups z-10050), so
          the floating 副图 never covers them. */}
      {subChartOpen && (
        <div
          className="fixed z-40 flex flex-col overflow-hidden rounded-2xl shadow-2xl"
          style={{ left: subChartRect.x, top: subChartRect.y, width: subChartRect.width, height: subChartRect.height, backgroundColor: POPUP_BG, border: `1px solid ${POPUP_BORDER}` }}
        >
          <div onMouseDown={startSubChartDrag} className="h-2 shrink-0 cursor-move" style={{ borderBottom: `1px solid ${POPUP_BORDER}` }} />
          <div className="relative min-h-0 flex-1 p-1">
            <KlineCandlestickPane
              panelId="review-sub"
              symbol={symbol}
              timeframe={subTimeframe}
              onTimeframeChange={changeSubTimeframe}
              compact
              sessionMarkers={subShowMarkers ? sessionMarkers : []}
              onBarClick={onBarClick}
              onMarkerClick={onMarkerClick}
              markerDraft={markerDraft}
              extraControls={
                <button
                  onClick={toggleSubShowMarkers}
                  title={subShowMarkers ? '隐藏 Marker 标记' : '显示 Marker 标记'}
                  className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md transition-colors"
                  style={
                    subShowMarkers
                      ? { backgroundColor: 'var(--color-brand)', color: '#ffffff' }
                      : { backgroundColor: '#202024', color: '#979799', border: '1px solid #2A282E' }
                  }
                >
                  <svg width="9" height="9" viewBox="0 0 10 10" strokeLinejoin="round">
                    <line x1="2" y1="0.5" x2="2" y2="9.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                    <path d="M2 1H8.5L7 3.25L8.5 5.5H2Z" fill={subShowMarkers ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1" />
                  </svg>
                </button>
              }
            />
            <button
              onClick={closeSubChart}
              className="absolute top-1.5 right-1.5 z-30 flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-xs"
              style={{ backgroundColor: '#202024', color: '#979799', border: '1px solid #2A282E' }}
            >
              ✕
            </button>
          </div>
          <SubChartResizeHandles rect={subChartRect} onRectChange={setSubChartRect} color={POPUP_BORDER_STRONG} />
        </div>
      )}
    </div>
  )
}
