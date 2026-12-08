#!/usr/bin/env bash
# The paid path end to end against Stripe TEST MODE with Shoko in a local stack: Checkout,
# Team's $20 renewing in advance with no usage line, a failed payment through to deletion,
# cancellations, organization deletion, webhook replay. About ten minutes; exit 0 only if
# every step passed and nothing of the run is left in Stripe. What it does and checks:
# apps/mcp/scripts/stripe-e2e.ts. When to run it: kb/dev-guide.md, "Stripe test-mode run".
#
#   scripts/e2e-stripe-test.sh              # the run
#   scripts/e2e-stripe-test.sh --cleanup    # only delete what runs that died left in Stripe
#   scripts/e2e-stripe-test.sh --help       # usage; any other argument is refused
#
# The test key is named, never passed on a command line:
#   neither variable       ~/.config/shoko/stripe-test-key: a file holding only the test key,
#                          made once by the owner (mode 600)
#   STRIPE_TEST_KEY_FILE   another such file, or a dotenv file with STRIPE_SECRET_KEY or
#                          STRIPE_SK (STRIPE_TEST_KEY_VAR names another variable); a .env
#                          is read only when named here
#   STRIPE_TEST_KEY_ENV    the name of an environment variable holding the key
# A live key, or a variable named as live or production, is refused.
#
# Needs: pnpm install, the local Postgres (docker compose up -d), a Chromium (E2E_CHROMIUM
# names the binary when it is not in /usr/bin), and the standing test-mode objects
# (pnpm stripe:setup, once per Stripe account). It replaces this worktree's `pnpm stack`.
# E2E_KEEP_STACK=1 leaves the stack up afterwards. Not part of CI: it needs a vendor key.
set -euo pipefail
cd "$(dirname "$0")/.."
cd apps/mcp
# One process, so Ctrl-C reaches the run itself and it can clean up (no pnpm or tsx wrapper).
exec node --import tsx scripts/stripe-e2e.ts "$@"
