---
name: shoko-testing
description: Shoko's testing baseline: which tests a change must bring, coverage expectations, frameworks and how end-to-end testing is done. Load when writing or judging tests.
---

# Testing baseline

Goal: a reviewer who reads only the tests learns what the change promises, and a later change that breaks the promise fails CI. Tests prove behaviour, not lines.

## What a change brings

| Change | Required |
|---|---|
| Any logic | Vitest tests of behaviour through the public function or HTTP route, against real Postgres (`setupTestDatabase`, `fixtures`) |
| A rule (limit, plan state, permission) | One test per row of the rule, including the boundary. A rule that depends on the date (a billing period, a month, a grace period, an expiry) fixes the clock (`vi.useFakeTimers({ toFake: ["Date"] })`, `vi.setSystemTime`) and has a row on a period's last day and its first |
| A rule over a sequence of events (at most once, retried until sent, one worker at a time, a limit several inputs move) | Before the first review: the rule as one invariant in the PR body, and a test that walks every sequence of up to 3 or 4 of the events and checks it after each step; the reviewer judges the code against that invariant. Patched case by case, #306 and #307 had a new finding in 4 of 5 and 5 of 7 review rounds |
| Anything that reads libraries or organization data | A test that a member without a grant and a member of another organization get nothing |
| A bug fix | A regression test that fails on the base commit |
| A security finding | The proof of concept turned into a test |
| A migration | A case in `packages/db/test/migrations.test.ts` from the previous state with data |
| A connector | Recorded HTTP with `mockFetch`: paging, rate limits, errors, delta, removals |
| An env variable | `packages/config` test; `service-env.test.ts` must agree with Terraform |
| UI | A `journey-tester` run with screenshots (desktop, phone, dark) attached to the PR: visible in a PR comment, from an `evidence/pr-<number>` branch pinned to a commit (how: `journey-tester`) |
| Billing or the Stripe webhook (`packages/billing`, `apps/web/app/api/stripe`, `apps/web/lib/stripe-webhook.ts`, Checkout, portal and organization deletion in `apps/web/lib/dashboard`, the worker's usage report and non-payment steps) | The affected rows of the rule tables with the fake Stripe, and a passing `scripts/e2e-stripe-test.sh` on the PR's head with its Result block in the PR (`kb/dev-guide.md`, "Stripe test-mode run"). A step marked as a known issue stays marked until that issue's PR removes the mark. Never ask the owner to pay to test what test mode can show |
| Sync → search → MCP path | Engine tests against the in-memory index, and an MCP tool call on your stack. `scripts/e2e-local.sh` needs a real GitHub App installation and key: `release` or the owner runs it |

## How

- Vitest only. No mocking of the database or of our own packages. Outside services are faked at the HTTP edge (`mockFetch`, the in-memory turbopuffer, the fake embedder).
- Tests never read `.env`; CI has none.
- Use your own test database: the default `shoko_test` is shared by every worktree and each test file truncates it, so parallel agents destroy each other's runs. Create one in the local Postgres (`shoko_test_<worktree>`) and export `TEST_DATABASE_URL`; drop it when done.
- A proof of concept lives in `<app or package>/test/*.poc.test.ts` while you work; it becomes a regression test or is deleted before the PR.
- Live tests against real vendors stay behind their flags and are not part of CI; for Stripe that is `scripts/e2e-stripe-test.sh` (test mode only, about 10 minutes, refuses a live key, deletes what it creates). On the owner's machine its key is `STRIPE_SK` in the main checkout's `.env`, a test key (the owner, 2026-11-27): run `STRIPE_TEST_KEY_FILE="$(git worktree list --porcelain | head -1 | cut -d' ' -f2)/.env" scripts/e2e-stripe-test.sh`, let the script read it (never open or print `.env`), and do not ask the owner for a key. Production is verified by the `release` agent; between deploys `watch` checks its health (`shoko-reliability`).
- Logic in `packages/ui` that is a pure function (focus order, formatting) gets a Vitest test like any logic; rendering and interaction are proven by journeys.
- A full check outlasts a foreground command: run it in the background and wait for it to finish.
- A test that needs sleeping or retrying to pass is a defect to fix.

## Order of work

The order is the point: tests written after the code describe the code, not the promise.

1. List the user journeys the change affects, before writing code. The list goes in the PR body.
2. Write the tests of the core journeys first, happy path and edge cases, and see them fail.
3. Implement until they pass.
4. Add tests for the happy paths and edge cases still missing.
5. Check coverage, add tests for the large gaps, and repeat until changed lines reach 90%.

## Coverage

```sh
pnpm test:coverage       # whole suite with coverage; fails under a floor in vitest.config.ts (CI runs this)
pnpm coverage:changed    # from that report: per changed file, the changed lines no test ran; fails under 90% in packages/*
COVERAGE_FLOORS=off pnpm test:coverage packages/billing   # one package's tests while iterating, then coverage:changed
```

- Changed logic in `packages/*`: at least 90% of changed lines (CI enforces it with `coverage:changed` against `origin/main`), and every branch that encodes a rule in `access`, `auth` and `billing` (the reviewer checks this; no tool can tell a rule from another branch).
- The floors in `vitest.config.ts` are a ratchet per package: raise them when coverage rises, never lower them. React pages and components are outside them; journeys prove those.
- A filtered run under-reports code that other packages' tests exercise; the whole suite is the measure.
- Coverage without assertions on outcomes does not count.

## Before pushing

`pnpm typecheck && pnpm lint && pnpm format:check && pnpm test:coverage && pnpm coverage:changed && pnpm build`, with no `.env` in play.
