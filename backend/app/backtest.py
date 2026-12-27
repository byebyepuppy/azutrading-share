"""Prop-firm business backtest on local NQ 1m bars.

A strategy trades one position at a time; an account-rules engine (evaluation
→ funded → payouts, per the firm rules sent by the page) runs batches of
copied accounts on it, one batch after another. Copied accounts make the same
trades, so one account is simulated and every business dollar is × copies.

Strategy (classic EMA crossover): EMA(fast) / EMA(slow) on closes of
`timeframe` bars built from the 1m bars; when fast crosses slow, enter at the
open of the next 1m bar in the cross's direction, with a fixed stop and target
in points. Only from `trade_from_et` (New York time) on, at most
`max_trades_per_day`, and flat before `flat_by_bj` (Beijing time).

Fills (1m bars, so intrabar order is unknown):
- entry: market at the bar's open + slippage;
- stop / Max Position Loss / forced exit at the cutoff: market, minus slippage;
- target: limit at the target price, no slippage;
- a later bar that opens beyond a level fills at its open;
- a bar that touches both the loss level and the target is ambiguous: the loss
  is assumed first and counted.
Commission (round turn × contracts) comes off every trade. A loss reaching the
phase's Max Position Loss (commission included) is a strike: the position is
closed there; the 3rd strike closes the account; a payout needs ≤ 2 strikes.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import text

from app.database import engine

NY = ZoneInfo("America/New_York")
SYMBOL = "NQ"
POINT_VALUE = {"NQ": 20.0, "MNQ": 2.0}
TICK = 0.25


# ---------------------------------------------------------------- parameters


@dataclass
class Sizing:
    instrument: str  # NQ | MNQ
    contracts: int
    stop_pts: float
    target_pts: float

    @property
    def pv(self) -> float:
        return POINT_VALUE[self.instrument] * self.contracts

    @property
    def risk(self) -> float:
        return self.stop_pts * self.pv


@dataclass
class Params:
    start_date: str
    end_date: str
    copies: int
    timeframe_min: int
    ema_fast: int
    ema_slow: int
    trade_from_et: str  # "HH:MM"
    flat_by_bj: str  # "HH:MM", on the calendar day after trade_date
    max_trades_per_day: int
    eval_sizing: Sizing
    funded_sizing: Sizing
    commission_rt: dict  # instrument -> $ per contract round turn
    slippage_ticks: float
    use_ticks: bool
    min_payout: float
    # firm rules
    fee: float
    activation: float
    eval_target: float
    eval_drawdown: float
    eval_mpl: float | None
    funded_drawdown: float
    funded_mpl: float | None
    payout_share_of_profit: float
    payout_caps: list
    lifetime_limit: float
    profit_split: float
    new_profit_share: float
    min_active_days: int
    consistency_max_day_share: float | None


# ------------------------------------------------------------------- data


def _load_bars(start: date, end: date):
    """1m bars from a warm-up week before `start` through `end` (trade_date)."""
    lo = int((start - timedelta(days=10)).strftime("%Y%m%d"))
    hi = int(end.strftime("%Y%m%d"))
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                f"SELECT ts, datetime, trade_date, open_price, high_price, low_price, close_price FROM {SYMBOL}_1m "
                "WHERE trade_date BETWEEN :lo AND :hi ORDER BY ts"
            ),
            {"lo": lo, "hi": hi},
        ).all()
    return rows


def _ema(values: list[float], n: int) -> list[float]:
    k = 2 / (n + 1)
    out, e = [], None
    for v in values:
        e = v if e is None else e + k * (v - e)
        out.append(e)
    return out


def _signals(rows, tf_min: int, fast: int, slow: int) -> dict[int, int]:
    """Bar index → side (+1 / −1) for an entry at that bar's open after a cross."""
    tf_ms = tf_min * 60_000
    buckets: list[tuple[int, float]] = []  # (first bar index of the NEXT bucket is resolved later)
    first_idx: list[int] = []
    cur = None
    for i, r in enumerate(rows):
        b = r[0] // tf_ms
        if b != cur:
            cur = b
            first_idx.append(i)
            buckets.append((b, r[6]))
        else:
            buckets[-1] = (b, r[6])
    closes = [c for _, c in buckets]
    ef, es = _ema(closes, fast), _ema(closes, slow)
    out: dict[int, int] = {}
    for k in range(max(1, slow), len(buckets) - 1):
        prev, now = ef[k - 1] - es[k - 1], ef[k] - es[k]
        if prev <= 0 < now:
            out[first_idx[k + 1]] = 1
        elif prev >= 0 > now:
            out[first_idx[k + 1]] = -1
    return out


