import { apiClient } from './api'

export interface SizingIn {
  instrument: 'NQ' | 'MNQ'
  contracts: number
  stop_pts: number
  target_pts: number
}

export interface BacktestRules {
  firm: string
  account_type: string
  fee: number
  activation: number
  eval_target: number
  eval_drawdown: number
  eval_mpl: number | null
  funded_drawdown: number
  funded_mpl: number | null
  payout_share_of_profit: number
  payout_caps: number[]
  lifetime_limit: number
  profit_split: number
  new_profit_share: number
  min_active_days: number
  consistency_max_day_share: number | null
  max_contracts_minis: number
}

export interface BacktestParams {
  start_date: string
  end_date: string
  copies: number
  strategy: 'ema_cross'
  timeframe_min: number
  ema_fast: number
  ema_slow: number
  trade_from_et: string
  flat_by_bj: string
  max_trades_per_day: number
  eval_sizing: SizingIn
  funded_sizing: SizingIn
  commission_rt: Record<string, number>
  slippage_ticks: number
  use_ticks: boolean
  min_payout: number
  rules: BacktestRules
}

export interface BacktestSummary {
  period: [number, number]
  trading_days: number
  copies: number
  trades: number
  trades_per_day: number
  win_rate: number
  win_rate_95: [number, number] | null
  avg_win: number
  avg_loss: number
  expectancy_r: number
  profit_factor: number | null
  commissions: number
  batches: number
  passed: number
  eval_failed: number
  funded_closed: number
  lifetime_reached: number
  payouts: number
  fees: number
  activations: number
  received: number
  net: number
  eval_days: number
  funded_days: number
  ambiguous_bars: number
  tick_resolved: number
  tick_unresolved: number
  tick_errors: number
  tick_mismatched?: number
  tick_first_mismatch?: string | null
  tick_first_error: string | null
  gap_fills: number
  forced_exits: number
  mpl_strikes: number
}

export interface BacktestRun {
  id: number
  created_at: string
  params: BacktestParams
  summary: BacktestSummary
}

export interface BacktestBatch {
  n: number
  eval_start: number
  eval_end: number | null
  eval_result: string
  funded_start: number | null
  funded_end: number | null
  funded_result: string | null
  payouts: { n: number; trade_date: number; amount: number; received: number }[]
  fees: number
  activation: number
  received: number
  trades: number
  net: number
}

export interface BacktestTrade {
  batch: number
  phase: 'eval' | 'funded'
  trade_date: number
  entry_time: string
  exit_time: string
  side: 'long' | 'short'
  instrument: string
  contracts: number
  entry: number
  exit: number
  reason: string
  pnl: number
  r: number
  strike: boolean
  tick: boolean
}

export interface BacktestDay {
  trade_date: number
  batch: number
  phase: 'eval' | 'funded'
  trades: number
  pnl: number
  balance: number
  line: number | null
  payout: number | null
  ended: string | null
}

export interface BacktestDetail extends BacktestRun {
  detail: { batches: BacktestBatch[]; trades: BacktestTrade[]; daily: BacktestDay[] }
}

export const backtestsApi = {
  list: () => apiClient.get<BacktestRun[]>('/backtests'),
  get: (id: number) => apiClient.get<BacktestDetail>(`/backtests/${id}`),
  run: (body: BacktestParams) => apiClient.post<BacktestRun>('/backtests', body),
  remove: (id: number) => apiClient.delete<void>(`/backtests/${id}`),
}
