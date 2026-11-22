# Plan

Overall status: **NOT COMPLETE** — foundation and cloud bootstrap done; the foundation is live on run.app URLs; feature builds running.

Labels: ✅ Done, 🚧 In progress, ❌ Not started.

| # | Phase | Status | Notes |
|---|---|---|---|
| 0 | Research and decisions | ✅ Done | `research/`, `decisions.md` |
| 1 | Foundation: monorepo, config, database schema, auth with orgs, design system, local dev, CI | ✅ Done | PR #3. Verified locally: sign-up, orgs, OAuth flow, `list_libraries` over MCP, access tests |
| 2 | Cloud bootstrap: GCP project, Terraform state, registry, service accounts, deploy identity, budget alert | ✅ Done | PR #2. Project `stillshoko`. Cloud Run services written but not created |
| 3a | Search and ingestion: turbopuffer layer, chunking, embeddings, connectors, worker | ❌ Not started | After 1 |
| 3b | MCP service: token and key verification, tools, OAuth metadata, client connect test | ❌ Not started | After 1; tools wired after 3a |
| 3c | Dashboard: libraries, members, groups, agent identities, connect page | ❌ Not started | After 1 |
| 3d | Marketing site, docs for humans and agents, legal pages | ❌ Not started | After 1 |
| 4 | Billing: plans, limits, usage metering, Stripe | ❌ Not started | Runs without Stripe keys |
| 5 | Deploy: images, Cloud Run services, tasks, scheduler, secrets | 🚧 In progress | 2026-11-22: the foundation (sign-up, orgs, OAuth server, MCP with `list_libraries`, stub worker) is live on run.app URLs with Neon, secrets, migrate job and `infra/deploy.sh`; verified end to end, including a real Claude Code client (see `infra.md`). Not done: custom domain (owner DNS + verification), Scheduler tick paused until the worker has `/internal/tick`, Cloud Tasks unused until phase 3a, GitHub deploy workflow never run. Each later feature merge needs its own deploy |
| 6 | Verification: end-to-end test, security review, real MCP client connect | ❌ Not started | |
| 7 | Domain, email, launch listings | ❌ Not started | Needs owner actions |

Definition of ready to launch:

1. A new person can sign up, add a public GitHub repo, connect Claude with one URL, and get a correct search result.
2. A second person in the same organization without a grant cannot read that library; a person in another organization cannot either. Both are covered by automated tests.
3. Idle monthly cost is under $20, measured.
4. Docs, pricing, terms and privacy pages exist and match what the product does.
