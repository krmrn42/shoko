#!/usr/bin/env bash
# End-to-end proof against live local servers: web, mcp and worker on this machine, local
# Postgres, the real GitHub connector, the real turbopuffer index and (optionally) Voyage.
#
#   E2E_LIVE=1 E2E_PASS=fake   scripts/e2e-local.sh   # mid-sized repo: volume, slices, re-sync
#   E2E_LIVE=1 E2E_PASS=voyage scripts/e2e-local.sh   # tiny repo: real embeddings
#
# Live parts are behind explicit flags. Needed in the environment (never in a committed file):
#   TURBOPUFFER_API_KEY                 always (E2E_LIVE=1)
#   VOYAGE_API_KEY or VOYAGEAI_API_KEY  for E2E_PASS=voyage
# Optional: GITHUB_TOKEN (unauthenticated GitHub allows 60 API calls an hour per IP; one fake
# pass uses about 15), E2E_REPO / E2E_REF / E2E_REF2, E2E_PARAPHRASES, E2E_LEDGER,
# E2E_SLICE_SECONDS (fake pass, default 10), VOYAGE_REQUESTS_PER_MINUTE /
# VOYAGE_TOKENS_PER_MINUTE (voyage pass, default 3 / 10000: the free account cap).
#
# Everything else (DATABASE_URL, public URLs, secrets) comes from .env.local. The servers run
# from the production builds (pnpm build) on the ports in WEB_PUBLIC_URL, MCP_PUBLIC_URL and
# WORKER_URL. The script migrates DATABASE_URL, starts the three servers, runs
# apps/mcp/scripts/e2e-local.ts, and stops the servers on exit. Every library it creates is
# recorded in the ledger and its namespace deleted at the end, also on failure.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${E2E_LIVE:-}" != "1" ]]; then
  echo "This talks to turbopuffer (and Voyage with E2E_PASS=voyage). Set E2E_LIVE=1 to run it." >&2
  exit 2
fi
: "${TURBOPUFFER_API_KEY:?TURBOPUFFER_API_KEY must be set in the environment}"
[[ -f .env.local ]] || { echo ".env.local is missing (node scripts/dev-env.mjs)" >&2; exit 2; }

export E2E_PASS="${E2E_PASS:-fake}"
case "$E2E_PASS" in
  fake)
    export EMBEDDING_PROVIDER=fake
    export SYNC_SLICE_SECONDS="${E2E_SLICE_SECONDS:-10}"
    ;;
  voyage)
    export VOYAGE_API_KEY="${VOYAGE_API_KEY:-${VOYAGEAI_API_KEY:-}}"
    : "${VOYAGE_API_KEY:?VOYAGE_API_KEY (or VOYAGEAI_API_KEY) must be set for E2E_PASS=voyage}"
    export EMBEDDING_PROVIDER=voyage
    export VOYAGE_REQUESTS_PER_MINUTE="${VOYAGE_REQUESTS_PER_MINUTE:-3}"
    export VOYAGE_TOKENS_PER_MINUTE="${VOYAGE_TOKENS_PER_MINUTE:-10000}"
    ;;
  *) echo "E2E_PASS must be fake or voyage" >&2; exit 2 ;;
esac
export E2E_LEDGER="${E2E_LEDGER:-${TMPDIR:-/tmp}/shoko-e2e-ledger.txt}"

port_of() { # port of a URL variable from the environment or .env.local
  local name="$1" value="${!1:-}"
  [[ -n "$value" ]] || value="$(grep -E "^$name=" .env.local | tail -1 | cut -d= -f2-)"
  value="${value##*:}"
  echo "${value%%/*}"
}
WEB_PORT="$(port_of WEB_PUBLIC_URL)"
MCP_PORT="$(port_of MCP_PUBLIC_URL)"
WORKER_PORT="$(port_of WORKER_URL)"

LOGS="${E2E_LOG_DIR:-$(mktemp -d)}"
echo "pass=$E2E_PASS ports web=$WEB_PORT mcp=$MCP_PORT worker=$WORKER_PORT logs=$LOGS ledger=$E2E_LEDGER"

pnpm db:migrate >"$LOGS/migrate.log" 2>&1
if [[ ! -f apps/web/.next/BUILD_ID || ! -f apps/mcp/dist/main.mjs || ! -f apps/worker/dist/main.mjs ]]; then
  pnpm build >"$LOGS/build.log" 2>&1
fi

PIDS=()
cleanup() {
  # Each server runs in its own process group (setsid), so its children stop with it.
  for pid in "${PIDS[@]}"; do kill -- "-$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT

# `next start` forces NODE_ENV=production, where the config refuses the fake embedder, so the
# fake pass runs the web app with `next dev` instead.
WEB_MODE=start
[[ "$EMBEDDING_PROVIDER" == fake ]] && WEB_MODE=dev
setsid bash -c 'cd apps/web && exec pnpm exec next "$1" --port "$0"' "$WEB_PORT" "$WEB_MODE" \
  >"$LOGS/web.log" 2>&1 &
PIDS+=($!)
PORT="$MCP_PORT" setsid node apps/mcp/dist/main.mjs >"$LOGS/mcp.log" 2>&1 &
PIDS+=($!)
PORT="$WORKER_PORT" setsid node apps/worker/dist/main.mjs >"$LOGS/worker.log" 2>&1 &
PIDS+=($!)

wait_for() {
  for _ in $(seq 1 240); do
    curl -fsS "$1" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "not healthy: $1 (see $LOGS)" >&2
  return 1
}
wait_for "http://localhost:$WEB_PORT/api/health"
wait_for "http://localhost:$MCP_PORT/health"
wait_for "http://localhost:$WORKER_PORT/health"

pnpm --filter @shoko/mcp exec tsx scripts/e2e-local.ts 2>&1 | tee "$LOGS/e2e.log"
exit "${PIPESTATUS[0]}"
