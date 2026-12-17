#!/bin/sh
set -eu
: "${VEYR_ROOT:?Set VEYR_ROOT to a local Veyr checkout}"
export PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$VEYR_ROOT/src:$VEYR_ROOT:$VEYR_ROOT/dashboard"
python="$VEYR_ROOT/.venv/bin/python"
"$python" scripts/veyr/parity.py | bun scripts/veyr/parity.ts
lab=$(mktemp -d)
export LAB_SECRET=$(openssl rand -hex 32)
export LAB_TOKEN=$(openssl rand -hex 24)
"$python" scripts/veyr/fixture.py "$lab"
HOME="$lab" MIKROTIK_DASHBOARD__TOKEN="$LAB_TOKEN" bun src/cli.ts serve --config "$lab/config.json" --transport streamable-http --tool-surface core --memory-enabled false --mcp-host 127.0.0.1 --dashboard-host 127.0.0.1 --mcp-port 19880 --dashboard --dashboard-port 19881 >"$lab/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; rm -rf "$lab"' EXIT
sleep 3
kill -0 "$pid" || { tail -5 "$lab/server.log"; exit 1; }
curl -fsS -H "Authorization: Bearer $LAB_TOKEN" 'http://127.0.0.1:19881/api/veyr/health?device=lab'
"$python" scripts/veyr/check.py
if [ -n "${PLAYWRIGHT_CHROMIUM:-}" ]; then
  uv run --no-project --with playwright python scripts/veyr/browser.py
fi
