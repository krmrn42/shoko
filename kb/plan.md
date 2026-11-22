# Plan

Overall status: **NOT COMPLETE** — production runs `build/launch` (deployed and verified on the run.app URLs on 2026-11-22, `5258fc6`; billing without Stripe, everyone on the free plan). Still open: the custom domain (waits on owner action 1c), Stripe live mode (owner actions 6, 12), legal pages (owner action 8), the GitHub deploy workflow (owner action 13), the GitHub token and Voyage payment method (owner actions 10, 11), launch listings, and merging `build/launch` to `main`.

Labels: ✅ Done, 🚧 In progress, ❌ Not started.

| # | Phase | Status | Notes |
|---|---|---|---|
| 0 | Research and decisions | ✅ Done | `research/`, `decisions.md` |
| 1 | Foundation: monorepo, config, database schema, auth with orgs, design system, local dev, CI | ✅ Done | PR #3. Verified locally: sign-up, orgs, OAuth flow, `list_libraries` over MCP, access tests |
| 2 | Cloud bootstrap: GCP project, Terraform state, registry, service accounts, deploy identity, budget alert | ✅ Done | PR #2. Project `stillshoko` |
| 3a | Search and ingestion: turbopuffer layer, chunking, embeddings, connectors, worker | ✅ Done | PRs #5, #6. Changes-only syncs between daily full syncs (D14a, PR #13) merged into `build/launch`. Connectors other than public GitHub are verified only against recorded HTTP |
| 3b | MCP service: token and key verification, tools, OAuth metadata, client connect test | ✅ Done | Verified in production on `build/launch` (2026-11-22): every tool with an API key and OAuth, Claude Code 2.1.330 connect, disconnect and logout; `GET`/`DELETE` 405, no listen stream, no request held, no "Truncated response body" |
| 3c | Dashboard: libraries, members, groups, agent identities, connect page | ✅ Done | Clicked through in production on `build/launch` on 2026-11-22 (sign-up with verification, libraries, Sync now, groups, agents, keys, invitations, connect, billing, settings, deletion), no CSP violation |
| 3d | Marketing site, docs for humans and agents, legal pages | 🚧 In progress | ✅ Docs, pricing, terms, privacy and security pages match `build/launch` (one consistency pass on 2026-11-22). ❌ Legal pages are drafts: entity, address and contact are owner action 8 |
| 3e | Password reset | ✅ Done | Deployed with `build/launch`; round trip verified in production on 2026-11-22 (email delivered, new password works, old refused, link single-use) |
| 4 | Billing: plans, limits, usage metering, Stripe | 🚧 In progress | ✅ Deployed without Stripe (2026-11-22): free plan, pooled free allowance and the 3-organization limit verified in production; pricing and Billing say paid plans cannot be bought yet. ✅ Built: cap rule, spending limit, payment grace, Checkout, portal, webhooks, meter reporting (test mode only). ❌ Stripe live mode not set up (owner actions 6, 12); paid paths never ran in production |
| 5 | Deploy: images, Cloud Run services, tasks, scheduler, secrets | 🚧 In progress | ✅ `build/launch` deployed 2026-11-22 (`5258fc6`, migrations 0000 to 0006, logging exclusion; plan clean). ❌ Not done: custom domain (owner actions 1b, 1c; the domain is still not verified for the Terraform account), GitHub deploy workflow never run (owner action 13 and the file on `main`), GitHub token (owner action 10), Voyage payment method (owner action 11) |
| 6 | Verification: end-to-end test, security review, real MCP client connect | 🚧 In progress | ✅ Production verification of `build/launch` on 2026-11-22 on the run.app URLs (`infra.md`, "Verified on 2026-11-22 (launch)"); three defects found and fixed there (renamed GitHub repositories, a signing key that would never rotate, tokens in Cloud Run's request log). ✅ Security findings fixed and most now verified on the deployment ([security-review.md](security-review.md)). ❌ Not verified: the custom domain, Stripe live, connectors other than public GitHub against real services, an independent re-review of the deployment |
| 7 | Domain, email, launch listings | ❌ Not started | Email (Resend) works in production; domain and listings need owner actions |

Definition of ready to launch:

1. A new person can sign up, add a public GitHub repo, connect Claude with one URL, and get a correct search result.
2. A second person in the same organization without a grant cannot read that library; a person in another organization cannot either. Both are covered by automated tests.
3. Idle monthly cost is under $20, measured.
4. Docs, pricing, terms and privacy pages exist and match what the product does.
