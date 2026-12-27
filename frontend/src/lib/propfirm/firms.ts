// Prop firm catalog: firms → account types → evaluation / funded rules.
// Rules are display rows for now; numeric fields on AccountType are the ones
// later steps (cost / simulation) will consume.

export interface FundedRules {
  maxDrawdown: number
  drawdownMode: 'eod-trailing' | 'static'
  breachCheck: 'close' | 'intraday'
  maxPositionLoss: number | null
  maxPayoutShareOfProfit: number
  payoutCaps: number[]
  lifetimePayoutLimit: number
  profitSplit: number
  newProfitShare: number
  minActiveDaysPerPayout: number
  consistencyMaxDayShare: number | null
}

export interface RuleRow {
  label: string
  value: string
  detail?: string
  /** Only found on third-party review sites, not on the firm's own pages. */
  unverified?: boolean
}

export interface AccountType {
  id: string
  name: string
  accountSize: number
  /** Defaults; a saved price on the page (prop_plan_prices table) overrides them. */
  evaluationFee: number
  activationFee: number
  /** Evaluation numbers used by the pass-rate calculation. */
  profitTarget: number
  maxDrawdown: number
  drawdownMode: 'eod-trailing' | 'static'
  /** 'close': only the closing balance is checked; 'intraday': touching the line breaches. */
  breachCheck: 'close' | 'intraday'
  /** Max loss on a single position in $; a loss reaching it is a breach. null = no such rule. */
  maxPositionLoss: number | null
  /** Max position size in minis (1 mini = 10 micros). */
  maxContractsMinis: number
  /** Funded-phase numbers used by the payout-probability calculation (see payouts.ts). */
  fundedRules: FundedRules
  evaluation: RuleRow[]
  funded: RuleRow[]
}

export interface PropFirm {
  id: string
  name: string
  website: string
  rulesCheckedOn: string
  accounts: AccountType[]
}

