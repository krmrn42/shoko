# Launch checklist

From the state of 2026-11-23 03:00 UTC, the evening of 2026-11-22 for the owner (production runs `main` at `f18d2b5` on **https://stillshoko.com** and **https://mcp.stillshoko.com/mcp**, verified the same hour; migrations 0000 to 0013; zero users; billing without Stripe; `main` is protected) to a public launch. Steps 1 to 4, 7, 8 and 10 are done; **the launch is NOT COMPLETE**: steps 5, 6, 9, 11 and 12 remain. Each step says where to do it, what it unlocks and how to tell it worked. Details live in [owner-actions.md](owner-actions.md) and [infra.md](infra.md); this page is the order.

```mermaid
flowchart TD
  A["1. Verify stillshoko.com ✅"] --> B["2. Mappings and DNS ✅"]
  B --> C["3. Certificates ✅"]
  C --> D["4. Switch the public URLs ✅"]
  D --> E["5. GitHub App 🚧"]
  E --> F["6. Voyage payment method ❌"]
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
| 5 | GitHub App (owner action 10, D24; replaces the GitHub token) | 🚧 In progress. ✅ Deployed 2026-11-23 02:52 UTC (`f18d2b5`): migration `0013`, three secrets mounted, webhook answers a signed ping with 200, the Setup URL sends a signed-in admin to GitHub's authorization (PKCE, state). ❌ The owner has not yet authorized on GitHub, so no installation is linked and no repository was added through the app. ❌ No installation on `stillshoko` (the app is on `streetrace-ai`), so `github_app_own_installation_id` is empty and public repositories are read unauthenticated | owner-actions.md, "GitHub App: finish the test" (three clicks), then "Install it on `stillshoko`" and kb/infra.md, "GitHub App", step 6 for the installation id | "Choose from installed" lists `streetrace-ai` and a repository added through it syncs; the app's Recent Deliveries show 200; after the own installation, no `github-own-installation` warning in the worker's logs |
| 6 | Voyage payment method (owner action 11) | ❌ Not started | Voyage dashboard, Billing, add a card; then `voyage_requests_per_minute = null` and `voyage_tokens_per_minute = null` in `infra/variables.tf`, deploy | The worker no longer has `VOYAGE_REQUESTS_PER_MINUTE`; a 1 MB repository syncs in minutes and ends Ready |
| 7 | GitHub environment and branch protection (owner action 13, N12) | ✅ Done 2026-11-22 without a required reviewer (GitHub refused it, HTTP 422 about the billing plan); the owner accepted that residual risk, to revisit when a second person gets write access | GitHub settings | `main` refuses direct pushes, admins included; `gh api repos/krmrn42/shoko/environments/production` answers 200 |
| 8 | Merge the "Shoko MVP" pull request, close PRs #1 to #15 | ✅ Done 2026-11-22 (`main` at `be6a50c`) | GitHub | `main` holds what production ran before this branch |
| 9 | Legal details (owner action 8) | 🚧 Entity, address and contact on the pages since 23:25 UTC. ✅ Governing law and venue confirmed by the owner 2026-11-22 (State of Washington, courts in Spokane County, as the pages already said). ✅ Subprocessors page has no TODO; the owner says the Voyage training opt-out is done (2026-11-22, not verifiable by us) and accepts Resend's subprocessor list; the legal pages say Voyage does not train on the content. ❌ Open: a lawyer's review | `apps/web/app/(marketing)/_lib/site.ts` (`governingLaw`), `apps/web/content/pages/subprocessors.md`, kb/research/subprocessor-terms.md | No `TODO` on any public page; a lawyer has read the pages |
| 10 | Mailboxes | ✅ Done 2026-11-22 (owner says `hello@`, `support@` and `security@` exist; not tested by an agent) | Google Workspace | A test mail to each from an outside account arrives |
| 11 | Stripe go-live (owner actions 6 and 12) | 🚧 In progress by the owner | owner-actions.md, "Stripe go-live"; `pnpm stripe:setup --live --base-url https://stillshoko.com` | Billing shows Upgrade; a real card upgrade reaches "You are on the paid plan"; the webhook shows 200 in Stripe |
| 12 | First listings | ❌ Not started; unblocked by the domain | kb/research/go-to-market.md, "Directories": Official MCP Registry first (`mcp-publisher`, `com.stillshoko/shoko`, `server.json` already on the new URL, verified by a DNS TXT record), then the Anthropic Connectors Directory, Smithery, mcp.so | The registry lists `com.stillshoko/shoko` |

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
