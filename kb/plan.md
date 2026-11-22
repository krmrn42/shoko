# Plan

Overall status: **NOT COMPLETE** — features 3a–3d are built and integrated on `build/integration`; billing, deploy, verification on a deployment and launch remain.

Labels: ✅ Done, 🚧 In progress, ❌ Not started.

| # | Phase | Status | Notes |
|---|---|---|---|
| 0 | Research and decisions | ✅ Done | `research/`, `decisions.md` |
| 1 | Foundation: monorepo, config, database schema, auth with orgs, design system, local dev, CI | ✅ Done | PR #3. Verified locally: sign-up, orgs, OAuth flow, `list_libraries` over MCP, access tests |
| 2 | Cloud bootstrap: GCP project, Terraform state, registry, service accounts, deploy identity, budget alert | ✅ Done | PR #2. Project `stillshoko`. Cloud Run services written but not created |
| 3a | Search and ingestion: turbopuffer layer, chunking, embeddings, connectors, worker | ✅ Done | PRs #5, #6, integrated in `build/integration`. Verified locally end to end against real GitHub, turbopuffer and Voyage (`scripts/e2e-local.sh`). Connectors other than public GitHub are verified only against recorded HTTP |
| 3b | MCP service: token and key verification, tools, OAuth metadata, client connect test | ✅ Done | PR #5. All five tools verified over HTTP with an OAuth token and an API key; disconnecting a client revokes its tokens at once. A real third-party MCP client (Claude, Cursor) is phase 6 |
| 3c | Dashboard: libraries, members, groups, agent identities, connect page | ✅ Done | PR #7, integrated. Server operations verified end to end; the UI itself was not clicked through in the integration run |
| 3d | Marketing site, docs for humans and agents, legal pages | ✅ Done | PR #4; docs corrected to match the code in `build/integration`. Legal pages are drafts awaiting the owner |
| 4 | Billing: plans, limits, usage metering, Stripe | 🚧 In progress | Free-tier limits, usage snapshots and spend ceiling enforced by the worker; Stripe checkout, portal and meter reporting not built |
| 5 | Deploy: images, Cloud Run services, tasks, scheduler, secrets | 🚧 In progress | Three images build from `build/integration`; `build/deploy` not merged yet. Set `VOYAGE_REQUESTS_PER_MINUTE` / `VOYAGE_TOKENS_PER_MINUTE` while the Voyage account is capped |
| 6 | Verification: end-to-end test, security review, real MCP client connect | 🚧 In progress | Local end-to-end run done (`scripts/e2e-local.sh`; offline fake pass also after the security fixes). Security review done 2026-11-22 ([security-review.md](security-review.md)): its findings are fixed on `build/security-fixes` except M2, I1 and I3, which are with the release work. A real MCP client against a deployed URL and an end-to-end run on the deployment are not done |
| 7 | Domain, email, launch listings | ❌ Not started | Needs owner actions |

Definition of ready to launch:

1. A new person can sign up, add a public GitHub repo, connect Claude with one URL, and get a correct search result.
2. A second person in the same organization without a grant cannot read that library; a person in another organization cannot either. Both are covered by automated tests.
3. Idle monthly cost is under $20, measured.
4. Docs, pricing, terms and privacy pages exist and match what the product does.