export const PROP_FIRMS: PropFirm[] = [
  {
    id: 'iq-capital',
    name: 'IQ Capital',
    website: 'https://iqcapital.io',
    rulesCheckedOn: '2026-12-20',
    accounts: [
      {
        id: 'core-50k-mpl-activation',
        name: 'Core 50K — Max Position Loss + Activation Fee',
        accountSize: 50_000,
        evaluationFee: 29,
        activationFee: 129,
        profitTarget: 3_000,
        maxDrawdown: 2_000,
        drawdownMode: 'eod-trailing',
        breachCheck: 'close',
        maxPositionLoss: 500,
        maxContractsMinis: 5,
        fundedRules: {
          maxDrawdown: 2_000,
          drawdownMode: 'eod-trailing',
          breachCheck: 'close',
          maxPositionLoss: 250,
          maxPayoutShareOfProfit: 0.5,
          payoutCaps: [1_500, 1_500, 2_000, 2_000, 2_500],
          lifetimePayoutLimit: 25_000,
          profitSplit: 0.9,
          newProfitShare: 0.5,
          minActiveDaysPerPayout: 10,
          consistencyMaxDayShare: 0.3,
        },
        evaluation: [
          { label: 'Account Size', value: '$50,000' },
          { label: 'Evaluation Fee', value: '', detail: 'One-time; list price $195' },
          { label: 'Profit Target', value: '$3,000' },
          {
            label: 'Max Drawdown',
            value: '$2,000 — EOD trailing',
            detail: 'Trails the end-of-day balance (checked at the NY close); stops trailing once profit reaches $2,000',
          },
          {
            label: 'Drawdown Breach Check',
            value: 'At the NY close only',
            detail: 'Intraday dips below the line do not count; the account fails only if it closes below the line. Most firms breach intraday instead',
          },
          {
            label: 'Risk Mode',
            value: 'Max Position Loss',
            detail: 'dxFeed platforms only (not Tradovate / TradingView)',
          },
          {
            label: 'Max Position Loss',
            value: '1% — $500',
            detail:
              'Max loss on a single position, incl. commission & slippage; touching the limit counts. 1st–2nd breach: soft (position closed); 3rd: hard (account closed)',
          },
          { label: 'Daily Loss Limit', value: 'None' },
          { label: 'Consistency Rule', value: 'None' },
          { label: 'Minimum Trading Days', value: 'None', detail: 'No minimum listed on the product page' },
          { label: 'Time Limit', value: 'None', detail: 'Evaluation and funded accounts run indefinitely' },
          { label: 'Max Contracts', value: '5 minis / 50 micros', detail: 'Fixed, no scaling. 1 mini = 10 micros; mixing allowed' },
          { label: 'Overnight / Weekend', value: 'Not allowed', detail: 'Futures positions auto-close at 16:45 ET' },
          { label: 'News Trading', value: 'Allowed' },
          { label: 'Hedging', value: 'Not allowed', detail: 'No opposing positions in the same or correlated futures markets' },
          {
            label: 'Inactivity',
            value: 'At least one trade every 8 calendar days',
            detail: 'Weekends and holidays count; holding an open position does not reset the counter. Exceeding it closes the account permanently',
          },
        ],
        funded: [
          { label: 'Activation Fee', value: '', detail: 'One-time, charged after passing the evaluation' },
          { label: 'Monthly Fee', value: 'None' },
          {
            label: 'Max Drawdown',
            value: '$2,000 — EOD trailing',
            detail: 'Locks at the starting balance once profit reaches $2,000 or after the first payout, and stays there permanently',
          },
          { label: 'Drawdown Breach Check', value: 'At the NY close only', detail: 'Same as evaluation' },
          { label: 'Max Position Loss', value: '0.5% — $250', detail: 'Same breach ladder as evaluation' },
          { label: 'Daily Loss Limit', value: 'None' },
          { label: 'Consistency Rule', value: '30%', detail: 'Largest winning day may be at most 30% of total profit to request a payout' },
          { label: 'Profit Split', value: '90 / 10', detail: 'From the first $1, applied to the requested amount' },
          {
            label: 'Payout Eligibility',
            value: '10 active trading days',
            detail: 'A day counts if at least one trade was placed (no minimum profit). Also requires: 30% consistency, scalping rule, ≤ 2 Max Position Loss violations',
          },
          { label: 'Payout Buffer', value: 'None required', detail: 'Unwithdrawn profit stays in the account as a permanent buffer' },
          { label: 'Max Per Request', value: '50% of current profit, up to the cap', detail: 'You receive the lower of the two' },
          {
            label: 'Payout Cap',
            value: '$1,500 → $2,000 → $2,500',
            detail: 'Payouts 1–2: $1,500 · Payouts 3–4: $2,000 · Payout 5+: $2,500',
          },
          { label: 'New-Profit Rule', value: '≥ 50% of each request from new profit', detail: 'Applies from the second payout onward' },
          { label: 'Consistency Reset', value: 'After every payout', detail: 'Recalculated from the best day of the new cycle' },
          { label: 'Lifetime Payout Limit', value: '$25,000 per account', detail: 'After that the firm may offer a switch to an Elite account' },
          {
            label: 'Scalping Rule',
            value: '≥ 50% of trades and profit held > 15 s',
            detail: 'Not a violation; payout is withheld until both conditions are met',
          },
          { label: 'Max Contracts', value: '5 minis / 50 micros' },
          { label: 'Funded Reset Fee', value: '$299' },
          { label: 'Max Funded Accounts', value: '10' },
        ],
      },
    ],
  },
]

/** Rule rows with the fee rows' value filled from the (possibly edited) fee numbers. */
export function rowsWithPrices(rows: RuleRow[], account: AccountType): RuleRow[] {
  const fee: Record<string, number> = { 'Evaluation Fee': account.evaluationFee, 'Activation Fee': account.activationFee }
  return rows.map((r) => (r.label in fee ? { ...r, value: `$${fee[r.label].toLocaleString()}` } : r))
}
