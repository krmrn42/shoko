# Plan

Overall status: **NOT COMPLETE** — the full product is deployed and verified on the run.app URLs (2026-11-22, `build/release`); billing (Stripe), the custom domain, password reset pages, the security review's application findings and launch remain.

Labels: ✅ Done, 🚧 In progress, ❌ Not started.

| # | Phase | Status | Notes |
|---|---|---|---|
| 0 | Research and decisions | ✅ Done | `research/`, `decisions.md` |
| 1 | Foundation: monorepo, config, database schema, auth with orgs, design system, local dev, CI | ✅ Done | PR #3. Verified locally: sign-up, orgs, OAuth flow, `list_libraries` over MCP, access tests |
| 2 | Cloud bootstrap: GCP project, Terraform state, registry, service accounts, deploy identity, budget alert | ✅ Done | PR #2. Project `stillshoko`. Cloud Run services written but not created |
| 3a | Search and ingestion: turbopuffer layer, chunking, embeddings, connectors, worker | ✅ Done | PRs #5, #6, integrated in `build/integration`. Verified locally end to end against real GitHub, turbopuffer and Voyage (`scripts/e2e-local.sh`). Connectors other than public GitHub are verified only against recorded HTTP |
| 3b | MCP service: token and key verification, tools, OAuth metadata, client connect test | ✅ Done | PR #5. All five tools verified over HTTP with an OAuth token and an API key; disconnecting a client revokes its tokens at once. RFC 7009 revocation for public clients fixed on `build/release` and verified with Claude Code in production |
| 3c | Dashboard: libraries, members, groups, agent identities, connect page | ✅ Done | PR #7, integrated. Clicked through in production with a headless browser on 2026-11-22: sign-up, add library, group, agent, key, invite, accept, grant, disconnect, delete |
| 3e | Password reset | ❌ Not started | The API sends the reset email (verified in production), but there is no page to request a reset and none to set the new password |
| 3d | Marketing site, docs for humans and agents, legal pages | ✅ Done | PR #4; docs corrected to match the code in `build/integration`. Legal pages are drafts awaiting the owner |
| 4 | Billing: plans, limits, usage metering, Stripe | 🚧 In progress | Free-tier limits, usage snapshots and spend ceiling enforced by the worker; at the cap a sync now applies deletions and shrinking changes and ends `limit_reached`. Stripe checkout, portal and meter reporting: another agent's branch, not on `build/release`. Queue `sync-jobs-free` exists for free-plan routing, not used yet |
| 5 | Deploy: images, Cloud Run services, tasks, scheduler, secrets | 🚧 In progress | ✅ Full product deployed 2026-11-22 from `build/release` with `infra/deploy.sh` (web `9d6bd64b0ebb-d28833`, mcp and worker `9d6bd64b0ebb`); per-service secrets, Scheduler tick enabled, Cloud Tasks in use, `terraform plan` clean. ❌ Not done: custom domain (owner actions 1b, 1c), GitHub deploy workflow never run (needs the file on `main` and the `production` environment), GitHub token (owner action 10), Voyage payment method (owner action 11) |
| 6 | Verification: end-to-end test, security review, real MCP client connect | 🚧 In progress | ✅ Local end-to-end (fake and Voyage passes) on `build/release`; ✅ production run on 2026-11-22: real sync through Cloud Tasks, all tools with an API key, Claude Code over OAuth with a cited answer, disconnect, logout revocation, access control across members and organizations, emails, deletion, cold start (`infra.md` "Verified on 2026-11-22 (release)"). 🚧 Security review: reported; its infrastructure items are fixed on `build/release`, its application findings are with another agent |
| 7 | Domain, email, launch listings | ❌ Not started | Needs owner actions |

Definition of ready to launch:

1. A new person can sign up, add a public GitHub repo, connect Claude with one URL, and get a correct search result.
2. A second person in the same organization without a grant cannot read that library; a person in another organization cannot either. Both are covered by automated tests.
3. Idle monthly cost is under $20, measured.
4. Docs, pricing, terms and privacy pages exist and match what the product does.
