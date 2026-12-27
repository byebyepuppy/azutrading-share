from dotenv import load_dotenv

load_dotenv()

import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.responses import FileResponse, RedirectResponse

from app.api.backtests import router as backtests_router
from app.api.health import router as health_router
from app.api.kline import router as kline_router
from app.core.config import settings

app = FastAPI(title="AzuTrading API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin, "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router, prefix=settings.api_prefix)
app.include_router(kline_router, prefix=settings.api_prefix)
app.include_router(backtests_router, prefix=settings.api_prefix)


@app.get("/")
def root() -> RedirectResponse:
    return RedirectResponse(url="/azutrading/")


# Single-process "built mode": once `npm run build` has produced frontend/dist/, serve it
# directly from here so a local run needs only this backend process (no separate Vite server).
FRONTEND_DIST = Path(os.environ.get(
    "FRONTEND_DIST_PATH",
    Path(__file__).resolve().parent.parent.parent / "frontend" / "dist",
))

if FRONTEND_DIST.exists():
    app.mount(
        "/azutrading/assets",
        StaticFiles(directory=FRONTEND_DIST / "assets"),
        name="static-assets",
    )

    @app.get("/azutrading")
    async def azutrading_bare_redirect() -> RedirectResponse:
        return RedirectResponse(url="/azutrading/")

    @app.get("/azutrading/{full_path:path}")
    async def spa_catch_all(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=port,
    )
