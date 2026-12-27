#!/usr/bin/env bash
# Dev mode: backend (uvicorn --reload, :8000) + frontend (Vite, :5173).
# Open http://127.0.0.1:5173/azutrading/ in your browser. Ctrl+C stops both.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cleanup() {
    if [[ -n "${BACKEND_PID:-}" ]]; then
        kill "$BACKEND_PID" 2>/dev/null || true
    fi
}
trap cleanup EXIT INT TERM

echo "Starting backend (uvicorn --reload) on http://127.0.0.1:8000 ..."
(
    cd "$ROOT_DIR/backend"
    source "$ROOT_DIR/.venv/bin/activate"
    exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
) &
BACKEND_PID=$!

echo "Starting frontend (Vite) on http://127.0.0.1:5173/azutrading/ ..."
cd "$ROOT_DIR/frontend"
npm run dev
