# Plan

Overall status: **NOT COMPLETE** — production runs `build/release` (2026-11-22). `build/launch` combines it with the security fixes, Stripe billing and changes-only syncs, adds password reset and fixes MCP listen streams; it is verified locally but **not deployed**. Still open: deploying and verifying `build/launch` in production, Stripe live mode, the custom domain, legal pages and launch listings.

Labels: ✅ Done, 🚧 In progress, ❌ Not started.

| # | Phase | Status | Notes |
|---|---|---|---|
| 0 | Research and decisions | ✅ Done | `research/`, `decisions.md` |
| 1 | Foundation: monorepo, config, database schema, auth with orgs, design system, local dev, CI | ✅ Done | PR #3. Verified locally: sign-up, orgs, OAuth flow, `list_libraries` over MCP, access tests |
| 2 | Cloud bootstrap: GCP project, Terraform state, registry, service accounts, deploy identity, budget alert | ✅ Done | PR #2. Project `stillshoko` |
| 3a | Search and ingestion: turbopuffer layer, chunking, embeddings, connectors, worker | ✅ Done | PRs #5, #6. Changes-only syncs between daily full syncs (D14a, PR #13) merged into `build/launch`. Connectors other than public GitHub are verified only against recorded HTTP |
| 3b | MCP service: token and key verification, tools, OAuth metadata, client connect test | ✅ Done | Verified with Claude Code in production (`build/release`). On `build/launch`: JSON for both protocol eras, `GET`/`DELETE` 405, no `listChanged`, so no held listen stream; verified locally with the MCP TypeScript client and Claude Code 2.1.330, not yet in production |
| 3c | Dashboard: libraries, members, groups, agent identities, connect page | ✅ Done | Clicked through in production on 2026-11-22 (`build/release`); on `build/launch` clicked through locally against a production build (sign-up, verification, add library, connect, billing, consent) |
| 3d | Marketing site, docs for humans and agents, legal pages | 🚧 In progress | ✅ Docs, pricing, terms, privacy and security pages match `build/launch` (one consistency pass on 2026-11-22). ❌ Legal pages are drafts: entity, address and contact are owner action 8 |
| 3e | Password reset | 🚧 In progress | ✅ Built and tested on `build/launch` (request page, email, reset page, single-use 1-hour token, other sessions signed out), clicked through locally. ❌ Not deployed |
| 4 | Billing: plans, limits, usage metering, Stripe | 🚧 In progress | ✅ On `build/launch`: pooled free allowance, cap rule (`limit_reached`), spending limit, 7-day payment grace, decimal units, billable floor for hourly and 5-minute libraries, Stripe Checkout, portal, webhooks and meter reporting; Checkout reached in test mode. ❌ Not deployed; Stripe live mode not set up (owner actions 6, 12) |
| 5 | Deploy: images, Cloud Run services, tasks, scheduler, secrets | 🚧 In progress | ✅ `build/release` deployed 2026-11-22 (`infra.md`). On `build/launch`: Terraform updated for the new per-service variables (`terraform validate` only, not planned or applied); the three images build and start with only their own variables. ❌ Not done: deploy of `build/launch` with migrations 0003 to 0005, custom domain (owner actions 1b, 1c), GitHub deploy workflow never run (owner action 13 and the file on `main`), GitHub token (owner action 10), Voyage payment method (owner action 11) |
| 6 | Verification: end-to-end test, security review, real MCP client connect | 🚧 In progress | ✅ Production run of `build/release` on 2026-11-22. ✅ On `build/launch` locally: full test suite, migration chain on real Postgres, offline end-to-end script, browser run with no CSP violations, Claude Code without held streams. ✅ Security review findings all fixed in code ([security-review.md](security-review.md)). ❌ Production verification of `build/launch` not done |
| 7 | Domain, email, launch listings | ❌ Not started | Email (Resend) works in production; domain and listings need owner actions |

Definition of ready to launch:

1. A new person can sign up, add a public GitHub repo, connect Claude with one URL, and get a correct search result.
2. A second person in the same organization without a grant cannot read that library; a person in another organization cannot either. Both are covered by automated tests.
3. Idle monthly cost is under $20, measured.
4. Docs, pricing, terms and privacy pages exist and match what the product does.