# ------------------------------------------------------------------ engine


@dataclass
class _Account:
    phase: str  # eval | funded
    bal: float = 0.0
    peak: float = 0.0
    strikes: int = 0
    paid: float = 0.0
    n_paid: int = 0
    active: int = 0
    best: float = 0.0
    cycle_new: float = 0.0
    payouts: list = field(default_factory=list)


def _bj(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d %H:%M")


def run_backtest(p: Params) -> dict:
    start = datetime.strptime(p.start_date, "%Y-%m-%d").date()
    end = datetime.strptime(p.end_date, "%Y-%m-%d").date()
    if end < start:
        raise ValueError("end date is before start date")
    rows = _load_bars(start, end)
    if not rows:
        raise ValueError("no NQ bars in that range")
    signals = _signals(rows, p.timeframe_min, p.ema_fast, p.ema_slow)

    # trading days inside [start, end]: bar indices up to the Beijing cutoff
    days: list[tuple[int, list[int]]] = []
    by_day: dict[int, list[int]] = {}
    for i, r in enumerate(rows):
        by_day.setdefault(r[2], []).append(i)
    lo, hi = int(start.strftime("%Y%m%d")), int(end.strftime("%Y%m%d"))
    for td in sorted(by_day):
        if td < lo or td > hi:
            continue
        d = datetime.strptime(str(td), "%Y%m%d").date()
        cutoff = f"{(d + timedelta(days=1)).isoformat()} {p.flat_by_bj}"
        idx = [i for i in by_day[td] if rows[i][1][:16] < cutoff]
        if idx:
            days.append((td, idx))
    if not days:
        raise ValueError("no trading days in that range")

    slip_pts = p.slippage_ticks * TICK
    trades: list[dict] = []
    batches: list[dict] = []
    daily: list[dict] = []
    acct: _Account | None = None
    batch: dict | None = None
    stats = dict(eval_days=0, funded_days=0, ambiguous=0, gaps=0, forced=0, mpl_hits=0)

    def new_batch(td: int):
        nonlocal acct, batch
        acct = _Account(phase="eval")
        batch = dict(
            n=len(batches) + 1, eval_start=td, eval_end=None, eval_result=None, funded_start=None, funded_end=None,
            funded_result=None, payouts=[], fees=p.fee * p.copies, activation=0.0, received=0.0, trades=0,
        )
        batches.append(batch)

    for td, idx in days:
        if acct is None:
            new_batch(td)
        if acct.phase == "funded" and batch["funded_start"] is None:
            batch["funded_start"] = td
        sz = p.eval_sizing if acct.phase == "eval" else p.funded_sizing
        mpl = p.eval_mpl if acct.phase == "eval" else p.funded_mpl
        comm = p.commission_rt[sz.instrument] * sz.contracts
        d = datetime.strptime(str(td), "%Y%m%d").date()
        hh, mm = map(int, p.trade_from_et.split(":"))
        trade_from_ms = int(datetime(d.year, d.month, d.day, hh, mm, tzinfo=NY).timestamp() * 1000)

        day_pnl, n_today, ended, pos = 0.0, 0, None, None
        last = idx[-1]

        def close(i: int, exit_price: float, reason: str, tick_resolved: bool = False):
            nonlocal pos, day_pnl, ended
            side, entry = pos["side"], pos["entry"]
            pnl = (exit_price - entry) * side * sz.pv - comm
            strike = mpl is not None and -pnl >= mpl - 1e-9
            acct.bal += pnl
            day_pnl += pnl
            trades.append(dict(
                batch=batch["n"], phase=acct.phase, trade_date=td, entry_time=_bj(rows[pos["i"]][0]), exit_time=_bj(rows[i][0]),
                side="long" if side == 1 else "short", instrument=sz.instrument, contracts=sz.contracts,
                entry=round(entry, 2), exit=round(exit_price, 2), reason=reason, pnl=round(pnl, 2),
                r=round(pnl / sz.risk, 3), strike=strike, tick=tick_resolved,
            ))
            batch["trades"] += 1
            pos = None
            if strike:
                acct.strikes += 1
                stats["mpl_hits"] += 1
                if acct.strikes >= 3:
                    ended = "mpl"
            if ended is None and acct.phase == "eval" and acct.bal >= p.eval_target:
                ended = "pass"

        for i in idx:
            ts, _dt, _td, o, h, l, c = rows[i]
            if pos is None and ended is None and n_today < p.max_trades_per_day and i in signals and ts >= trade_from_ms and i != last:
                side = signals[i]
                entry = o + side * slip_pts
                stop = entry - side * sz.stop_pts
                target = entry + side * sz.target_pts
                loss_level, loss_reason = stop, "stop"
                if mpl is not None:
                    mpl_price = entry - side * (mpl - comm) / sz.pv
                    if (mpl_price - stop) * side > 0:  # MPL is reached before the stop
                        loss_level, loss_reason = mpl_price, "max position loss"
                pos = dict(i=i, side=side, entry=entry, target=target, loss=loss_level, loss_reason=loss_reason)
                n_today += 1
            if pos is None:
                continue
            side = pos["side"]
            if i > pos["i"]:
                if (o - pos["loss"]) * side <= 0:
                    stats["gaps"] += 1
                    close(i, o - side * slip_pts, pos["loss_reason"] + " (gap)")
                    continue
                if (o - pos["target"]) * side >= 0:
                    stats["gaps"] += 1
                    close(i, o, "target (gap)")
                    continue
            hit_loss = (l <= pos["loss"]) if side == 1 else (h >= pos["loss"])
            hit_target = (h >= pos["target"]) if side == 1 else (l <= pos["target"])
            if hit_loss and hit_target:
                stats["ambiguous"] += 1
                close(i, pos["loss"] - side * slip_pts, pos["loss_reason"])
            elif hit_loss:
                close(i, pos["loss"] - side * slip_pts, pos["loss_reason"])
            elif hit_target:
                close(i, pos["target"], "target")
            elif i == last:
                stats["forced"] += 1
                close(i, c - side * slip_pts, "flat by cutoff")
            if ended is not None:
                break

        if acct.phase == "eval":
            stats["eval_days"] += 1
        else:
            stats["funded_days"] += 1
            if n_today > 0:
                acct.active += 1
            acct.best = max(acct.best, day_pnl)
            acct.cycle_new += day_pnl

        line = None
        if ended is None:
            dd = p.eval_drawdown if acct.phase == "eval" else p.funded_drawdown
            locked = acct.phase == "funded" and acct.n_paid > 0
            line = 0.0 if locked else min(acct.peak, dd) - dd
            if acct.bal < line:
                ended = "drawdown"
            else:
                acct.peak = max(acct.peak, acct.bal)

        payout = None
        if acct.phase == "funded" and ended is None:
            profit = acct.bal
            k = acct.n_paid
            amount = min(p.payout_caps[min(k, len(p.payout_caps) - 1)], p.payout_share_of_profit * profit, p.lifetime_limit - acct.paid)
            if k > 0:
                amount = min(amount, acct.cycle_new / p.new_profit_share if p.new_profit_share > 0 else amount)
            amount = math.floor(amount / 100) * 100
            consistent = p.consistency_max_day_share is None or acct.best <= p.consistency_max_day_share * profit
            if acct.active >= p.min_active_days and acct.strikes <= 2 and profit > 0 and consistent and amount >= p.min_payout:
                acct.bal -= amount
                acct.paid += amount
                acct.n_paid += 1
                got = amount * p.profit_split * p.copies
                batch["received"] += got
                payout = dict(n=acct.n_paid, trade_date=td, amount=amount, received=round(got, 2))
                batch["payouts"].append(payout)
                acct.active, acct.best, acct.cycle_new = 0, 0.0, 0.0
                if acct.paid >= p.lifetime_limit:
                    ended = "lifetime limit"

        daily.append(dict(trade_date=td, batch=batch["n"], phase=acct.phase, trades=n_today, pnl=round(day_pnl, 2),
                          balance=round(acct.bal, 2), line=None if line is None else round(line, 2),
                          payout=payout["amount"] if payout else None, ended=ended))

        if ended == "pass":
            batch["eval_end"], batch["eval_result"] = td, "passed"
            batch["activation"] = p.activation * p.copies
            acct = _Account(phase="funded")
        elif ended is not None:
            if acct.phase == "eval":
                batch["eval_end"], batch["eval_result"] = td, f"failed: {ended}"
            else:
                batch["funded_end"], batch["funded_result"] = td, f"closed: {ended}" if ended != "lifetime limit" else "lifetime limit reached"
            acct = None

    for b in batches:
        b["net"] = round(b["received"] - b["fees"] - b["activation"], 2)
        if b["eval_result"] is None:
            b["eval_result"] = "running at the end"
        elif b["eval_result"] == "passed" and b["funded_result"] is None:
            b["funded_result"] = "running at the end"

    n = len(trades)
    wins = [t for t in trades if t["pnl"] > 0]
    losses = [t for t in trades if t["pnl"] <= 0]
    win_rate = len(wins) / n if n else 0.0
    z = 1.96
    wilson = None
    if n:
        den = 1 + z * z / n
        center = (win_rate + z * z / (2 * n)) / den
        margin = z * math.sqrt(win_rate * (1 - win_rate) / n + z * z / (4 * n * n)) / den
        wilson = [max(0.0, center - margin), min(1.0, center + margin)]
    gross_win = sum(t["pnl"] for t in wins)
    gross_loss = -sum(t["pnl"] for t in losses)
    fees = sum(b["fees"] for b in batches)
    activations = sum(b["activation"] for b in batches)
    received = sum(b["received"] for b in batches)
    summary = dict(
        period=[days[0][0], days[-1][0]],
        trading_days=len(days),
        copies=p.copies,
        trades=n,
        trades_per_day=n / len(days),
        win_rate=win_rate,
        win_rate_95=wilson,
        avg_win=gross_win / len(wins) if wins else 0.0,
        avg_loss=gross_loss / len(losses) if losses else 0.0,
        expectancy_r=sum(t["r"] for t in trades) / n if n else 0.0,
        profit_factor=gross_win / gross_loss if gross_loss > 0 else None,
        commissions=sum(p.commission_rt[t["instrument"]] * t["contracts"] for t in trades),
        batches=len(batches),
        passed=sum(1 for b in batches if b["eval_result"] == "passed"),
        eval_failed=sum(1 for b in batches if b["eval_result"].startswith("failed")),
        funded_closed=sum(1 for b in batches if (b["funded_result"] or "").startswith("closed")),
        lifetime_reached=sum(1 for b in batches if b["funded_result"] == "lifetime limit reached"),
        payouts=sum(len(b["payouts"]) for b in batches),
        fees=fees,
        activations=activations,
        received=received,
        net=received - fees - activations,
        eval_days=stats["eval_days"],
        funded_days=stats["funded_days"],
        ambiguous_bars=stats["ambiguous"],
        tick_resolved=0,
        tick_unresolved=0,
        tick_errors=0,
        tick_mismatched=0,
        tick_first_mismatch=None,
        tick_first_error=None,
        gap_fills=stats["gaps"],
        forced_exits=stats["forced"],
        mpl_strikes=stats["mpl_hits"],
    )
    return dict(summary=summary, batches=batches, trades=trades, daily=daily)
