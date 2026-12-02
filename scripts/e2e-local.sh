#!/usr/bin/env bash
# End-to-end proof against live local servers: web, mcp and worker on this machine, local
# Postgres, the real GitHub connector, the turbopuffer index and (optionally) Voyage.
#
#   E2E_PASS=fake              scripts/e2e-local.sh   # offline index: a local fake turbopuffer
#   E2E_LIVE=1 E2E_PASS=fake   scripts/e2e-local.sh   # real index: volume, slices, re-sync
#   E2E_LIVE=1 E2E_PASS=voyage scripts/e2e-local.sh   # real embeddings
#
# GitHub is read only through an installation of the Shoko GitHub App (D25). Required:
#   E2E_GITHUB_INSTALLATION_ID          an installation of the app
#   E2E_REPO                            owner/name, a repository that installation covers
#   GITHUB_APP_CLIENT_ID and GITHUB_APP_PRIVATE_KEY_FILE in .env.local (the worker mints the
#   token; the key is named by path and never copied into the repository)
# The standing one is the `testshoko` installation of `stillshoko` (kb/infra.md, D24):
#   E2E_GITHUB_INSTALLATION_ID=184900422 E2E_REPO=testshoko/testpublic, with the app's
#   GITHUB_APP_ID=5879629 and GITHUB_APP_CLIENT_ID=Iv23liJVPa8iMiyEF4xc.
# Without E2E_LIVE=1 the index is apps/mcp/scripts/fake-turbopuffer.ts (the in-memory
# turbopuffer behind the real SDK, on the worker port + 1); only GitHub is contacted.
# Live parts are behind explicit flags. Needed in the environment (never in a committed file):
#   TURBOPUFFER_API_KEY                 with E2E_LIVE=1 (a development account, never production's)
#   VOYAGE_API_KEY or VOYAGEAI_API_KEY  for E2E_PASS=voyage
# Optional: E2E_REF / E2E_REF2 (tags or branches: the first sync, and a second one for the
# incremental step), E2E_GREP, E2E_QUERY (default: the repository's name; keyword search
# ranks content, not paths), E2E_PARAPHRASES (all must suit the repository),
# E2E_LEDGER, E2E_SLICE_SECONDS (fake pass, default 10), VOYAGE_REQUESTS_PER_MINUTE /
# VOYAGE_TOKENS_PER_MINUTE (voyage pass, default 3 / 10000: the free account cap).
#
# A run signs up three people, and the product allows 5 sign-ups an hour from one network
# address, counted in the database: a second run within the hour on the same DATABASE_URL
# fails with TOO_MANY_SIGNUPS. Give each run a fresh database.
#
# Everything else (DATABASE_URL, public URLs, secrets) comes from .env.local. The mcp and
# worker run from their production builds (pnpm build) on the ports in MCP_PUBLIC_URL and
# WORKER_URL; the web app runs with `next dev` on WEB_PUBLIC_URL's port, because it reads the
# email verification link from the web app's console email fallback, which prints messages
# only outside production (security review H2: verification has no bypass). The script
# migrates DATABASE_URL, starts the servers, runs apps/mcp/scripts/e2e-local.ts, and stops
# the servers on exit. Every library it creates is recorded in the ledger and its namespace
# deleted at the end, also on failure.
set -euo pipefail
cd "$(dirname "$0")/.."

[[ -f .env.local ]] || { echo ".env.local is missing (node scripts/dev-env.mjs)" >&2; exit 2; }

export E2E_PASS="${E2E_PASS:-fake}"
OFFLINE=0
if [[ "${E2E_LIVE:-}" == "1" ]]; then
  : "${TURBOPUFFER_API_KEY:?TURBOPUFFER_API_KEY must be set in the environment}"
else
  [[ "$E2E_PASS" == fake ]] || { echo "E2E_PASS=voyage needs E2E_LIVE=1" >&2; exit 2; }
  OFFLINE=1
fi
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
export E2E_WEB_LOG="$LOGS/web.log"
echo "pass=$E2E_PASS offline=$OFFLINE ports web=$WEB_PORT mcp=$MCP_PORT worker=$WORKER_PORT logs=$LOGS ledger=$E2E_LEDGER"

pnpm db:migrate >"$LOGS/migrate.log" 2>&1
if [[ ! -f apps/mcp/dist/main.mjs || ! -f apps/mcp/dist/line-matcher-worker.mjs || ! -f apps/worker/dist/main.mjs ]]; then
  pnpm build >"$LOGS/build.log" 2>&1
fi

PIDS=()
cleanup() {
  # Each server runs in its own process group (setsid), so its children stop with it.
  for pid in "${PIDS[@]}"; do kill -- "-$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT

if [[ "$OFFLINE" == 1 ]]; then
  TPUF_PORT=$((WORKER_PORT + 1))
  # The SDK reads TURBOPUFFER_BASE_URL and substitutes {region}.
  export TURBOPUFFER_API_KEY=offline-fake
  export TURBOPUFFER_BASE_URL="http://127.0.0.1:$TPUF_PORT/{region}"
  PORT="$TPUF_PORT" setsid pnpm --filter @shoko/mcp exec tsx scripts/fake-turbopuffer.ts \
    >"$LOGS/turbopuffer.log" 2>&1 &
  PIDS+=($!)
fi

setsid bash -c 'cd apps/web && exec pnpm exec next dev --port "$0"' "$WEB_PORT" \
  >"$E2E_WEB_LOG" 2>&1 &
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
