#!/usr/bin/env bash
# Built mode: build frontend once, then serve everything from the single
# Python backend process on http://127.0.0.1:8000/azutrading/ (no sudo, no certs).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Building frontend..."
(cd "$ROOT_DIR/frontend" && npm run build)

echo "Starting server on http://127.0.0.1:8000/azutrading/ ..."
cd "$ROOT_DIR/backend"
source "$ROOT_DIR/.venv/bin/activate"
exec python -m app.main
