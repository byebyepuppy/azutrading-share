# AzuTrading (Review & Backtest Edition)

Standalone historical chart **Review** (with bar replay & temporary in-memory markers) and **Backtest** (prop-firm business backtest on local 1-minute NQ bars).

## Prerequisites

- Python 3.12+
- Node.js 20+ (with `npm`)
- A local SQLite database at `backend/app/azutrading_kline.db` containing 1-minute candle tables (`NQ_1m`, optionally `GC_1m`, `CL_1m`) with columns:
  `ts` (unix ms), `datetime`, `trade_date` (`YYYYMMDD`), `contract_symbol`, `open_price`, `high_price`, `low_price`, `close_price`, `volume`.

## First-Time Setup

```bash
# 1. Python environment
python3 -m venv .venv
source .venv/bin/activate
pip install -e .

# 2. Frontend dependencies
cd frontend && npm install && cd ..
```

## Run

### Single-process mode (recommended)
```bash
./serve-build.sh
```
Open: `http://127.0.0.1:8000/azutrading/`

### Development mode (hot reload)
```bash
./dev.sh
```
Open: `http://127.0.0.1:5173/azutrading/`

## Features Included

- **Review (`/azutrading/review`)**: Multi-timeframe candlestick & volume chart, floating sub-chart, date jump, bar-by-bar replay, drawing tools, and temporary in-memory chart markers (click a bar to add, click a marker to edit/delete; cleared on page refresh).
- **Backtest (`/azutrading/backtest`)**: Prop-firm evaluation/funded/payout backtest engine over local `NQ_1m` bars.
