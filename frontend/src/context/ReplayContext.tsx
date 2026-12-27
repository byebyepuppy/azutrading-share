import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { getKline, getTradeDates, type Candle, type Symbol, type Timeframe } from '@/services/klineApi'
import { ANCHOR_SIDE_CANDLES, TIMEFRAME_MS, findSplitIndex, isPlaybackEligible, timeframeRank } from '@/lib/timeframe'

export const SPEEDS = [1, 3, 5, 10] as const
const SPEED_STORAGE_KEY = 'azutrading_chart_speed'

interface ReplayContextValue {
  symbol: Symbol
  replayMode: boolean
  selectingBar: boolean
  playing: boolean
  speed: (typeof SPEEDS)[number]
  selectedDate: number | null
  availableDates: Set<number>
  cutTs: number | null
  cutVersion: number
  playbackTimeframe: Timeframe | null
  playbackTimeframeOptions: Timeframe[]
  stepBoundaryMs: number | null
  lastStepBar: Candle | null
  lastStepBarVersion: number
  displayTimeSec: number | null
  anyFutureLeft: boolean
  allPanelsReady: boolean
  hoverTime: number | null
  hoverPrice: number | null
  hoverSourceId: string | null
  setHover: (panelId: string, time: number | null, price?: number) => void
  toggleReplay: () => void
  setSelectingBar: (v: boolean) => void
  setSpeed: (v: (typeof SPEEDS)[number]) => void
  setPlaying: (v: boolean) => void
  setPlaybackTimeframe: (tf: Timeframe) => void
  jumpToDate: (yyyymmdd: number) => void
  jumpToTs: (ts: number) => void
  step: () => void
  getConsumedBarsSince: (fromMs: number) => Candle[]
  reportFutureCount: (panelId: string, count: number) => void
  reportReady: (panelId: string, ready: boolean) => void
  reportTimeframe: (panelId: string, tf: Timeframe) => void
  reportLastVisibleBar: (panelId: string, tf: Timeframe, timeSec: number) => void
  unregisterPanel: (panelId: string) => void
}

const ReplayContext = createContext<ReplayContextValue | null>(null)

