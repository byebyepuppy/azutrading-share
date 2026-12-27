import { useEffect, useMemo, useState } from 'react'
import Layout from '@/components/Layout'
import { CHART_BG } from '@/lib/chartColors'
import { PROP_FIRMS } from '@/lib/propfirm/firms'
import { backtestsApi, type BacktestDetail, type BacktestParams, type BacktestRun, type SizingIn } from '@/services/backtestsApi'

// Backtest of the prop-firm business on local NQ 1m bars: a strategy trades,
// the firm's rules run evaluation → funded → payouts for batches of copied
// accounts. Engine: backend/app/backtest.py. Every run is saved.

const panel = { backgroundColor: CHART_BG, border: '1px solid #2A282E' }
const fieldStyle = { backgroundColor: '#202024', border: '1px solid #2A282E' }
const inputCls = 'w-28 rounded-lg px-3 py-2 text-sm tabular-nums text-neutral-200 outline-none'
const POINT_VALUE = { NQ: 20, MNQ: 2 } as const
const DATA_START = '2022-01-03'

const usd = (x: number) => `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
const pct = (x: number) => `${(x * 100).toFixed(1)}%`
const day = (td: number | null) => (td === null ? '—' : `${String(td).slice(0, 4)}-${String(td).slice(4, 6)}-${String(td).slice(6)}`)
const addYear = (d: string) => {
  const x = new Date(d)
  x.setFullYear(x.getFullYear() + 1)
  return x.toISOString().slice(0, 10)
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs text-neutral-500">{label}</span>
      {children}
    </label>
  )
}

function Num({ value, onChange, step = 1 }: { value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <input
      type="number"
      className={inputCls}
      style={fieldStyle}
      value={value}
      step={step}
      min={0}
      onChange={(e) => {
        const v = Number(e.target.value)
        if (Number.isFinite(v)) onChange(v)
      }}
    />
  )
}

function Text({ value, onChange, type = 'text', width = 'w-32' }: { value: string; onChange: (v: string) => void; type?: string; width?: string }) {
  return (
    <input
      type={type}
      className={`${width} rounded-lg px-3 py-2 text-sm tabular-nums text-neutral-200 outline-none`}
      style={fieldStyle}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

function SizingFields({
  title,
  value,
  onChange,
  mpl,
  commission,
  slippageTicks,
}: {
  title: string
  value: SizingIn
  onChange: (v: SizingIn) => void
  mpl: number | null
  commission: number
  slippageTicks: number
}) {
  const pv = POINT_VALUE[value.instrument] * value.contracts
  const risk = value.stop_pts * pv
  const comm = commission * value.contracts
  // A stop exit also pays slippage; that loss (commission included) is what the Max Position Loss sees.
  const stopLoss = risk + comm + slippageTicks * 0.25 * pv
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-semibold text-neutral-300">{title}</span>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Instrument">
          <select
            className="cursor-pointer rounded-lg px-3 py-2 text-sm text-neutral-200 outline-none"
            style={fieldStyle}
            value={value.instrument}
            onChange={(e) => onChange({ ...value, instrument: e.target.value as SizingIn['instrument'] })}
          >
            <option value="NQ">NQ ($20/pt)</option>
            <option value="MNQ">MNQ ($2/pt)</option>
          </select>
        </Field>
        <Field label="Contracts">
          <Num value={value.contracts} onChange={(v) => onChange({ ...value, contracts: Math.max(1, Math.round(v)) })} />
        </Field>
        <Field label="Stop (pts)">
          <Num value={value.stop_pts} onChange={(v) => onChange({ ...value, stop_pts: v })} step={0.25} />
        </Field>
        <Field label="Target (pts)">
          <Num value={value.target_pts} onChange={(v) => onChange({ ...value, target_pts: v })} step={0.25} />
        </Field>
      </div>
      <span className={`text-xs tabular-nums ${mpl !== null && stopLoss >= mpl ? 'text-amber-400' : 'text-neutral-500'}`}>
        Risk {usd(risk)} · reward {usd(value.target_pts * pv)} (1 : {(value.target_pts / value.stop_pts).toFixed(2)}) · a stopped trade loses ≈ {usd(stopLoss)}{' '}
        with commission and slippage
        {mpl !== null && (stopLoss >= mpl ? ` — reaches the ${usd(mpl)} Max Position Loss (a strike every losing trade)` : ` (< ${usd(mpl)} Max Position Loss)`)}
      </span>
    </div>
  )
}

const signed = (x: number) => <span className={x < 0 ? 'text-red-400' : x > 0 ? 'text-emerald-400' : ''}>{usd(x)}</span>

function RunDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const [run, setRun] = useState<BacktestDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'batches' | 'trades' | 'days'>('batches')
  const [batchFilter, setBatchFilter] = useState<number | 'all'>('all')
  const [page, setPage] = useState(0)
  useEffect(() => {
    setRun(null)
    backtestsApi.get(id).then(setRun, (e: Error) => setError(e.message))
  }, [id])
  useEffect(() => setPage(0), [tab, batchFilter])

  if (error) return <p className="text-xs text-red-400">Could not load run #{id}: {error}</p>
  if (!run) return <p className="text-xs text-neutral-500">Loading run #{id}…</p>
  const s = run.summary
  const p = run.params
  const PAGE = 200
  const trades = run.detail.trades.filter((t) => batchFilter === 'all' || t.batch === batchFilter)
  const daily = run.detail.daily.filter((d) => batchFilter === 'all' || d.batch === batchFilter)
  const rows = tab === 'trades' ? trades : daily
  const pages = Math.max(1, Math.ceil(rows.length / PAGE))

  const cards: [string, React.ReactNode][] = [
    ['Net (business)', signed(s.net)],
    ['Payouts Received', usd(s.received)],
    ['Fees + Activations', usd(s.fees + s.activations)],
    ['Batches · Passed', `${s.batches} · ${s.passed}`],
    ['Payouts per Account', String(s.payouts)],
    ['Trades (per day)', `${s.trades} (${s.trades_per_day.toFixed(1)})`],
    ['Win Rate (95%)', `${pct(s.win_rate)}${s.win_rate_95 ? ` (${pct(s.win_rate_95[0])}–${pct(s.win_rate_95[1])})` : ''}`],
    ['Expectancy per Trade', `${s.expectancy_r >= 0 ? '+' : ''}${s.expectancy_r.toFixed(3)} R`],
    ['Profit Factor', s.profit_factor === null ? '—' : s.profit_factor.toFixed(2)],
    ['Avg Win / Avg Loss', `${usd(s.avg_win)} / ${usd(s.avg_loss)}`],
  ]
  return (
    <div className="flex flex-col gap-4 rounded-xl p-5" style={panel}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-neutral-200">
          Run #{run.id} · {day(s.period[0])} → {day(s.period[1])} · {s.copies} copied accounts · EMA {p.ema_fast}/{p.ema_slow} on {p.timeframe_min}m
        </h2>
        <button className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-300" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="flex flex-wrap gap-3">
        {cards.map(([k, v]) => (
          <div key={k} className="flex min-w-44 flex-1 flex-col rounded-lg p-3" style={fieldStyle}>
            <span className="text-xs text-neutral-500">{k}</span>
            <span className="text-lg font-semibold tabular-nums text-white">{v}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-0.5 text-xs tabular-nums text-neutral-500">
        <span>
          Evaluations failed {s.eval_failed} · funded closed {s.funded_closed} · lifetime limit reached {s.lifetime_reached} · days in evaluation {s.eval_days},
          funded {s.funded_days} · Max Position Loss strikes {s.mpl_strikes} · forced exits at the cutoff {s.forced_exits} · gap fills {s.gap_fills} ·
          commissions inside the accounts {usd(s.commissions)} (per account)
        </span>
        <span>
          Bars touching both stop and target: {s.ambiguous_bars} (loss assumed)
        </span>
        <span>Net = payouts received (× {s.copies}, after the split) − evaluation fees − activations. Trading P&amp;L and commissions stay inside the accounts.</span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg p-1" style={fieldStyle}>
          {(['batches', 'trades', 'days'] as const).map((t) => (
            <button
              key={t}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold ${tab === t ? 'text-white' : 'text-neutral-500 hover:text-neutral-300'}`}
              style={tab === t ? { backgroundColor: 'var(--color-brand)' } : undefined}
              onClick={() => setTab(t)}
            >
              {t === 'batches' ? `Batches (${run.detail.batches.length})` : t === 'trades' ? `Trades (${trades.length})` : `Days (${daily.length})`}
            </button>
          ))}
        </div>
        {tab !== 'batches' && (
          <select
            className="cursor-pointer rounded-lg px-3 py-2 text-xs text-neutral-200 outline-none"
            style={fieldStyle}
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
          >
            <option value="all">All batches</option>
            {run.detail.batches.map((b) => (
              <option key={b.n} value={b.n}>
                Batch {b.n}
              </option>
            ))}
          </select>
        )}
        {tab !== 'batches' && pages > 1 && (
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            <button className="cursor-pointer disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)}>
              ‹ Prev
            </button>
            Page {page + 1} / {pages}
            <button className="cursor-pointer disabled:opacity-40" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
              Next ›
            </button>
          </div>
        )}
      </div>

      <div className="max-h-[36rem] overflow-auto">
        {tab === 'batches' && (
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 text-neutral-500" style={{ backgroundColor: CHART_BG }}>
              <tr>
                {['#', 'Evaluation', 'Result', 'Funded', 'Result', 'Payouts (per account)', 'Trades', 'Fees', 'Activations', 'Received', 'Net'].map((h, i) => (
                  <th key={i} className="py-2 pr-3 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {run.detail.batches.map((b) => (
                <tr
                  key={b.n}
                  className="cursor-pointer border-t border-[#2A282E] text-neutral-300 hover:bg-white/5"
                  onClick={() => {
                    setBatchFilter(b.n)
                    setTab('trades')
                  }}
                  title="Show this batch's trades"
                >
                  <td className="py-1.5 pr-3 text-neutral-500">{b.n}</td>
                  <td className="py-1.5 pr-3">
                    {day(b.eval_start)} → {day(b.eval_end)}
                  </td>
                  <td className={`py-1.5 pr-3 ${b.eval_result === 'passed' ? 'text-emerald-400' : ''}`}>{b.eval_result}</td>
                  <td className="py-1.5 pr-3">{b.funded_start ? `${day(b.funded_start)} → ${day(b.funded_end)}` : '—'}</td>
                  <td className="py-1.5 pr-3">{b.funded_result ?? '—'}</td>
                  <td className="py-1.5 pr-3">{b.payouts.length ? b.payouts.map((x) => usd(x.amount)).join(', ') : '—'}</td>
                  <td className="py-1.5 pr-3">{b.trades}</td>
                  <td className="py-1.5 pr-3">{usd(b.fees)}</td>
                  <td className="py-1.5 pr-3">{usd(b.activation)}</td>
                  <td className="py-1.5 pr-3">{usd(b.received)}</td>
                  <td className="py-1.5 pr-3">{signed(b.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'trades' && (
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 text-neutral-500" style={{ backgroundColor: CHART_BG }}>
              <tr>
                {['Batch', 'Phase', 'Entry (Beijing)', 'Exit', 'Side', 'Size', 'Entry Px', 'Exit Px', 'Exit', 'P&L', 'R', ''].map((h, i) => (
                  <th key={i} className="py-2 pr-3 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trades.slice(page * PAGE, (page + 1) * PAGE).map((t, i) => (
                <tr key={i} className="border-t border-[#2A282E] text-neutral-300">
                  <td className="py-1 pr-3 text-neutral-500">{t.batch}</td>
                  <td className="py-1 pr-3">{t.phase}</td>
                  <td className="py-1 pr-3">{t.entry_time}</td>
                  <td className="py-1 pr-3">{t.exit_time.slice(11)}</td>
                  <td className="py-1 pr-3">{t.side}</td>
                  <td className="py-1 pr-3">
                    {t.contracts} {t.instrument}
                  </td>
                  <td className="py-1 pr-3">{t.entry.toFixed(2)}</td>
                  <td className="py-1 pr-3">{t.exit.toFixed(2)}</td>
                  <td className="py-1 pr-3">{t.reason}</td>
                  <td className="py-1 pr-3">{signed(t.pnl)}</td>
                  <td className="py-1 pr-3">{t.r.toFixed(2)}</td>
                  <td className="py-1 pr-3 text-[10px]">
                    {t.strike && <span className="text-amber-400">strike </span>}
                    {t.tick && <span className="text-sky-400">tick</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'days' && (
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 text-neutral-500" style={{ backgroundColor: CHART_BG }}>
              <tr>
                {['Trade Date', 'Batch', 'Phase', 'Trades', 'Day P&L', 'Balance (vs start)', 'Drawdown Line', 'Payout', 'Ended'].map((h, i) => (
                  <th key={i} className="py-2 pr-3 text-left font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {daily.slice(page * PAGE, (page + 1) * PAGE).map((d, i) => (
                <tr key={i} className="border-t border-[#2A282E] text-neutral-300">
                  <td className="py-1 pr-3">{day(d.trade_date)}</td>
                  <td className="py-1 pr-3 text-neutral-500">{d.batch}</td>
                  <td className="py-1 pr-3">{d.phase}</td>
                  <td className="py-1 pr-3">{d.trades}</td>
                  <td className="py-1 pr-3">{signed(d.pnl)}</td>
                  <td className="py-1 pr-3">{usd(d.balance)}</td>
                  <td className="py-1 pr-3">{d.line === null ? '—' : usd(d.line)}</td>
                  <td className="py-1 pr-3">{d.payout === null ? '' : usd(d.payout)}</td>
                  <td className="py-1 pr-3">{d.ended ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-[11px] text-neutral-500">Money in Trades / Days is per account; Batches and the cards are for all {s.copies} copied accounts.</p>
    </div>
  )
}

export default function BacktestPage() {
  const firm = PROP_FIRMS[0]
  const account = firm.accounts[0]
  const fr = account.fundedRules

  const [start, setStart] = useState('2025-01-02')
  const [end, setEnd] = useState('2025-12-31')
  const [copies, setCopies] = useState(10)
  const [timeframe, setTimeframe] = useState(1)
  const [fast, setFast] = useState(9)
  const [slow, setSlow] = useState(21)
  const [tradeFrom, setTradeFrom] = useState('09:30')
  const [flatBy, setFlatBy] = useState('04:10')
  const [maxTrades, setMaxTrades] = useState(10)
  const [evalSizing, setEvalSizing] = useState<SizingIn>({ instrument: 'NQ', contracts: 1, stop_pts: 20, target_pts: 30 })
  const [fundedSizing, setFundedSizing] = useState<SizingIn>({ instrument: 'MNQ', contracts: 5, stop_pts: 20, target_pts: 30 })
  const [commNQ, setCommNQ] = useState(5.76)
  const [commMNQ, setCommMNQ] = useState(1.6)
  const [slippage, setSlippage] = useState(1)
  const [minPayout, setMinPayout] = useState(500)

  const fees = { fee: account.evaluationFee, activation: account.activationFee }
  const [runs, setRuns] = useState<BacktestRun[]>([])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)

  useEffect(() => {
    backtestsApi.list().then(setRuns, (e: Error) => setError(`Could not load runs: ${e.message}`))
  }, [])

  const commission = useMemo(() => ({ NQ: commNQ, MNQ: commMNQ }), [commNQ, commMNQ])

  const randomStart = () => {
    const lo = new Date(DATA_START).getTime()
    const hi = Date.now() - 400 * 86_400_000
    const d = new Date(lo + Math.random() * (hi - lo)).toISOString().slice(0, 10)
    setStart(d)
    setEnd(addYear(d))
  }

  const run = async () => {
    if (!fees) return
    setRunning(true)
    setError(null)
    const body: BacktestParams = {
      start_date: start,
      end_date: end,
      copies,
      strategy: 'ema_cross',
      timeframe_min: timeframe,
      ema_fast: fast,
      ema_slow: slow,
      trade_from_et: tradeFrom,
      flat_by_bj: flatBy,
      max_trades_per_day: maxTrades,
      eval_sizing: evalSizing,
      funded_sizing: fundedSizing,
      commission_rt: commission,
      slippage_ticks: slippage,
      use_ticks: false,
      min_payout: minPayout,
      rules: {
        firm: firm.name,
        account_type: account.name,
        fee: fees.fee,
        activation: fees.activation,
        eval_target: account.profitTarget,
        eval_drawdown: account.maxDrawdown,
        eval_mpl: account.maxPositionLoss,
        funded_drawdown: fr.maxDrawdown,
        funded_mpl: fr.maxPositionLoss,
        payout_share_of_profit: fr.maxPayoutShareOfProfit,
        payout_caps: fr.payoutCaps,
        lifetime_limit: fr.lifetimePayoutLimit,
        profit_split: fr.profitSplit,
        new_profit_share: fr.newProfitShare,
        min_active_days: fr.minActiveDaysPerPayout,
        consistency_max_day_share: fr.consistencyMaxDayShare,
        max_contracts_minis: account.maxContractsMinis,
      },
    }
    try {
      const r = await backtestsApi.run(body)
      setRuns((rs) => [r, ...rs])
      setOpenId(r.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setRunning(false)
    }
  }

  const remove = async (id: number) => {
    try {
      await backtestsApi.remove(id)
      setRuns((rs) => rs.filter((r) => r.id !== id))
      if (openId === id) setOpenId(null)
    } catch (e) {
      setError(`Could not delete run #${id}: ${(e as Error).message}`)
    } finally {
      setConfirmDelete(null)
    }
  }

  return (
    <Layout>
      <div className="flex max-w-7xl flex-col gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Backtest</h1>
          <p className="text-xs text-neutral-500">
            Prop-firm business on NQ 1m bars · {firm.name} {account.name} · fee {fees ? usd(fees.fee) : '—'} + activation {fees ? usd(fees.activation) : '—'}
          </p>
        </div>

        <div className="flex flex-col gap-5 rounded-xl p-5" style={panel}>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Start (trade date)">
              <Text type="date" value={start} onChange={setStart} width="w-40" />
            </Field>
            <Field label="End">
              <Text type="date" value={end} onChange={setEnd} width="w-40" />
            </Field>
            <button className="cursor-pointer rounded-lg px-3 py-2 text-xs font-semibold text-neutral-300 hover:text-white" style={fieldStyle} onClick={randomStart}>
              Random 1-year start
            </button>
            <Field label="Copied Accounts per Batch">
              <Num value={copies} onChange={(v) => setCopies(Math.max(1, Math.round(v)))} />
            </Field>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-neutral-300">Strategy — EMA crossover</span>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Bars">
                <select
                  className="cursor-pointer rounded-lg px-3 py-2 text-sm text-neutral-200 outline-none"
                  style={fieldStyle}
                  value={timeframe}
                  onChange={(e) => setTimeframe(Number(e.target.value))}
                >
                  <option value={1}>1 minute</option>
                  <option value={5}>5 minutes</option>
                </select>
              </Field>
              <Field label="Fast EMA">
                <Num value={fast} onChange={(v) => setFast(Math.max(1, Math.round(v)))} />
              </Field>
              <Field label="Slow EMA">
                <Num value={slow} onChange={(v) => setSlow(Math.max(2, Math.round(v)))} />
              </Field>
              <Field label="Trade From (New York)">
                <Text type="time" value={tradeFrom} onChange={setTradeFrom} />
              </Field>
              <Field label="Flat By (Beijing)">
                <Text type="time" value={flatBy} onChange={setFlatBy} />
              </Field>
              <Field label="Max Trades per Day">
                <Num value={maxTrades} onChange={(v) => setMaxTrades(Math.max(1, Math.round(v)))} />
              </Field>
            </div>
            <span className="text-xs text-neutral-500">
              When the fast EMA crosses the slow EMA on a closed bar, enter at the next 1m bar&apos;s open in that direction with a fixed stop and target; one
              position at a time.
            </span>
          </div>

          <div className="flex flex-wrap gap-x-10 gap-y-5">
            <SizingFields
              title={`Evaluation (Max Position Loss ${account.maxPositionLoss === null ? 'none' : usd(account.maxPositionLoss)})`}
              value={evalSizing}
              onChange={setEvalSizing}
              mpl={account.maxPositionLoss}
              commission={commission[evalSizing.instrument]}
              slippageTicks={slippage}
            />
            <SizingFields
              title={`Funded (Max Position Loss ${fr.maxPositionLoss === null ? 'none' : usd(fr.maxPositionLoss)})`}
              value={fundedSizing}
              onChange={setFundedSizing}
              mpl={fr.maxPositionLoss}
              commission={commission[fundedSizing.instrument]}
              slippageTicks={slippage}
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <Field label="Commission NQ ($ round turn)">
              <Num value={commNQ} onChange={setCommNQ} step={0.01} />
            </Field>
            <Field label="Commission MNQ ($ round turn)">
              <Num value={commMNQ} onChange={setCommMNQ} step={0.01} />
            </Field>
            <Field label="Slippage (ticks, market fills)">
              <Num value={slippage} onChange={setSlippage} step={0.5} />
            </Field>
            <Field label="Min Payout Request">
              <Num value={minPayout} onChange={setMinPayout} step={100} />
            </Field>
          </div>
          <span className="text-xs text-neutral-500">
            Commission defaults are third-party figures for IQ Capital ($5.76 NQ / $1.60 MNQ round turn) — confirm on your platform. Bars touching both stop and target conservatively assume loss first.
          </span>

          <div className="flex items-center gap-3">
            <button
              className="cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              style={{ backgroundColor: 'var(--color-brand)' }}
              disabled={running || !fees}
              onClick={run}
            >
              {running ? 'Running…' : 'Start Backtest'}
            </button>
            {error && <span className="text-xs text-red-400">{error}</span>}
          </div>
        </div>

        {openId !== null && <RunDetail id={openId} onClose={() => setOpenId(null)} />}

        <div className="flex flex-col gap-3 rounded-xl p-5" style={panel}>
          <h2 className="text-sm font-semibold text-neutral-200">Runs ({runs.length})</h2>
          {runs.length === 0 ? (
            <p className="text-xs text-neutral-500">No runs yet.</p>
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-xs tabular-nums">
                <thead className="text-neutral-500">
                  <tr>
                    {['#', 'Period', 'Copies', 'Strategy', 'Eval / Funded Size', 'Slip', 'Trades/Day', 'Win Rate', 'R/Trade', 'Batches', 'Passed', 'Payouts', 'Cost', 'Received', 'Net', ''].map(
                      (h, i) => (
                        <th key={i} className="py-2 pr-3 text-left font-normal">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const s = r.summary
                    const p = r.params
                    const size = (z: SizingIn) => `${z.contracts} ${z.instrument} ${z.stop_pts}/${z.target_pts}`
                    return (
                      <tr
                        key={r.id}
                        className={`cursor-pointer border-t border-[#2A282E] text-neutral-300 hover:bg-white/5 ${openId === r.id ? 'bg-white/5' : ''}`}
                        onClick={() => setOpenId(r.id)}
                      >
                        <td className="py-2 pr-3 text-neutral-500">{r.id}</td>
                        <td className="py-2 pr-3">
                          {day(s.period[0])} → {day(s.period[1])}
                        </td>
                        <td className="py-2 pr-3">{s.copies}</td>
                        <td className="py-2 pr-3">
                          EMA {p.ema_fast}/{p.ema_slow} {p.timeframe_min}m
                        </td>
                        <td className="py-2 pr-3">
                          {size(p.eval_sizing)} · {size(p.funded_sizing)}
                        </td>
                        <td className="py-2 pr-3">{p.slippage_ticks}</td>
                        <td className="py-2 pr-3">{s.trades_per_day.toFixed(1)}</td>
                        <td className="py-2 pr-3">{pct(s.win_rate)}</td>
                        <td className="py-2 pr-3">{s.expectancy_r.toFixed(3)}</td>
                        <td className="py-2 pr-3">{s.batches}</td>
                        <td className="py-2 pr-3">{s.passed}</td>
                        <td className="py-2 pr-3">{s.payouts}</td>
                        <td className="py-2 pr-3">{usd(s.fees + s.activations)}</td>
                        <td className="py-2 pr-3">{usd(s.received)}</td>
                        <td className="py-2 pr-3 font-semibold">{signed(s.net)}</td>
                        <td className="py-2 pr-3" onClick={(e) => e.stopPropagation()}>
                          {confirmDelete === r.id ? (
                            <span className="flex gap-2">
                              <button className="cursor-pointer text-red-400" onClick={() => remove(r.id)}>
                                Delete
                              </button>
                              <button className="cursor-pointer text-neutral-500" onClick={() => setConfirmDelete(null)}>
                                Keep
                              </button>
                            </span>
                          ) : (
                            <button className="cursor-pointer text-neutral-600 hover:text-red-400" onClick={() => setConfirmDelete(r.id)}>
                              ×
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Layout>
  )
}
