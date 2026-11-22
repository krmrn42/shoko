# Launch checklist

From the state of 2026-11-22 (production runs `build/launch` at `872f2cd` on the run.app URLs (`81859e5` since 18:25 UTC with the third security review's fixes and migrations 0000 to 0012, verified the same evening, plus two logging fixes since 19:27); zero users; billing without Stripe; the Route 53 records for the apex, `www` and `mcp` are in place since 17:09 UTC) to a public launch. Owner steps, in order. Each says where to do it, what it unlocks and how to tell it worked. Details live in [owner-actions.md](owner-actions.md) and [infra.md](infra.md); this page is the order.

```mermaid
flowchart TD
  A["1. Verify stillshoko.com for the Terraform account"] --> B["2. Domain mappings and DNS records"]
  B --> C["3. Certificates issued"]
  C --> D["4. Switch the public URLs"]
  D --> E["5. GitHub App"]
  E --> F["6. Voyage payment method"]
  F --> G["7. GitHub environment and branch protection"]
  G --> H["8. Merge the Shoko MVP pull request"]
  H --> I["9. Legal details"]
  I --> J["10. Mailboxes"]
  J --> K["11. Stripe go-live"]
  K --> L["12. First listings"]
  D -. "Stripe webhook needs the final URL" .-> K
  D -. "registry names are DNS-verified" .-> L
```

| # | Step | Where, exactly | Unlocks | It worked when |
|---|---|---|---|---|
| 1 | Verify `stillshoko.com` for `shavkat.aynurin@gmail.com` (owner action 1c). **❌ Not started; blocks steps 2 to 4** (re-checked 2026-11-22 18:12 UTC: not listed; the agent's Site Verification API attempt earlier was refused for missing scope; owner-actions.md lists options A to C) | `gcloud domains verify stillshoko.com` while signed in as that account; Search Console shows a TXT value; in Route 53 **add** it as a new line to the existing apex TXT record set (keep the SPF and the other `google-site-verification` value); click Verify. Or, without DNS: add that account as an owner of the property in Search Console as the account that verified it | Cloud Run domain mappings | `gcloud domains list-user-verified --project stillshoko` lists `stillshoko.com` |
| 2 | Create the mappings and add the DNS records (owner action 1b). **DNS records ✅ added 2026-11-22 17:09 UTC; mappings ❌ not created (need step 1)** | `infra/variables.tf`: `domain_mappings_enabled = true`, commit on a branch, `infra/deploy.sh <ref>`; then `terraform -chdir=infra output domain_mapping_records`; in Route 53 add A and AAAA on the apex (four values each), CNAME `www` and `mcp` to `ghs.googlehosted.com.` (table in owner-actions.md, "Custom domain: DNS records") | Google can issue certificates | `dig +short A stillshoko.com` shows `216.239.32.21` and the three others; `dig +short CNAME mcp.stillshoko.com` shows `ghs.googlehosted.com.` |
| 3 | Wait for certificates (15 to 60 minutes after DNS resolves) | `gcloud beta run domain-mappings describe --domain mcp.stillshoko.com --region us-central1 --project stillshoko` (installs the beta component once) | The switch | `CertificateProvisioned` True for all three; `curl https://stillshoko.com/api/health` and `curl https://mcp.stillshoko.com/health` answer 200 |
| 4 | Switch the public URLs | infra.md, "Switch to the custom domain": set `web_public_url` and `mcp_public_url` in `infra/variables.tf`, commit, `infra/deploy.sh <ref>` (rebuilds web); then delete the stale `oauth_resources` row | The final issuer, resource and links; nobody connected yet, so nothing breaks for users | `curl https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp` shows `resource: https://mcp.stillshoko.com/mcp`; `curl https://stillshoko.com/.well-known/oauth-authorization-server` shows `issuer: https://stillshoko.com`; `E2E_CLEANUP=1 pnpm --filter @shoko/mcp e2e:live` passes with the new URLs; check the client address handling (L6) and the logging exclusion on the new hosts as infra.md describes |
| 5 | GitHub App (owner action 10, D24; replaces the GitHub token) | owner-actions.md, "GitHub App": the app's settings (callback, setup and webhook URLs on the final host, permissions contents and metadata read, "request user authorization during installation" off, "any account"), a client secret and a webhook secret into files, install it on `stillshoko` with one public repository; then kb/infra.md, "GitHub App", steps 3 to 7: upload the three secrets from their files, add them to `optional_secrets_ready`, set `github_app_own_installation_id`, bump `secret_generation`, deploy | Private and organization repositories through the app; 5,000 GitHub calls an hour for public repositories instead of 60 per Cloud Run address shared by everyone | "Choose from installed" lists your installations and a repository added through it syncs; the app's Recent Deliveries show 200; no `github-own-installation` warning in the worker's logs |
| 6 | Voyage payment method (owner action 11) | Voyage dashboard, Billing, add a card; then `voyage_requests_per_minute = null` and `voyage_tokens_per_minute = null` in `infra/variables.tf`, deploy | Embedding at full speed. Today a mid-sized repository takes an hour or more, and a document needing more than about two minutes of the 10K-tokens-a-minute budget (prose over about 60 KB, dense text such as SVG, base64 or CSV over about 20 KB) is deferred, so its library ends in error | The worker no longer has `VOYAGE_REQUESTS_PER_MINUTE`; a 1 MB repository syncs in minutes and ends Ready |
| 7 | GitHub environment and branch protection (owner action 13, security review N12) | github.com/krmrn42/shoko, Settings, Environments, New environment `production`, required reviewer: yourself, deployment branches: `main` only. Settings, Rules (or Branches), protect `main`: pull request required, no force push, no deletion | The deploy workflow can run, and only from reviewed code on `main` | `gh api repos/krmrn42/shoko/environments/production` answers 200 with a reviewer rule; a direct push to `main` is refused |
| 8 | Merge the "Shoko MVP" pull request (`build/launch` into `main`), then close PRs #1 to #15 | GitHub, the pull request; it supersedes the stack | `main` holds what production runs; `.github/workflows/deploy.yml` becomes dispatchable | CI green on `main`; `gh workflow run deploy.yml --ref main` (with the environment approval) deploys the same SHA and `infra/deploy.sh --plan` then shows no changes |
| 9 | Legal details (owner action 8) | `apps/web/app/(marketing)/_lib/site.ts`, the `legal` block: entity name, type, postal address (every `[TODO` value); `apps/web/content/pages/subprocessors.md`: confirm the Voyage and Resend regions and retention terms and remove the `[TODO owner]` note; commit, deploy | Final terms and privacy pages | The terms, privacy and subprocessors pages show no draft marker and no `TODO` |
| 10 | Mailboxes | Google Workspace for `stillshoko.com` (MX already points to Google): make sure `hello@`, `support@` and `security@stillshoko.com` exist (users or aliases) and reach you | The addresses on every page, in `security.txt` and in the From line of Shoko's email | A test mail to each from an outside account arrives; a reply to a verification email reaches `hello@` |
| 11 | Stripe go-live (owner actions 6 and 12) | owner-actions.md, "Stripe go-live": charges enabled, failed-payment retries ending within 14 days, a restricted runtime key with the permissions listed there, `pnpm stripe:setup --live` against the final URL, two secret versions, `optional_secrets_ready`, price and portal ids, deploy | Paid plans | Billing shows Upgrade; a real card upgrade on a throwaway organization reaches "You are on the paid plan"; the webhook shows 200 in Stripe; cancel it afterwards |
| 12 | First listings | kb/research/go-to-market.md, "Directories": Official MCP Registry first (`mcp-publisher`, name `com.stillshoko/shoko`, verified by a DNS TXT record), then the Anthropic Connectors Directory (claude.ai/directory/manage), then Smithery, mcp.so and the awesome lists | Discovery | The registry lists `com.stillshoko/shoko`; the Anthropic submission is accepted for review |

Before announcing, also run this read-only check against production (security reviews 4 and 5). A sign-up for a never-verified address re-claims that account in place, except an account from before email verification existed that holds a library or a membership in someone else's organization: those are left alone and answered as existing addresses, so their address cannot be taken over, nor used by its real owner until they reset the password. The query should return no rows; if it does, decide per account (delete it, or ask the owner to reset). **Run 2026-11-22 about 18:16 UTC, before the `81859e5` deploy: 0 rows (production had 0 users); run it again right before announcing:**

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

Before any step that runs `infra/deploy.sh` on this machine: owner action 14 in owner-actions.md (the application-default credentials' quota project `krmrn-source` was deleted on 2026-11-22, so `terraform init` fails without `GOOGLE_CLOUD_QUOTA_PROJECT=stillshoko`).

Not a step but worth doing once before announcing: check the turbopuffer plan on its dashboard (owner action 2), since it is most of the monthly cost (kb/spend.md).
