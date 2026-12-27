from datetime import datetime as DateTime
from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import MetaData, Table, func, select
from sqlalchemy.exc import NoSuchTableError

from app.database import engine

router = APIRouter()

MAX_CANDLES = 5000
# Half-window size (in candles) fetched on each side of anchor_time for a
# replay "cut". Must stay in sync with ANCHOR_SIDE_CANDLES in
# frontend/src/components/KlineChart.tsx.
ANCHOR_CANDLES_PER_SIDE = 5000
Symbol = Literal["NQ", "GC", "CL"]
Timeframe = Literal["1m", "5m", "15m", "30m", "1h", "4h", "1d"]

TIMEFRAME_MINUTES: dict[str, int] = {"1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240}


def _anchor_to_range(anchor_time: int, bucket_ms: int) -> tuple[int, int]:
    half_window_ms = ANCHOR_CANDLES_PER_SIDE * bucket_ms
    return anchor_time - half_window_ms, anchor_time + half_window_ms


class Candle(BaseModel):
    ts: int
    datetime: DateTime
    trade_date: int
    contract_symbol: str
    open_price: float
    high_price: float
    low_price: float
    close_price: float
    volume: int


@lru_cache(maxsize=None)
def _get_base_table(symbol: Symbol) -> Table:
    name = f"{symbol}_1m"
    try:
        return Table(name, MetaData(), autoload_with=engine)
    except NoSuchTableError:
        raise HTTPException(503, f"{name} table not found in local SQLite database")


def _get_intraday_candles(
    table: Table, interval: int, start_time: int | None, end_time: int | None
) -> list[Candle]:
    bucket_ms = interval * 60_000
    range_ms = MAX_CANDLES * bucket_ms

    if start_time is not None and end_time is not None:
        lo, hi = start_time, end_time
    elif start_time is not None:
        lo, hi = start_time, start_time + range_ms
    elif end_time is not None:
        lo, hi = end_time - range_ms, end_time
    else:
        with engine.connect() as conn:
            max_ts = conn.execute(select(func.max(table.c.ts))).scalar()
        if max_ts is None:
            return []
        lo, hi = max_ts - range_ms, max_ts

    # Bucketing by integer division of ts (unix ms) groups rows into fixed
    # bucket_ms-wide windows aligned to the epoch, matching how the previous
    # pandas .resample() anchored fixed-frequency buckets. Must use `//`
    # (floordiv) rather than `/` — SQLAlchemy renders plain `/` as true
    # division (adds "+ 0.0"), which would make every row its own bucket.
    bucket = (table.c.ts // bucket_ms).label("bucket")
    bounds = (
        select(
            bucket,
            func.min(table.c.ts).label("open_ts"),
            func.max(table.c.ts).label("close_ts"),
            func.max(table.c.high_price).label("high_price"),
            func.min(table.c.low_price).label("low_price"),
            func.sum(table.c.volume).label("volume"),
        )
        .where(table.c.ts >= lo, table.c.ts <= hi)
        .group_by(bucket)
        .subquery()
    )

    open_row = table.alias("open_row")
    close_row = table.alias("close_row")

    stmt = (
        select(
            open_row.c.ts,
            open_row.c.datetime,
            open_row.c.trade_date,
            open_row.c.contract_symbol,
            open_row.c.open_price,
            bounds.c.high_price,
            bounds.c.low_price,
            close_row.c.close_price,
            bounds.c.volume,
        )
        .join(open_row, open_row.c.ts == bounds.c.open_ts)
        .join(close_row, close_row.c.ts == bounds.c.close_ts)
        .order_by(bounds.c.bucket.asc())
    )

    with engine.connect() as conn:
        rows = conn.execute(stmt).mappings().all()
    return [Candle(**dict(row)) for row in rows]


def _get_daily_candles(table: Table, start_date: int | None, end_date: int | None) -> list[Candle]:
    bounds = select(
        table.c.trade_date,
        func.min(table.c.ts).label("open_ts"),
        func.max(table.c.ts).label("close_ts"),
        func.max(table.c.high_price).label("high_price"),
        func.min(table.c.low_price).label("low_price"),
        func.sum(table.c.volume).label("volume"),
    )
    if start_date is not None:
        bounds = bounds.where(table.c.trade_date >= start_date)
    if end_date is not None:
        bounds = bounds.where(table.c.trade_date <= end_date)
    bounds = bounds.group_by(table.c.trade_date).subquery()

    open_row = table.alias("open_row")
    close_row = table.alias("close_row")

    stmt = (
        select(
            bounds.c.trade_date,
            open_row.c.ts,
            open_row.c.datetime,
            open_row.c.contract_symbol,
            open_row.c.open_price,
            bounds.c.high_price,
            bounds.c.low_price,
            close_row.c.close_price,
            bounds.c.volume,
        )
        .join(open_row, open_row.c.ts == bounds.c.open_ts)
        .join(close_row, close_row.c.ts == bounds.c.close_ts)
        .order_by(bounds.c.trade_date.asc())
    )

    with engine.connect() as conn:
        rows = conn.execute(stmt).mappings().all()
    return [Candle(**dict(row)) for row in rows]


@router.get("/kline/trade-dates")
def get_trade_dates(symbol: Symbol) -> dict[str, list[int]]:
    table = _get_base_table(symbol)
    stmt = select(table.c.trade_date).distinct().order_by(table.c.trade_date.asc())
    with engine.connect() as conn:
        dates = [row[0] for row in conn.execute(stmt).all()]
    return {"dates": dates}


@router.get("/kline", response_model=list[Candle])
def get_kline(
    symbol: Symbol,
    timeframe: Timeframe,
    start_time: int | None = Query(None, description="unix ms, inclusive; not valid for timeframe=1d"),
    end_time: int | None = Query(None, description="unix ms, inclusive; not valid for timeframe=1d"),
    start_date: int | None = Query(None, description="YYYYMMDD, inclusive; only valid for timeframe=1d"),
    end_date: int | None = Query(None, description="YYYYMMDD, inclusive; only valid for timeframe=1d"),
    anchor_time: int | None = Query(
        None,
        description=(
            "unix ms; center of a symmetric window of +/- ANCHOR_CANDLES_PER_SIDE candles; "
            "not valid for timeframe=1d; mutually exclusive with start_time/end_time"
        ),
    ),
) -> list[Candle]:
    if timeframe == "1d":
        if start_time is not None or end_time is not None:
            raise HTTPException(400, "timeframe=1d uses start_date/end_date, not start_time/end_time")
        if anchor_time is not None:
            raise HTTPException(400, "anchor_time is not valid for timeframe=1d")
        if start_date is not None and end_date is not None and end_date <= start_date:
            raise HTTPException(400, "end_date must be greater than start_date")
    else:
        if start_date is not None or end_date is not None:
            raise HTTPException(400, "start_date/end_date are only valid for timeframe=1d")
        if anchor_time is not None and (start_time is not None or end_time is not None):
            raise HTTPException(400, "anchor_time is mutually exclusive with start_time/end_time")
        if start_time is not None and end_time is not None and end_time <= start_time:
            raise HTTPException(400, "end_time must be greater than start_time")

    table = _get_base_table(symbol)

    if timeframe == "1d":
        return _get_daily_candles(table, start_date, end_date)

    interval = TIMEFRAME_MINUTES[timeframe]

    if anchor_time is not None:
        bucket_ms = interval * 60_000
        start_time, end_time = _anchor_to_range(anchor_time, bucket_ms)

    if timeframe != "1m":
        return _get_intraday_candles(table, interval, start_time, end_time)

    stmt = select(table)
    if start_time is not None:
        stmt = stmt.where(table.c.ts >= start_time)
    if end_time is not None:
        stmt = stmt.where(table.c.ts <= end_time)

    # Only when start_time alone is given do we want the rows from start
    # forward; every other case wants the rows closest to the end (or the
    # latest rows if no bounds at all). When both bounds are given (e.g. an
    # anchor_time window) the range itself already bounds the result, so no
    # row-count limit is applied - otherwise it would discard everything on
    # one side of the anchor.
    both_bounds_given = start_time is not None and end_time is not None
    pick_ascending = start_time is not None and end_time is None
    ordered = stmt.order_by(table.c.ts.asc() if pick_ascending else table.c.ts.desc())
    inner = (ordered if both_bounds_given else ordered.limit(MAX_CANDLES)).subquery()
    outer = select(inner).order_by(inner.c.ts.asc())

    with engine.connect() as conn:
        rows = [dict(row) for row in conn.execute(outer).mappings().all()]

    return [Candle(**row) for row in rows]