export function ReplayProvider({
  symbol,
  children,
}: {
  symbol: Symbol
  children: ReactNode
}) {
  const [replayMode, setReplayMode] = useState(false)
  const [selectingBar, setSelectingBar] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeedState] = useState<(typeof SPEEDS)[number]>(() => {
    const stored = Number(localStorage.getItem(SPEED_STORAGE_KEY))
    return (SPEEDS as readonly number[]).includes(stored) ? (stored as (typeof SPEEDS)[number]) : 1
  })
  const [selectedDate, setSelectedDate] = useState<number | null>(null)
  const [availableDates, setAvailableDates] = useState<Set<number>>(new Set())
  const [cutTs, setCutTs] = useState<number | null>(null)
  const [cutVersion, setCutVersion] = useState(0)
  const futureCountsRef = useRef<Record<string, number>>({})
  const [anyFutureLeft, setAnyFutureLeft] = useState(false)
  const panelReadyRef = useRef<Record<string, boolean>>({})
  const [allPanelsReady, setAllPanelsReady] = useState(true)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [hoverPrice, setHoverPrice] = useState<number | null>(null)
  const [hoverSourceId, setHoverSourceId] = useState<string | null>(null)
  const hoverSourceRef = useRef<string | null>(null)

  const lastVisibleBarsRef = useRef<Record<string, { tf: Timeframe; timeSec: number }>>({})
  const [displayTimeSec, setDisplayTimeSec] = useState<number | null>(null)

  const activeTimeframesRef = useRef<Record<string, Timeframe>>({})
  const [playbackTimeframeOptions, setPlaybackTimeframeOptions] = useState<Timeframe[]>([])
  const [playbackTimeframe, setPlaybackTimeframeState] = useState<Timeframe | null>(null)
  const playbackTimeframeRef = useRef<Timeframe | null>(null)
  const userSelectedPlaybackTimeframeRef = useRef(false)

  function applyPlaybackTimeframe(tf: Timeframe | null) {
    playbackTimeframeRef.current = tf
    setPlaybackTimeframeState(tf)
  }

  const stepStreamRef = useRef<Candle[]>([])
  const stepCursorRef = useRef(0)
  const stepWindowBoundaryMsRef = useRef<number | null>(null)
  const stepRefillInFlightRef = useRef(false)
  const stepRequestSeqRef = useRef(0)
  const [stepBoundaryMs, setStepBoundaryMs] = useState<number | null>(null)
  const [lastStepBar, setLastStepBar] = useState<Candle | null>(null)
  const [lastStepBarVersion, setLastStepBarVersion] = useState(0)
  const lastStepBarRef = useRef<Candle | null>(null)
  useEffect(() => {
    lastStepBarRef.current = lastStepBar
  }, [lastStepBar])

  useEffect(() => {
    getTradeDates(symbol)
      .then((dates) => setAvailableDates(new Set(dates)))
      .catch(() => setAvailableDates(new Set()))
  }, [symbol])

  function recomputePlaybackOptions() {
    const distinct = [...new Set(Object.values(activeTimeframesRef.current))]
      .filter(isPlaybackEligible)
      .sort((a, b) => timeframeRank(a) - timeframeRank(b))
    setPlaybackTimeframeOptions(distinct)

    const current = playbackTimeframeRef.current
    if (userSelectedPlaybackTimeframeRef.current && current !== null && distinct.includes(current)) {
      return
    }
    userSelectedPlaybackTimeframeRef.current = false
    applyPlaybackTimeframe(distinct[0] ?? null)
  }

  function reportTimeframe(panelId: string, tf: Timeframe) {
    activeTimeframesRef.current = { ...activeTimeframesRef.current, [panelId]: tf }
    recomputePlaybackOptions()
  }

  function setPlaybackTimeframe(tf: Timeframe) {
    if (!playbackTimeframeOptions.includes(tf)) return
    userSelectedPlaybackTimeframeRef.current = true
    applyPlaybackTimeframe(tf)
  }

  function maybeRefillStepStream() {
    const tf = playbackTimeframeRef.current
    if (stepRefillInFlightRef.current || tf === null) return
    const boundary = stepWindowBoundaryMsRef.current
    const lastBar = stepStreamRef.current[stepStreamRef.current.length - 1]
    if (boundary === null || !lastBar) return

    const bucketMs = TIMEFRAME_MS[tf]
    if (boundary - lastBar.ts > bucketMs * 2) return

    stepRefillInFlightRef.current = true
    const seq = ++stepRequestSeqRef.current
    getKline(symbol, tf, { anchorTime: lastBar.ts })
      .then((candles) => {
        stepRefillInFlightRef.current = false
        if (seq !== stepRequestSeqRef.current) return
        const more = [...candles].sort((a, b) => a.ts - b.ts).filter((c) => c.ts > lastBar.ts)
        if (more.length === 0) return
        stepStreamRef.current = [...stepStreamRef.current, ...more]
        stepWindowBoundaryMsRef.current = lastBar.ts + ANCHOR_SIDE_CANDLES * bucketMs
        setStepBoundaryMs(stepStreamRef.current[stepCursorRef.current]?.ts ?? null)
      })
      .catch(() => {
        stepRefillInFlightRef.current = false
      })
  }

  useEffect(() => {
    const seq = ++stepRequestSeqRef.current
    if (cutTs === null || playbackTimeframe === null) {
      stepStreamRef.current = []
      stepCursorRef.current = 0
      stepWindowBoundaryMsRef.current = null
      setStepBoundaryMs(cutTs)
      return
    }
    stepStreamRef.current = []
    stepCursorRef.current = 0
    stepWindowBoundaryMsRef.current = null

    const progress = lastStepBarRef.current
    const fetchAnchor = progress?.ts ?? cutTs
    const cursorTarget = progress !== null ? progress.ts + 1 : cutTs
    getKline(symbol, playbackTimeframe, { anchorTime: fetchAnchor }).then((candles) => {
      if (seq !== stepRequestSeqRef.current) return
      const sorted = [...candles].sort((a, b) => a.ts - b.ts)
      stepStreamRef.current = sorted
      stepCursorRef.current = findSplitIndex(sorted, (c) => c.ts, cursorTarget)
      stepWindowBoundaryMsRef.current = fetchAnchor + ANCHOR_SIDE_CANDLES * TIMEFRAME_MS[playbackTimeframe]
      setStepBoundaryMs(sorted[stepCursorRef.current]?.ts ?? null)
    })
  }, [symbol, cutTs, cutVersion, playbackTimeframe])

  function tick() {
    const bar = stepStreamRef.current[stepCursorRef.current]
    if (!bar) return
    stepCursorRef.current += 1
    setLastStepBar(bar)
    setLastStepBarVersion((v) => v + 1)
    setStepBoundaryMs(stepStreamRef.current[stepCursorRef.current]?.ts ?? null)
    if (stepCursorRef.current >= stepStreamRef.current.length) maybeRefillStepStream()
  }

  useEffect(() => {
    if (!playing) return
    const id = setInterval(tick, 1000 / speed)
    return () => clearInterval(id)
  }, [playing, speed])

  function setSpeed(v: (typeof SPEEDS)[number]) {
    setSpeedState(v)
    localStorage.setItem(SPEED_STORAGE_KEY, String(v))
  }

  function jumpToTs(ts: number) {
    lastStepBarRef.current = null
    setLastStepBar(null)
    setCutTs(ts)
    setCutVersion((v) => v + 1)
    setSelectingBar(false)
  }

  async function jumpToDate(yyyymmdd: number) {
    setSelectedDate(yyyymmdd)
    const daily = await getKline(symbol, '1d')
    const match = daily.find((c) => c.trade_date === yyyymmdd)
    jumpToTs(match ? match.ts : Date.now())
  }

  function toggleReplay() {
    setReplayMode((v) => {
      const next = !v
      if (next) {
        setSelectingBar(true)
      } else {
        setPlaying(false)
        setSelectingBar(false)
      }
      return next
    })
  }

  function step() {
    tick()
  }

  function getConsumedBarsSince(fromMs: number): Candle[] {
    return stepStreamRef.current.slice(0, stepCursorRef.current).filter((c) => c.ts >= fromMs)
  }

  function reportFutureCount(panelId: string, count: number) {
    futureCountsRef.current = { ...futureCountsRef.current, [panelId]: count }
    setAnyFutureLeft(Object.values(futureCountsRef.current).some((c) => c > 0))
  }

  function reportReady(panelId: string, ready: boolean) {
    panelReadyRef.current = { ...panelReadyRef.current, [panelId]: ready }
    setAllPanelsReady(Object.values(panelReadyRef.current).every(Boolean))
  }

  function recomputeDisplayTime() {
    const entries = Object.values(lastVisibleBarsRef.current)
    if (entries.length === 0) {
      setDisplayTimeSec(null)
      return
    }
    const finest = entries.reduce((a, b) => (timeframeRank(a.tf) <= timeframeRank(b.tf) ? a : b))
    setDisplayTimeSec(finest.timeSec)
  }

  function reportLastVisibleBar(panelId: string, tf: Timeframe, timeSec: number) {
    lastVisibleBarsRef.current = { ...lastVisibleBarsRef.current, [panelId]: { tf, timeSec } }
    recomputeDisplayTime()
  }

  function unregisterPanel(panelId: string) {
    const { [panelId]: _droppedCount, ...restCounts } = futureCountsRef.current
    futureCountsRef.current = restCounts
    setAnyFutureLeft(Object.values(restCounts).some((c) => c > 0))

    const { [panelId]: _droppedReady, ...restReady } = panelReadyRef.current
    panelReadyRef.current = restReady
    setAllPanelsReady(Object.values(restReady).every(Boolean))

    const { [panelId]: _droppedTf, ...restTf } = activeTimeframesRef.current
    activeTimeframesRef.current = restTf
    recomputePlaybackOptions()

    const { [panelId]: _droppedBar, ...restBars } = lastVisibleBarsRef.current
    lastVisibleBarsRef.current = restBars
    recomputeDisplayTime()
  }

  function setHover(panelId: string, time: number | null, price?: number) {
    if (time === null) {
      if (hoverSourceRef.current !== panelId) return
      hoverSourceRef.current = null
      setHoverSourceId(null)
      setHoverTime(null)
      setHoverPrice(null)
    } else {
      hoverSourceRef.current = panelId
      setHoverSourceId(panelId)
      setHoverTime(time)
      setHoverPrice(price ?? null)
    }
  }

  return (
    <ReplayContext.Provider
      value={{
        symbol,
        replayMode,
        selectingBar,
        playing,
        speed,
        selectedDate,
        availableDates,
        cutTs,
        cutVersion,
        playbackTimeframe,
        playbackTimeframeOptions,
        stepBoundaryMs,
        lastStepBar,
        lastStepBarVersion,
        displayTimeSec,
        anyFutureLeft,
        allPanelsReady,
        hoverTime,
        hoverPrice,
        hoverSourceId,
        setHover,
        toggleReplay,
        setSelectingBar,
        setSpeed,
        setPlaying,
        setPlaybackTimeframe,
        jumpToDate,
        jumpToTs,
        step,
        getConsumedBarsSince,
        reportFutureCount,
        reportReady,
        reportTimeframe,
        reportLastVisibleBar,
        unregisterPanel,
      }}
    >
      {children}
    </ReplayContext.Provider>
  )
}

export function useReplay(): ReplayContextValue {
  const ctx = useContext(ReplayContext)
  if (!ctx) throw new Error('useReplay must be used within a ReplayProvider')
  return ctx
}
