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
| A rule (limit, plan state, permission) | One test per row of the rule, including the boundary |
| Anything that reads libraries or organization data | A test that a member without a grant and a member of another organization get nothing |
| A bug fix | A regression test that fails on the base commit |
| A security finding | The proof of concept turned into a test |
| A migration | A case in `packages/db/test/migrations.test.ts` from the previous state with data |
| A connector | Recorded HTTP with `mockFetch`: paging, rate limits, errors, delta, removals |
| An env variable | `packages/config` test; `service-env.test.ts` must agree with Terraform |
| UI | A `journey-tester` run with screenshots (desktop, phone, dark) attached to the PR |
| Sync → search → MCP path | `E2E_PASS=fake scripts/e2e-local.sh` passes |

## How

- Vitest only. No mocking of the database or of our own packages. Outside services are faked at the HTTP edge (`mockFetch`, the in-memory turbopuffer, the fake embedder).
- Tests never read `.env`; CI has none. Set `TEST_DATABASE_URL` yourself.
- Live tests against real vendors stay behind their flags and are not part of CI; production is verified by the `release` agent.
- A test that needs sleeping or retrying to pass is a defect to fix.

## Coverage

- Changed logic in `packages/*`: at least 90% of lines, and every branch that encodes a rule in `access`, `auth` and `billing`.
- CI enforces thresholds in `vitest.config.ts` as a ratchet: raise them when coverage rises, never lower them.
- Coverage without assertions on outcomes does not count.

## Before pushing

`pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build`, with no `.env` in play.
