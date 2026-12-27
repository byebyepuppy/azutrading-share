import json
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text

from app.backtest import Params, Sizing, run_backtest
from app.database import engine

router = APIRouter()


class SizingIn(BaseModel):
    instrument: Literal["NQ", "MNQ"]
    contracts: int = Field(ge=1)
    stop_pts: float = Field(gt=0)
    target_pts: float = Field(gt=0)


class RulesIn(BaseModel):
    """Firm rules, sent by the page from its catalog (firms.ts) and saved prices."""

    firm: str
    account_type: str
    fee: float = Field(ge=0)
    activation: float = Field(ge=0)
    eval_target: float = Field(gt=0)
    eval_drawdown: float = Field(gt=0)
    eval_mpl: float | None
    funded_drawdown: float = Field(gt=0)
    funded_mpl: float | None
    payout_share_of_profit: float = Field(gt=0, le=1)
    payout_caps: list[float] = Field(min_length=1)
    lifetime_limit: float = Field(gt=0)
    profit_split: float = Field(gt=0, le=1)
    new_profit_share: float = Field(ge=0, le=1)
    min_active_days: int = Field(ge=0)
    consistency_max_day_share: float | None
    max_contracts_minis: int = Field(ge=1)


class BacktestIn(BaseModel):
    start_date: str
    end_date: str
    copies: int = Field(ge=1, le=100)
    strategy: Literal["ema_cross"] = "ema_cross"
    timeframe_min: int = Field(ge=1, le=60)
    ema_fast: int = Field(ge=1)
    ema_slow: int = Field(ge=2)
    trade_from_et: str
    flat_by_bj: str
    max_trades_per_day: int = Field(ge=1)
    eval_sizing: SizingIn
    funded_sizing: SizingIn
    commission_rt: dict[str, float]
    slippage_ticks: float = Field(ge=0)
    use_ticks: bool = False
    min_payout: float = Field(ge=0)
    rules: RulesIn


def _check(body: BacktestIn) -> None:
    if body.ema_fast >= body.ema_slow:
        raise HTTPException(400, "fast EMA must be shorter than slow EMA")
    for name, s in (("evaluation", body.eval_sizing), ("funded", body.funded_sizing)):
        minis = s.contracts if s.instrument == "NQ" else s.contracts / 10
        if minis > body.rules.max_contracts_minis:
            raise HTTPException(400, f"{name}: {s.contracts} {s.instrument} is over the {body.rules.max_contracts_minis}-mini limit")
        if s.instrument not in body.commission_rt:
            raise HTTPException(400, f"no commission for {s.instrument}")


def _summary_row(r) -> dict:
    return {"id": r.id, "created_at": str(r.created_at), "params": json.loads(r.params), "summary": json.loads(r.summary)}


@router.post("/backtests")
def create_backtest(body: BacktestIn) -> dict:
    _check(body)
    r = body.rules
    p = Params(
        start_date=body.start_date, end_date=body.end_date, copies=body.copies, timeframe_min=body.timeframe_min,
        ema_fast=body.ema_fast, ema_slow=body.ema_slow, trade_from_et=body.trade_from_et, flat_by_bj=body.flat_by_bj,
        max_trades_per_day=body.max_trades_per_day,
        eval_sizing=Sizing(**body.eval_sizing.model_dump()), funded_sizing=Sizing(**body.funded_sizing.model_dump()),
        commission_rt=body.commission_rt, slippage_ticks=body.slippage_ticks, use_ticks=False, min_payout=body.min_payout,
        fee=r.fee, activation=r.activation, eval_target=r.eval_target, eval_drawdown=r.eval_drawdown, eval_mpl=r.eval_mpl,
        funded_drawdown=r.funded_drawdown, funded_mpl=r.funded_mpl, payout_share_of_profit=r.payout_share_of_profit,
        payout_caps=r.payout_caps, lifetime_limit=r.lifetime_limit, profit_split=r.profit_split, new_profit_share=r.new_profit_share,
        min_active_days=r.min_active_days, consistency_max_day_share=r.consistency_max_day_share,
    )
    try:
        result = run_backtest(p)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    detail = {k: result[k] for k in ("batches", "trades", "daily")}
    with engine.begin() as conn:
        new_id = conn.execute(
            text("INSERT INTO backtest_runs (params, summary, detail) VALUES (:p, :s, :d)"),
            {"p": body.model_dump_json(), "s": json.dumps(result["summary"]), "d": json.dumps(detail)},
        ).lastrowid
        row = conn.execute(text("SELECT id, created_at, params, summary FROM backtest_runs WHERE id = :id"), {"id": new_id}).first()
    return _summary_row(row)


@router.get("/backtests")
def list_backtests() -> list[dict]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT id, created_at, params, summary FROM backtest_runs ORDER BY id DESC")).all()
    return [_summary_row(r) for r in rows]


@router.get("/backtests/{run_id}")
def get_backtest(run_id: int) -> dict:
    with engine.connect() as conn:
        r = conn.execute(text("SELECT id, created_at, params, summary, detail FROM backtest_runs WHERE id = :id"), {"id": run_id}).first()
    if r is None:
        raise HTTPException(404, "backtest not found")
    return {**_summary_row(r), "detail": json.loads(r.detail)}


@router.delete("/backtests/{run_id}", status_code=204)
def delete_backtest(run_id: int) -> None:
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM backtest_runs WHERE id = :id"), {"id": run_id})
