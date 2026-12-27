import { useReplay } from '@/context/ReplayContext'

// Shared by ReviewDateModal (user clicks a day) and ReviewPage's deep-link
// handler (arriving from ReportPage's calendar) - cuts at the given
// trade_date's own close by jumping to the *next* available trading day's
// open instead of the day itself (pulls the whole picked day into
// `visible` - see ReviewDateModal's longer comment on why), falling back to
// "now" when `key` is the most recent day with data. Returns false (no-op)
// if `key` isn't an available trading day at all.
export function useJumpToReviewDate() {
  const { availableDates, replayMode, toggleReplay, jumpToDate, jumpToTs } = useReplay()

  return function jumpToReviewDate(key: number): boolean {
    if (!availableDates.has(key)) return false
    if (!replayMode) toggleReplay()
    const nextDate = [...availableDates].sort((a, b) => a - b).find((d) => d > key)
    if (nextDate !== undefined) jumpToDate(nextDate)
    else jumpToTs(Date.now())
    return true
  }
}
