from pathlib import Path

from sqlalchemy import Column, DateTime, Integer, MetaData, Table, Text, create_engine, event, func

DB_PATH = Path(__file__).resolve().parent / "azutrading_kline.db"
engine = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False})


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_conn, _):
    dbapi_conn.execute("PRAGMA journal_mode=WAL")
    dbapi_conn.execute("PRAGMA foreign_keys=ON")


metadata = MetaData()

# Backtest page: one row per run. params / summary / detail are JSON -
# detail (batches, trades, daily rows) is only read when a run is opened.
backtest_runs_table = Table(
    "backtest_runs",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("created_at", DateTime, nullable=False, server_default=func.now()),
    Column("params", Text, nullable=False),
    Column("summary", Text, nullable=False),
    Column("detail", Text, nullable=False),
)

metadata.create_all(engine)
