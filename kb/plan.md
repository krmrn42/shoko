# Plan

Overall status: **NOT COMPLETE.** Production runs `cb96f5d3ac0a` (`build/launch` with both security reviews' fixes, deployed and verified on the run.app URLs on 2026-11-22) with migrations 0000 to 0009; billing without Stripe, everyone on the free plan. Everything since is merged into `build/launch` but ❌ not deployed. The pull request "Shoko MVP" (`build/launch` into `main`) waits for the owner. A third security review (2026-11-22) found two N1 bypasses (F1 High, F2 Medium) and four smaller issues (F3–F6), a re-check of those fixes found five more (R1–R5: a lockout, a race, tokens minted on GET, an Origin bypass, an enumeration), and a second re-check (review 5: budgets spent by refused requests, a proof-binding race) is fixed on `build/security-fixes-4` (PR #21), also merged ([security-review.md](security-review.md), "Third review").

Merged into `build/launch` on 2026-11-22 but ❌ not deployed (production still runs `cb96f5d3ac0a` with migrations 0000 to 0009 on the run.app URLs): the launch kit (PR #17: `kb/launch/`, `server.json`, `llms.txt` fix), activation metrics (PR #18: migration `0010_activation`, `mcp_tool_days`, `users.signup_source`), the third review's fixes and their re-checks (PR #19: migration `0011_signup_proofs`; PR #21: review 5's fixes, no migration) and the Stripe test-mode fixes (PR #20: F5, migration `0012_billing_credit_reset`). The migrations form one chain 0010 → 0011 → 0012 after production's 0009, checked on a fresh database and on one migrated to 0009 first. Launch requirements still open, in the order they block (the runbook is [launch-checklist.md](launch-checklist.md)):

0. Deploy `build/launch` with PRs #17 to #20 (migrations 0010 to 0012), then check F1/F2 and the activation counts in production. ✅ Merged into `build/launch`; ❌ not deployed. Deploy and check by an agent with the owner's go-ahead.

1. Custom domain: ✅ DNS records in Route 53 (2026-11-22 17:09 UTC). ❌ Verify `stillshoko.com` for the Terraform account (owner action 1c; an agent's Site Verification API attempt lacked the scope), then mappings, certificates and the URL switch (an agent can do these with the owner's go-ahead).
2. GitHub token for public repositories. Owner (action 10).
3. Voyage payment method, then remove the client-side cap. Owner (action 11). Until then a mid-sized repository takes an hour or more and large or dense documents are deferred.
4. GitHub `production` environment and branch protection on `main` (security review N12). Owner (action 13).
5. Merge "Shoko MVP" into `main`, close PRs #1 to #15; the deploy workflow then runs for the first time. Owner.
6. Legal entity, address and contact on the terms and privacy pages; subprocessor terms. Owner (action 8).
7. Mailboxes `hello@`, `support@`, `security@stillshoko.com`. Owner.
8. Stripe live mode. Owner (actions 6, 12).
9. Launch listings (official MCP registry first). Owner, after the domain.

Labels: ✅ Done, 🚧 In progress, ❌ Not started.

| # | Phase | Status | Notes |
|---|---|---|---|
| 0 | Research and decisions | ✅ Done | `research/`, `decisions.md` |
| 1 | Foundation: monorepo, config, database schema, auth with orgs, design system, local dev, CI | ✅ Done | PR #3. CI was red on `build/launch` from `2463e21` to `c1345f5` (a test relied on local `.env` files); fixed in `bf2ac13`; a grep timing bound too tight for shared CI runners loosened in `f0c9c5a` |
| 2 | Cloud bootstrap: GCP project, Terraform state, registry, service accounts, deploy identity, budget alert | ✅ Done | PR #2. Project `stillshoko` |
| 3a | Search and ingestion: turbopuffer layer, chunking, embeddings, connectors, worker | ✅ Done | Verified in production with public GitHub repositories (normal, renamed, large under the Voyage cap). Two sync defects found and fixed on 2026-11-22 (`bcc6f02`, `7ad9bb2`: a rate-limited batch stalled a run forever). Connectors other than public GitHub are verified only against recorded HTTP |
| 3b | MCP service: token and key verification, tools, OAuth metadata, client connect test | ✅ Done | Verified in production again on 2026-11-22 after the second review: every tool, OAuth and API keys, Claude Code 2.1.330 connect, answer with citations, disconnect, logout |
| 3c | Dashboard: libraries, members, groups, agent identities, connect page | ✅ Done | Clicked through in production on 2026-11-22, 0 CSP violations on 31 pages; deleting an account with no organization left was impossible and is fixed (`cb96f5d`, checked in production) |
| 3d | Marketing site, docs for humans and agents, legal pages | 🚧 In progress | ✅ Docs, pricing, terms, privacy and security pages match the product. ❌ Legal pages are drafts (owner action 8); the subprocessors page still carries a `[TODO owner]` note |
| 3e | Password reset | ✅ Done | Round trip with "Disconnect all agents and revoke keys" verified in production on 2026-11-22 |
| 4 | Billing: plans, limits, usage metering, Stripe | 🚧 In progress | ✅ Free plan with per-person allowance, 3-organization limit and 10 libraries a day verified in production. ✅ Built and tested: paid plan, $5 minimum up front, spending-limit tiers, non-payment timeline (second review N7 to N9, I-7). ✅ The whole paid path ran end to end against Stripe test mode with the app running locally on 2026-11-22 (`build/stripe-e2e`; [infra.md](infra.md), "Verified in Stripe test mode"); it confirmed security review F5 (tiers earned with $5-only renewals, and a new Checkout un-hiding libraries while the old invoice stayed unpaid), fixed in the same branch (migration `0012`; merged into `build/launch`, PR #20, ❌ not deployed). ❌ Stripe not configured in production (owner actions 6, 12); live mode has never run |
| 5 | Deploy: images, Cloud Run services, tasks, scheduler, secrets | 🚧 In progress | ✅ Deployed 2026-11-22 (`cb96f5d3ac0a`, migrations 0000 to 0009, worker ingress internal, WIF pinned to the repository id, Vertex role removed; plan clean). ❌ Custom domain (DNS records ✅ added; verification, owner action 1c, blocks the mappings), GitHub deploy workflow never run (owner action 13 and the merge to `main`), GitHub token (owner action 10), Voyage payment method (owner action 11) |
| 6 | Verification: end-to-end test, security review, real MCP client connect | 🚧 In progress | 🚧 Third review's fixes (F1–F4, F6) and the re-check's (R1–R5) in code and tested locally; local end-to-end run and a Chromium pass over sign-up, verification (same and other browser), sign-in and reset passed; ✅ merged into `build/launch` (PR #19); ❌ not deployed, not checked in production. ✅ Production verification of the second review's fixes on 2026-11-22 ([infra.md](infra.md), "Verified on 2026-11-22 (security review 2)"; [security-review.md](security-review.md) per finding). ❌ Not verified on a deployment: Stripe (N7, N8, N9, I-7, F5; all exercised in Stripe test mode locally on 2026-11-22, not on Cloud Run), the custom domain, connectors other than public GitHub, an independent re-review of the deployment |
| 7 | Domain, email, launch listings | 🚧 In progress | ✅ Email (Resend) works in production. ✅ Route 53 records for the apex, `www` and `mcp` (2026-11-22). ❌ Domain verification (owner action 1c), mappings, certificates, URL switch. 🚧 Launch kit written (`kb/launch/`: listings, copy, first-week plan; `server.json` for the official registry; PR #17, merged); ❌ nothing listed yet (needs the domain) |

Definition of ready to launch:

1. A new person can sign up, add a public GitHub repo, connect Claude with one URL, and get a correct search result. (Shown on the run.app URLs; not yet on the final domain.)
2. A second person in the same organization without a grant cannot read that library; a person in another organization cannot either. Both are covered by automated tests. (Shown in production on 2026-11-22.)
3. Idle monthly cost is under $20, measured. (Estimated at about $18 with turbopuffer's minimum, which is unconfirmed: owner action 2. No billing data in the CLI.)
4. Docs, pricing, terms and privacy pages exist and match what the product does. (Legal identity missing: owner action 8.)
