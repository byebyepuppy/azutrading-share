import { apiClient } from '@/services/api'

export type Symbol = 'NQ' | 'GC' | 'CL'
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d'

export const SYMBOLS: Symbol[] = ['NQ', 'GC', 'CL']

export interface Candle {
  ts: number
  datetime: string
  trade_date: number
  contract_symbol: string
  open_price: number
  high_price: number
  low_price: number
  close_price: number
  volume: number
}

export function getKline(
  symbol: Symbol,
  timeframe: Timeframe,
  // startDate/endDate (YYYYMMDD) are for timeframe=1d, the *Time options for everything else.
  options?: { startTime?: number; endTime?: number; anchorTime?: number; startDate?: number; endDate?: number },
): Promise<Candle[]> {
  const params = new URLSearchParams({ symbol, timeframe })
  if (options?.startTime !== undefined) params.set('start_time', String(options.startTime))
  if (options?.endTime !== undefined) params.set('end_time', String(options.endTime))
  if (options?.anchorTime !== undefined) params.set('anchor_time', String(options.anchorTime))
  if (options?.startDate !== undefined) params.set('start_date', String(options.startDate))
  if (options?.endDate !== undefined) params.set('end_date', String(options.endDate))
  return apiClient.get<Candle[]>(`/kline?${params.toString()}`)
}

export async function getTradeDates(symbol: Symbol): Promise<number[]> {
  const params = new URLSearchParams({ symbol })
  const res = await apiClient.get<{ dates: number[] }>(`/kline/trade-dates?${params.toString()}`)
  return res.dates
}
