#!/usr/bin/env bash
# The paid path end to end against Stripe TEST MODE with Shoko in a local stack: Checkout,
# usage on the renewal invoice, a failed payment through to deletion, cancellations,
# organization deletion, webhook replay. About ten minutes; exit 0 only if every step passed
# and nothing of the run is left in Stripe. What it does and checks:
# apps/mcp/scripts/stripe-e2e.ts. When to run it: kb/dev-guide.md, "Stripe test-mode run".
#
#   scripts/e2e-stripe-test.sh              # the run
#   scripts/e2e-stripe-test.sh --cleanup    # only delete what earlier runs left in Stripe
#
# The test key is named, never passed on a command line:
#   STRIPE_TEST_KEY_FILE   a dotenv file with STRIPE_SECRET_KEY or STRIPE_SK (STRIPE_TEST_KEY_VAR
#                          names another variable), or a file holding only the key
#   STRIPE_TEST_KEY_ENV    the name of an environment variable holding the key
#   neither                the repository's .env (this worktree's, else the main checkout's)
# A live key, or a variable named as live or production, is refused.
#
# Needs: pnpm install, the local Postgres (docker compose up -d), a Chromium (E2E_CHROMIUM
# names the binary when it is not in /usr/bin), and the standing test-mode objects
# (pnpm stripe:setup, once per Stripe account). It replaces this worktree's `pnpm stack`.
# E2E_KEEP_STACK=1 leaves the stack up afterwards. Not part of CI: it needs a vendor key.
set -euo pipefail
cd "$(dirname "$0")/.."
cd apps/mcp
exec pnpm exec tsx scripts/stripe-e2e.ts "$@"
