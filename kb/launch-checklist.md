# Launch checklist

Production runs `main` at `60aa253` since 2026-12-02 07:07 UTC (migrations 0000 to 0021, an AI client's Allow covers only the return address shown ([#145](https://github.com/krmrn42/shoko/issues/145)), analytics shipped switched off, sign-in with Google switched on, its callbacks kept out of the request log; [infra.md](infra.md)); the steps below were reviewed against the `release` records up to PR #268 and the open issues on 2026-12-02 UTC. From the state of 2026-11-23 08:27 UTC (production ran `main` at `51d5833` from 08:20 UTC: PR #44, the new Stripe key on every service; before it `a981d23`, PRs #36 and #28 merged, on **https://stillshoko.com** and **https://mcp.stillshoko.com/mcp**, verified the same hour; migrations 0000 to 0014; two users, the owner with one library and the standing smoke-test account with one; **GitHub repositories are added only through the Shoko GitHub App (D25)**; **Stripe live billing on, one real test payment made (07:19 UTC), its subscription still running**; the Voyage cap removed; `main` is protected) to a public launch. Steps 1 to 4, 6 to 8 and 10 are done; **the launch is NOT COMPLETE**: steps 5, 9, 11 and 12 remain. Each step says where to do it, what it unlocks and how to tell it worked. Details live in [owner-actions.md](owner-actions.md) and [infra.md](infra.md); this page is the order.

```mermaid
flowchart TD
  A["1. Verify stillshoko.com ✅"] --> B["2. Mappings and DNS ✅"]
  B --> C["3. Certificates ✅"]
  C --> D["4. Switch the public URLs ✅"]
  D --> E["5. GitHub App 🚧"]
  E --> F["6. Voyage payment method ✅"]
  F --> G["7. Environment and branch protection ✅"]
  G --> H["8. Merge Shoko MVP ✅"]
  H --> I["9. Legal details 🚧"]
  I --> J["10. Mailboxes ✅"]
  J --> K["11. Stripe go-live 🚧"]
  K --> L["12. First listings ❌"]
  D -. "Stripe webhook needs the final URL" .-> K
  D -. "registry names are DNS-verified" .-> L
```

| # | Step | Status | Where, exactly | It worked when |
|---|---|---|---|---|
| 1 | Verify `stillshoko.com` for `shavkat.aynurin@gmail.com` (owner action 1c) | ✅ Done 2026-11-22 (owner) | Search Console | `gcloud domains list-user-verified --project stillshoko` lists `stillshoko.com` (seen 23:00 UTC) |
| 2 | Domain mappings and DNS records (owner action 1b) | ✅ Done 2026-11-22: records 17:09, mappings 23:03 UTC (`ea5d111`); the mappings ask for exactly the records in the zone, nothing changed in Route 53 | `infra/domains.tf`, `domain_mappings_enabled = true` | `terraform -chdir=infra output domain_mapping_records` matches the zone |
| 3 | Certificates | ✅ Done 2026-11-22: provisioned 23:17, served 23:23 UTC (Google Trust Services, to 2027-02-20, renewed by Google) | — | `CertificateProvisioned` True for all three; `curl https://stillshoko.com/api/health` and `curl https://mcp.stillshoko.com/health` 200 |
| 4 | Switch the public URLs | ✅ Done 2026-11-22 23:25 UTC (`e108d22`; stale run.app resource row deleted; run.app hosts redirect to the public ones, see infra.md "run.app URLs after the switch") | infra.md, "Switch to the custom domain" | PRM `resource` `https://mcp.stillshoko.com/mcp`, issuer `https://stillshoko.com`; `e2e:live` passes; sign-up, library, five tools, Claude Code connect all verified on the domain (infra.md, "Verified on 2026-11-22 (custom domain…)") |
| 5 | GitHub App (owner action 10, D24, D25: the only GitHub path) | 🚧 In progress. ✅ The owner authorized on GitHub and added a library through the app on 2026-11-23 (03:16 to 03:22 UTC; Ready, 761 documents) with the earlier picker. ✅ `a981d23` deployed 2026-11-23 06:08 UTC: gallery with five tiles, the GitHub tile redirects to GitHub's installation page, the authorization redirect carries state and PKCE, add-by-URL is gone, migration `0014` changed no row. ✅ "Shoko's own installation" no longer exists in the code (D25), so its defect is closed. ✅ The owner walked the new flow 2026-11-23 06:36 to 06:39 UTC in the smoke-test account (library `testshoko/testpublic`, Ready); ✅ syncs on the new worker and the MCP tools verified with `scripts/smoke-prod.sh`. ✅ The webhook is Active (owner) and `installation` `suspend` and `unsuspend` were delivered and answered 200 on 2026-11-23 07:35 UTC, the library flagged and back to Ready at the next tick; repeatable by an agent (`scripts/smoke-prod.sh --webhook`). ✅ 2026-12-01, as `stillshokobot` ([#51](https://github.com/krmrn42/shoko/issues/51), [#123](https://github.com/krmrn42/shoko/issues/123); kb/infra.md, "Verified on 2026-12-01 UTC"): `installation_repositories` added and removed, 200, now on every `--webhook` run; a removed repository flags its library and "Sync now" recovers it; the unchanged-installation path and its "continue to your repositories" words; two repositories in one submission; install and uninstall on a second account (`installation` `deleted` 200, the library flagged, nothing else changed). ❌ Still the owner's: `chmod 600` and shred the app's secret files (owner-actions.md, row 2) | owner-actions.md, "Walk the GitHub flow once"; kb/infra.md, "Verified on 2026-11-23 UTC (single GitHub path…)" | A library added through the GitHub tile reaches Ready, named `owner/repo`; the worker logs "sync succeeded" on the new revision; the app's Recent Deliveries show an `installation` or `installation_repositories` event with 200 |
| 5a | Authorization for Jira, Confluence, Notion, Linear (D25) | ❌ Not started. The owner registers one Atlassian app, a Notion public connection and a Linear OAuth application (issues #32 to #35, each with "Owner actions"); then the code. Not a launch blocker: the four sources work with a pasted token until then | owner-actions.md, order 3 | Each tile starts the provider's authorization instead of opening the token form |
| 6 | Voyage payment method (owner action 11) | ✅ Done 2026-11-23: limits confirmed raised (11 requests, about 90,000 tokens in a minute, all 200), cap removed and deployed (`36b76fc`, 03:42 UTC) | `infra/variables.tf`: `voyage_requests_per_minute = null`, `voyage_tokens_per_minute = null` | The worker has no `VOYAGE_REQUESTS_PER_MINUTE` (checked); the owner's 7.8 MB library finished 45 s after the deploy (about 9.8 MB a minute, was 18.7 KB a minute); `sindresorhus/ky` (1.2 MB) synced in 8.4 s and ended Ready |
| 7 | GitHub environment and branch protection (owner action 13, N12) | ✅ Done 2026-11-22 without a required reviewer (GitHub refused it, HTTP 422 about the billing plan); the owner accepted that residual risk, to revisit when a second person gets write access. `main` is now protected by the ruleset of D28, created 2026-11-27 (security-review.md, N12); whether the owner's login bypasses it: [#269](https://github.com/krmrn42/shoko/issues/269) | GitHub settings | `main` refuses direct pushes, admins included; `gh api repos/krmrn42/shoko/environments/production` answers 200 |
| 8 | Merge the "Shoko MVP" pull request, close PRs #1 to #15 | ✅ Done 2026-11-22 (`main` at `be6a50c`) | GitHub | `main` holds what production ran before this branch |
| 9 | Legal details (owner action 8) | 🚧 Entity, address and contact on the pages since 23:25 UTC. ✅ Governing law and venue confirmed by the owner 2026-11-22 (State of Washington, courts in Spokane County, as the pages already said). ✅ Subprocessors page has no TODO; the owner says the Voyage training opt-out is done (2026-11-22, not verifiable by us) and accepts Resend's subprocessor list; the legal pages say Voyage does not train on the content. ❌ Open: a lawyer's review | `apps/web/app/(marketing)/_lib/site.ts` (`governingLaw`), `apps/web/content/pages/subprocessors.md`, kb/research/subprocessor-terms.md | No `TODO` on any public page; a lawyer has read the pages |
| 10 | Mailboxes | ✅ Done 2026-11-22 (owner says `hello@`, `support@` and `security@` exist; not tested by an agent) | Google Workspace | A test mail to each from an outside account arrives |
| 11 | Stripe go-live (owner actions 6 and 12) | 🚧 In progress. ✅ Live billing on since 2026-11-23 03:56 UTC (`ba6e67f`). ✅ First real payment 2026-11-23 07:19 UTC (the owner, $5.00 by card, a throwaway organization): "paid" in Shoko, seven webhook deliveries answered 200, cancel and undo in the portal followed correctly. ✅ The new restricted key is on every service since 08:20 UTC (`51d5833`), cancels a subscription without approval and reports to the meter; the old secret version is destroyed. ✅ Payment methods decided: everything that confirms at once stays on, ACH Direct Debit stays off (#43). ❌ The test subscription is still running (the owner deletes the organization and refunds). ❌ No usage on the meter for a paying customer ([#50](https://github.com/krmrn42/shoko/issues/50)). 🚧 Dashboard settings unconfirmed (failed-payment schedule, emails, tax) | owner-actions.md, "Stripe go-live" ("Cancel and refund") | A real card upgrade reaches "You are on the paid plan"; the webhook deliveries show 200 in Stripe; a paying test organization can be deleted from Settings |
| 12 | First listings | ❌ Not started; unblocked by the domain. The registry is [#76](https://github.com/krmrn42/shoko/issues/76), waiting on the owner | kb/research/go-to-market.md, "Directories": Official MCP Registry first (`mcp-publisher`, `com.stillshoko/shoko`, `server.json` already on the new URL, verified by a DNS TXT record), then the Anthropic Connectors Directory, Smithery, mcp.so | The registry lists `com.stillshoko/shoko` |

Before announcing, also run this read-only check against production (security reviews 4 and 5). A sign-up for a never-verified address re-claims that account in place, except an account from before email verification existed that holds a library or a membership in someone else's organization: those are left alone and answered as existing addresses, so their address cannot be taken over, nor used by its real owner until they reset the password. The query should return no rows; if it does, decide per account (delete it, or ask the owner to reset). **Last run 2026-11-22 23:35 UTC, after the domain check's cleanup: production had 0 users, so 0 rows; run it again right before announcing:**

```sql
SELECT u.id, u.created_at,
       count(DISTINCT l.id) AS libraries,
       count(DISTINCT m2.id) AS other_members
  FROM users u
  LEFT JOIN members m ON m.user_id = u.id
  LEFT JOIN libraries l ON l.organization_id = m.organization_id AND l.deletion_requested_at IS NULL
  LEFT JOIN members m2 ON m2.organization_id = m.organization_id AND m2.user_id <> u.id
 WHERE u.email_verified = false
 GROUP BY u.id, u.created_at
HAVING count(DISTINCT l.id) > 0 OR count(DISTINCT m2.id) > 0;
```

Owner action 14 (the application-default credentials' quota project) is done; if `terraform init` still reports "project was not found", prefix the deploy with `GOOGLE_CLOUD_QUOTA_PROJECT=stillshoko`.

The turbopuffer plan is confirmed: Launch, $16 a month (owner action 2, kb/spend.md).
