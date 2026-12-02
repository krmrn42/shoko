# Owner actions

Things only the owner can do, ordered by what blocks the launch first (re-checked 2026-12-02 UTC against the open [`owner-action` issues](https://github.com/krmrn42/shoko/issues?q=is%3Aissue+is%3Aopen+label%3Aowner-action) and the records of PRs #241, #244 and #268). The numbers are stable ids, not the order. The step-by-step runbook is [launch-checklist.md](launch-checklist.md).

| Order | # | Action | Status | Unlocks |
|---|---|---|---|---|
| 1 | 6, 12 | Stripe go-live: ✅ payment made, ✅ new key live and proven. **Now end the test: delete the test organization, refund the $5, delete one leftover customer** (steps below, "Cancel and refund") | 🚧 In progress. ✅ 2026-11-23: approval request approved; restricted key `shoko-production` made (owner) and on every service since 08:20 UTC (`51d5833`); **a subscription was cancelled with it at once, so the "Subscription canceled" approval rule does not cover it**; a meter event accepted; the old secret version destroyed; one real $5.00 card payment (07:19 UTC) with seven webhook deliveries answered 200, cancel and undo followed (kb/infra.md, "Verified on 2026-11-23 UTC (deploy `51d583369a28`…)" and "Verified on 2026-11-23 UTC (first real payment…)"). ✅ Payment methods decided: everything that confirms at once stays on; **ACH Direct Debit stays off** until [#43](https://github.com/krmrn42/shoko/issues/43). ❌ Yours: the test subscription is still running and the $5 is not refunded; the customer "Shoko ops webhook check (no organization)" is still in Stripe. ❌ No usage has reached the meter for a paying customer. ❌ Not checkable by an agent: the failed-payment retry schedule and Stripe's customer emails; Stripe Tax choice open | Paid plans in production |
| 2 | 10 | Shoko GitHub App (D24, D25): ✅ the flow is walked, the webhook is Active, and every webhook event is proven. Yours: **`chmod 600 ~/.config/shoko/github-app-*`**, then shred the files once a password manager holds them | 🚧 In progress (only the file step is left). ✅ Done by the owner 2026-11-23: the new path walked in the smoke-test account (06:36 to 06:39 UTC), the webhook's Active box ticked, the smoke-test password rotated and stored. ✅ `installation` `suspend` and `unsuspend` since 2026-11-23 07:35 UTC, repeatable with `scripts/smoke-prod.sh --webhook`. ✅ 2026-12-01, by `release` as `stillshokobot` after you made it an owner of `testshoko` and allowed its token as a secret: `installation_repositories` added and removed (the script now does it on every `--webhook` run), a library flagged when its repository was removed and recovered with "Sync now", the unchanged-installation path, two repositories in one submission, and install and uninstall on the bot's own account with a throwaway (`installation` `deleted` 200, the library flagged), all reversed (kb/infra.md, "Verified on 2026-12-01 UTC"; [#51](https://github.com/krmrn42/shoko/issues/51), [#123](https://github.com/krmrn42/shoko/issues/123)). The bot's token is now in two places, its file and `smoke-test-github-pat`: replace it in both | Shoko hears at once when a customer suspends or removes the app |
| 3 | — | Register the OAuth apps for the other four sources (D25): one Atlassian app for Jira and Confluence ([#32](https://github.com/krmrn42/shoko/issues/32), [#33](https://github.com/krmrn42/shoko/issues/33)), a Notion public connection ([#34](https://github.com/krmrn42/shoko/issues/34)), a Linear OAuth application ([#35](https://github.com/krmrn42/shoko/issues/35)). Each issue ends with "Owner actions": the exact settings, scopes and callback URL (`https://stillshoko.com/api/connections/<provider>/callback`) | ❌ Not started. Until then those four tiles say "With an API token, for now" and open the pasted-token form | Authorization instead of a pasted token for Jira, Confluence, Notion and Linear; the code in those issues cannot be tested against the real providers without the apps |
| 4 | 8 | Legal pages | 🚧 In progress. ✅ Entity done 2026-11-22: Noor River Ventures LLC, 522 W Riverside Ave, Ste N, Spokane, WA 99201, United States, on the terms, privacy and data-processing pages (deployed with the domain switch; the draft markers are gone because no placeholder remains). ✅ **Governing law and venue confirmed by the owner 2026-11-22**: the State of Washington and the state and federal courts in Spokane County, which is what `governingLaw` in `apps/web/app/(marketing)/_lib/site.ts` already said. ✅ Subprocessors page: no `[TODO owner]` note; the owner opted out of Voyage's model training on 2026-11-22 (the owner's statement; nobody else can check it) and the privacy, terms, security, data-processing and subprocessors pages now say Voyage does not train on the content and deletes it after processing; Resend's subprocessor list is accepted by the owner. **If the Voyage account or project is ever replaced, opt out again before any content is sent.** ❌ **No lawyer has reviewed** the terms, privacy policy or data-processing summary | Final legal pages |
| 5 | — | First listings: official MCP registry ([#76](https://github.com/krmrn42/shoko/issues/76): the DNS line and `mcp-publisher`, steps in the issue), then Anthropic Connectors Directory, Smithery, mcp.so (kb/research/go-to-market.md) | ❌ Not started — unblocked: the domain is live since 2026-11-22 (`server.json` already names `https://mcp.stillshoko.com/mcp`) | Discovery |
| 6 | — | Search Console and Bing Webmaster: submit the sitemap, give the marketer read access ([#82](https://github.com/krmrn42/shoko/issues/82), steps in the issue) | ❌ Not started | Search data for marketing |
| 7 | — | Analytics go-live: approve the policy pages as code owner, then create the PostHog project ([#262](https://github.com/krmrn42/shoko/issues/262), "Owner actions") | ❌ Blocked on [#259](https://github.com/krmrn42/shoko/issues/259) and [#78](https://github.com/krmrn42/shoko/issues/78) | Product analytics |
| — | 11 | Voyage payment method, then remove the client-side cap | ✅ Done 2026-11-23: payment method added by the owner (2026-11-22); limits confirmed raised with a burst against the production key (11 requests and about 90,000 tokens in one minute, all 200); cap removed and deployed (`36b76fc`, 03:42 UTC); the owner's 7.8 MB library went from 18.7 KB a minute to about 9.8 MB a minute and `sindresorhus/ky` (1.2 MB) synced in 8.4 s. Past the free 200M tokens Voyage now charges the card $0.02 per million tokens (kb/spend.md) | Embedding at full speed |
| — | 13 | GitHub `production` environment and branch protection on `main` (security review N12) | ✅ Done 2026-11-22 (by another agent) with one gap the owner accepted: the `production` environment exists, restricted to `main`. ❌ **No required reviewer**: GitHub refused the rule with HTTP 422 "Please ensure the billing plan supports the required reviewers protection rule" although the owner says the account is on GitHub Pro. **The owner accepted this residual risk on 2026-11-22**; revisit when a second person gets write access. What protects `main` now (the ruleset of D28, created 2026-11-27, in place of branch protection; read 2026-12-02: six required checks and one approval) and how the risk reads now that a merge deploys: kb/security-review.md, N12 and its residual risk. Whether your login can bypass the ruleset: [#269](https://github.com/krmrn42/shoko/issues/269) | The deploy workflow (it runs only in that environment, and Workload Identity Federation accepts only it) |
| — | 14 | Point this machine's application-default credentials at a live quota project | ✅ Done 2026-11-22 (owner; `krmrn-source` is being deleted). The agents still pass `--project stillshoko` and change no gcloud configuration | `infra/deploy.sh` without the `GOOGLE_CLOUD_QUOTA_PROJECT` workaround |
| — | 1c | Verify `stillshoko.com` for the Google account that runs Terraform | ✅ Done 2026-11-22 (owner): `gcloud domains list-user-verified --project stillshoko` lists `stillshoko.com` (seen 23:00 UTC) | Cloud Run domain mappings (D19) |
| — | 1b | DNS records in Route 53 | ✅ Done 2026-11-22 17:09 UTC; at 23:04 UTC identical to what the three domain mappings ask for (kb/infra.md, "Custom domain"), so no record was changed | Certificates |
| — | — | Merge the "Shoko MVP" pull request (#16) and close PRs #1 to #15 | ✅ Done 2026-11-22 (`main` at merge commit `be6a50c`; #2 to #14 closed, #1 and #15 merged) | `main` holds what production runs; the deploy workflow becomes dispatchable |
| — | — | Mailboxes `hello@`, `support@` and `security@stillshoko.com` | ✅ Done 2026-11-22 (owner says they exist; not tested by an agent) | People can reach you |
| — | 2 | turbopuffer plan | ✅ Confirmed by the owner 2026-11-22: Launch, $16 a month (kb/spend.md) | The monthly budget holds |
| — | 7 | Create a Cloudflare account if we choose it for DNS and TLS (D19) | ❌ Not needed: Cloud Run domain mappings work | — |
| — | 9 | Optional: Google and GitHub OAuth apps for sign-in | Google ✅ Done 2026-11-27 (D26): you created the client and added both secret versions at 17:05 UTC; sign-in with Google is on in production since `d5b16e9` (kb/infra.md, "Secrets"; [#74](https://github.com/krmrn42/shoko/issues/74), closed). GitHub ❌ Not started; no decision asks for it (D26 is Google only) | One-click sign-in |
| — | 1 | Buy `stillshoko.com` | ✅ Done 2026-11-22 (owner, Route 53; DNS is a Route 53 hosted zone) | The domain |
| — | 3 | Neon account and project | ✅ Done — `NEON_API_KEY`, `NEON_ORG_ID` in the repo `.env`; project `damp-shape-40885855` (aws-us-east-2) is Shoko's | Production database |
| — | 4 | Voyage AI key | ✅ Done — `VOYAGEAI_API_KEY`, verified with `voyage-4-lite` at 512 dimensions | Embeddings |
| — | 5 | Resend account, key and domain | ✅ Done — full-access key; `stillshoko.com` verified | Verification, invitation and reset emails |

## Stripe go-live

**Status 2026-11-23 08:27 UTC: live billing is ON, one real payment went through, the new key is deployed and can cancel. NOT COMPLETE** (the test subscription is still running). ✅ The account is activated; ✅ steps 3, 4 and 5 below (agent, `ba6e67f`); ✅ step 6, the real payment (you, 07:19 UTC; checked by an agent in Stripe, the database and the logs); ✅ the approval request; ✅ the new key exists. ✅ The new key is on every service and cancels without approval ("Replace the live Stripe key"). ❌ The test subscription is still running ("Cancel and refund"). 🚧 The failed-payment schedule and Stripe's customer emails are Dashboard settings an agent cannot read: confirm them.

**Cancel and refund (yours; ✅ the new key is deployed and proven since 2026-11-23 08:21 UTC, so go ahead):**

Nothing more is learned by waiting for the test subscription itself: it holds no library, so no usage will ever reach the meter from it, and cancel and undo already worked. What is still unproven is Shoko cancelling a subscription with the new key, and the best proof is this subscription. So:

1. ✅ Done by the agent 2026-11-23: the deploy with `secret_generation` 4 ran (08:20 UTC) and a $0 trial was cancelled with the new key at once (08:21 UTC).
2. Optional, only if you want to see real usage on the meter first ([#50](https://github.com/krmrn42/shoko/issues/50)): in the test organization add one small library, leave it until after 00:00 UTC (the day closes then; the worker reports it within five minutes), tell the agent, who reads `usage_days` and the meter.
3. Signed in as the smoke-test account, switch to the test organization → Settings → delete the organization. Shoko reports the unreported usage, cancels the subscription at once with a final invoice ($0.00 without a library) and deletes the organization. If it answers "Stripe could not cancel the paid plan … nothing was deleted", the approval rule covers the new key: tell the agent.
4. Refund: Stripe Dashboard → Payments → the $5.00 payment → **Refund** → full amount. Stripe keeps its $0.45 fee. Shoko does nothing on a refund (it does not listen for it); the plan follows the subscription only.
5. Stripe Dashboard → Customers → "Shoko ops webhook check (no organization)" → delete (the agent's first test customer; its subscription ended when you approved the request).
6. Tell the agent: it checks `customer.subscription.deleted` answered 200 and the rows are gone.

If you would rather stop now: Billing → Manage billing → Cancel subscription (the plan then runs to 2026-12-23 and ends by itself; Shoko shows the end date and returns the organization to the free plan then, deleting nothing), or cancel immediately in the Dashboard (Shoko puts the organization on the free plan within seconds), then refund as in step 4. Safe, but it leaves Shoko's own cancellation with the new key unproven until a customer needs it.

**The earlier list, for the record (✅ 1, 2 and 4 done; 3 below):**

1. **Approve or dismiss one pending request**: Stripe Dashboard → Settings → Approvals (https://dashboard.stripe.com/acct_1UeVfwDerdL0GpAc/settings/approvals/requests/apreq_61VoCLcfnHXdkyUQu16VntdIRpSQH1KatNyiWeDW4L6O, expires 2026-11-24 03:58 UTC). It cancels the agent's throwaway trial subscription (customer "Shoko ops webhook check (no organization)", $0, no payment method). Approve it, then delete that customer in Customers. If you do nothing it ends by itself on 2026-11-30 without a charge.
2. **Replace the live Stripe key** (section below).
3. **Dashboard settings** (step 1 of the list below): the failed-payment schedule and the customer emails. Payment methods are decided (below): leave them as they are and keep ACH Direct Debit off.
4. **The real payment** (step 6 of the list below), exactly: sign in on https://stillshoko.com → Settings → "New organization", name it for example `billing-test` (do not use the organization that holds your library, so cancelling cannot touch it) → switch to it → Billing → **Upgrade** → on Stripe's page check "$5.00 due today" and "Live mode" → pay with a real card → you return to Billing with "You are on the paid plan". Then: Stripe Dashboard → Developers → Webhooks → `https://stillshoko.com/api/stripe/webhook` → the deliveries for `checkout.session.completed`, `customer.subscription.created` and `invoice.paid` show 200. The next day (UTC): Stripe Dashboard → Billing → Meters → `shoko_gb_days` shows usage for the customer if the organization holds a library. Afterwards: Billing → **Manage billing** → Cancel subscription (the plan runs to the period's end; the $5 is not refunded automatically, refund it in the Dashboard if you want). Deleting `billing-test` itself while its plan is still running needs the new key from step 2 (or your approval of the cancellation request it creates). Tell the agent when done: it checks the database rows and the logs.

Background: the whole paid path ran end to end in Stripe **test mode** on 2026-11-22 against the app running locally (Checkout, metering, renewals, failed payments to deletion, the portal, cancellation, re-subscribe, organization deletion, webhook robustness): see kb/infra.md, "Verified in Stripe test mode". In live mode only what needs no payment has run.

1. 🚧 Stripe must have enabled charges on the account (action 6; ✅ enabled, read 2026-11-23). In the Stripe Dashboard (live mode; ❌ not confirmed, an agent cannot read these):
   - Settings → Payments → Payment methods: ✅ decided by the owner 2026-11-23: every method Stripe offers that confirms at once stays on. Collecting the payment is Stripe's job; Shoko follows the subscription. Checked in the code and Stripe's documentation the same day: Card, Klarna, Cash App Pay, Amazon Pay and Link (its "Bank" tab is Instant Bank Payments) confirm at once, so a subscription is active only after the payment is authorized, and nobody gets the plan unpaid or pays without getting it. **Keep ACH Direct Debit off** (it is off today), and any other bank debit that confirms days later: Stripe makes the subscription active at once and leaves it active when the first debit fails, so the organization would keep the paid plan for a month without the $5 ([#43](https://github.com/krmrn42/shoko/issues/43)). Two things only you can judge: Klarna's rules exclude business-to-business sales and Cash App Pay lists "B2B" as not supported (Stripe's pages for both, read 2026-11-23), and Shoko sells to teams; a refund or dispute with any method changes nothing in Shoko, you cancel the subscription yourself if you want the plan to end.
   - Settings → Billing → Subscriptions and emails → "Manage failed payments": the retry schedule must end **within 14 days** of the first failure (the hide date counts from it), and after the last retry choose **cancel the subscription** or "mark unpaid". The test account's current setting retried 8 times, the last exactly 14 days after the first failure, then cancelled (`cancellation_details.reason` `payment_failed`), so the hide date fell on the ending itself; copy that schedule (or a shorter one) to live mode, which has its own settings. Shoko follows the subscription either way and stops syncing 7 days after the first failure.
   - Turn on Stripe's failed-payment and upcoming-renewal emails to customers.
   - Settings → Billing → Customer portal: nothing to set by hand; `pnpm stripe:setup` writes the configuration (cancel at period end, no plan switching, invoice history, card update).
2. 🚧 Decide Stripe Tax (research 4.3; on 2026-11-23 Stripe Tax is `active` on the account with a head office and no registration, and Shoko does not use it). Until registrations and the head-office address exist in Stripe, leave `stripe_automatic_tax = false`.
3. ✅ Done 2026-11-23 03:33 UTC (by an agent, with the key from `.env`; ids in kb/infra.md). With the live key in your shell only (never echoed, never in a file in the repo): `STRIPE_SECRET_KEY=<live key> pnpm stripe:setup --base-url https://<web public URL> --secret-file <path outside the repo> --live`. It finds or creates the two products (`shoko_index`, `shoko_minimum`), the meter (`shoko_gb_days`), the $5 minimum price (billed in advance, lookup key `shoko_minimum_monthly_v1`), the graduated usage price (lookup key `shoko_weighted_gb_days_v2`; this is `STRIPE_PRICE_ID`), archives the old v1 usage price if there is one, the portal configuration and the webhook endpoint `<web>/api/stripe/webhook`, and prints only ids. Use the final public URL (after "Switch to the custom domain" if that comes first); a later URL change needs `--recreate-webhook`.
4. ✅ Done 2026-11-23 03:34 UTC (one version each; the secret file is deleted). Store the secrets without echoing them: `gcloud secrets versions add stripe-secret-key --project stillshoko --data-file=-` (paste the live restricted key) and `gcloud secrets versions add stripe-webhook-secret --project stillshoko --data-file=<the secret file>` (the file holds `STRIPE_WEBHOOK_SECRET=…`; store only the value after `=`). Delete the secret file.
5. ✅ Done 2026-11-23 03:56 UTC (`ba6e67f`, PR #28; `secret_generation` 3). In `infra/variables.tf`: add `"stripe-secret-key"` and `"stripe-webhook-secret"` to `optional_secrets_ready`; set `stripe_price_id` and `stripe_portal_configuration_id` to the printed ids; bump `secret_generation`. Commit, `infra/deploy.sh <ref>`. web then mounts the key and webhook secret (checkout, portal, webhooks) and the worker the key (daily usage to the meter).
6. ✅ Done 2026-11-23: Billing shows Upgrade and Checkout shows "$5.00 due today" in live mode (agent, no card entered); the paid part by the owner at 07:19 UTC, verified by an agent, except ❌ the next day's usage (the test organization holds no library; [#50](https://github.com/krmrn42/shoko/issues/50)). What the check was: Billing shows **Upgrade**; a real card upgrade on a throwaway organization reaches Checkout ("$5.00 due today"), returns "You are on the paid plan", the webhook delivery in the Stripe Dashboard shows 200, and the next day's tick reports usage (Dashboard → Billing → Meters → `shoko_gb_days` → the customer). Cancel it in **Manage billing** afterwards (the $5 is not refunded; refund it by hand in the Dashboard if you want).
7. Test mode leftovers: none from the 2026-11-22 end-to-end run (its customers, subscriptions and test clocks were deleted; it created one webhook endpoint for the setup check and deleted it). The product, meter, both prices and the portal configuration stay in test mode on purpose. One older test customer, `cus_VfvVNJaLBaI3QP` (no subscription), predates the run and was left alone.

### Restricted live key: permissions

Stripe restricted keys are created in the Dashboard only (Developers → API keys → Create restricted key). These are the resources the code calls, taken from the calls the app made in the test-mode run (the run itself used the standard test secret key, so a restricted key's refusals were **not** exercised; check the first live call of each kind in the Dashboard's request log):

| Who | Calls | Permission |
|---|---|---|
| web (Upgrade) | `customers.create`, `checkout.sessions.create` / `retrieve`, `prices.list` (finds the minimum by lookup key) | Customers: Write; Checkout Sessions: Write; Prices: Read |
| web (Manage billing) | `billing_portal.sessions.create` | Customer portal: Write |
| web (webhook) | `subscriptions.retrieve`, `subscriptions.update` (billing threshold), `subscriptions.cancel` (a second subscription), `invoices.retrieve` | Subscriptions: Write; Invoices: Read |
| web (Upgrade after a failed plan, F5) | `invoices.list` (open and uncollectible) | Invoices: Read |
| web (organization deletion) | `subscriptions.retrieve` / `cancel` with `invoice_now`, `billing.meter_events.create` | Subscriptions: Write; Billing meter events: Write |
| worker (tick) | `billing.meter_events.create` | Billing meter events: Write |
| `pnpm stripe:setup` only | `products.*`, `billing.meters.*`, `prices.*`, `billing_portal.configurations.*`, `webhook_endpoints.*` | Products, Billing meters, Prices, Customer portal, Webhook endpoints: Write |

Since 2026-11-23 08:20 UTC production uses the key `shoko-production`, which has exactly the first six rows and with which every call in them has been seen working in live mode except `subscriptions.cancel` with `invoice_now` from Shoko's own deletion path (the plain cancel worked) and `invoices.list` by status from the app (the same call worked from an agent). Earlier, with the old key `local-lightview`, seen working in live mode on 2026-11-23: `customers.create`, `checkout.sessions.create`, `prices.list`, `billing_portal.sessions.create`, `subscriptions.retrieve`, `invoices.list`, `billing.meter_events.create`, and everything `stripe:setup` calls. Refused: `subscriptions.cancel` (approval rule). Not exercised: `subscriptions.update`, `invoices.retrieve`, `checkout.sessions.retrieve`.

Give the runtime key (Secret Manager `stripe-secret-key`) only the first six rows. Run `pnpm stripe:setup --live` once with a key that also has the last row (a second restricted key, or the standard live secret key in your shell only), then revoke that key. Nothing else (charges, refunds, payouts, Connect) is needed.

### Replace the live Stripe key

✅ Done 2026-11-23 08:26 UTC. The key `shoko-production` (yours, 07:05 UTC) is version 2 of the secret and on every service since the `51d5833` deploy (08:20 UTC). **The approval rule does not cover it**: the agent created a $0 trial subscription with it and cancelled it at once (200, `canceled`), sent a zero-value meter event (the worker's call), and deleted the throwaway customer; Billing, live Checkout ("$5.00 due today", no card entered, session expired) and the portal work with it. It is refused everything the app does not call (events, charges, refunds, webhook endpoints, the account). Version 1 of the secret is destroyed. ❌ One thing is still open from step 4: a paid test organization deleted from Settings, which is your "Cancel and refund" above. Keep the old key `local-lightview` in Stripe only as long as you want to run `pnpm stripe:setup --live` with it; otherwise revoke it in Developers → API keys.

What the old key was: the restricted key from `.env` `STRIPE_SK_LIVE`, named `local-lightview` in Stripe. Two problems: the account's approval rule "Subscription canceled" applies to it, so Shoko cannot cancel a subscription by itself (deleting a paying organization answers "Stripe could not cancel the paid plan … nothing was deleted" until you approve the request in the Dashboard; a customer cancelling in the portal is not affected), and it has the setup permissions (products, prices, webhook endpoints) the running app never needs.

1. Stripe Dashboard (live mode) → Developers → API keys → Create restricted key, name `shoko-production`, with exactly the first six rows of the table above (Customers: Write; Checkout Sessions: Write; Prices: Read; Customer portal: Write; Subscriptions: Write; Invoices: Read; Billing meter events: Write). Make sure no approval rule covers it (Settings → Approvals), or exempt it from "Subscription canceled".
2. Store it without echoing it: `IFS= read -rs K && printf '%s' "$K" | gcloud secrets versions add stripe-secret-key --project stillshoko --data-file=- && unset K`.
3. Tell the agent (or: bump `secret_generation` in `infra/variables.tf` to 4, pull request, `infra/deploy.sh <ref>`, then `gcloud secrets versions disable 1 --secret stripe-secret-key --project stillshoko`). The webhook secret does not change.
4. Check: the agent creates and cancels a $0 trial subscription with the new key; a paid test organization can be deleted from Settings.

## Custom domain: DNS records (D19)

✅ **Done 2026-11-22**: verification (owner), records (17:09), mappings (23:03), certificates (23:17) and the URL switch (23:25 UTC); production answers on `https://stillshoko.com` and `https://mcp.stillshoko.com/mcp` (kb/infra.md, "Verified on 2026-11-22 (custom domain…)"). The steps below are kept for reference. Add these in the Route 53 hosted zone for `stillshoko.com`, in this order. Do not remove or replace existing records: the apex already has Google Workspace MX, an SPF TXT and a `google-site-verification` TXT (for a different Google account), and Resend's records under `send` and `resend._domainkey`. There is no CAA record, so Google can issue certificates without one.

**Step 1 — domain verification (once).** Cloud Run only maps a domain that is verified for the Google account creating the mapping, and today it is not verified for `shavkat.aynurin@gmail.com` (`gcloud domains list-user-verified` lists only slipstreamai.dev and streetrace.ai). Either:

- A (DNS): run `gcloud domains verify stillshoko.com` signed in as `shavkat.aynurin@gmail.com`. It opens Search Console, which shows a TXT value. In Route 53, **edit the existing apex TXT record set and add a line** (a name has one TXT record set holding every value; replacing it would break Workspace and SPF):

  | Type | Name | Value | TTL |
  |---|---|---|---|
  | TXT | `stillshoko.com` | `"google-site-verification=<value Search Console shows>"` (added next to the two existing values) | 300 |

  Then click Verify in Search Console, and check: `gcloud domains list-user-verified` lists `stillshoko.com`.
- B (no DNS): in Search Console, signed in as the account that already verified the domain (probably `sh@stillshoko.com`; its token `google-site-verification=t3Uk…` is in the apex TXT), open the `stillshoko.com` Domain property, Settings → Users and permissions → Manage property owners → Add an owner: `shavkat.aynurin@gmail.com`.
- C (agent finishes it): `gcloud auth application-default login --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/siteverification` as `shavkat.aynurin@gmail.com` (`gcloud auth login` has no `--scopes`; Terraform keeps working because `cloud-platform` stays in the list); an agent can then get the TXT value through the Site Verification API, add it to the apex TXT set and insert the verification itself.

**Step 2 — create the mappings.** Set `domain_mappings_enabled` to `true` in `infra/variables.tf` (commit it), then `infra/deploy.sh <ref>`. Read the records each mapping asks for: `terraform -chdir=infra output domain_mapping_records`. They should be exactly these (Cloud Run's fixed values for us-central1 mappings; if the output differs, the output wins):

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `stillshoko.com` | `216.239.32.21`, `216.239.34.21`, `216.239.36.21`, `216.239.38.21` (one record set, four values) | 300 |
| AAAA | `stillshoko.com` | `2001:4860:4802:32::15`, `2001:4860:4802:34::15`, `2001:4860:4802:36::15`, `2001:4860:4802:38::15` | 300 |
| CNAME | `www.stillshoko.com` | `ghs.googlehosted.com.` | 300 |
| CNAME | `mcp.stillshoko.com` | `ghs.googlehosted.com.` | 300 |

**Step 3 — wait for certificates**, usually 15 to 60 minutes after DNS resolves: `gcloud beta run domain-mappings describe --domain mcp.stillshoko.com --region us-central1 --project stillshoko` until `CertificateProvisioned` is True (or `curl -sI https://mcp.stillshoko.com/health`). Then follow "Switch to the custom domain" in kb/infra.md (a separate, breaking step for connected clients). That switch rebuilds the web image (`infra/deploy.sh` bakes the public URLs into the prerendered pages and tags web by them), and `www.stillshoko.com` then redirects permanently to `https://stillshoko.com`.

## GitHub App

D24. Replaces "GitHub token for public repositories" (no token is created any more). Each line is a setting on https://github.com/organizations/stillshoko/settings/apps/stillshoko and its required value. Paths are fixed by the code; the host is the web public URL. Production is on `https://stillshoko.com` since the custom-domain switch (2026-11-22), so every URL below uses that host only.

| Setting (GitHub App page) | Value |
|---|---|
| GitHub App name / Homepage URL | `StillShoko` (as is) / `https://stillshoko.com` |
| Callback URL | `https://stillshoko.com/api/github/callback`. Nothing else (no localhost on the production app; make a separate development app for local testing) |
| Expire user authorization tokens | On (Shoko revokes the token right after use anyway) |
| Request user authorization (OAuth) during installation | **Off.** When on, GitHub disables the Setup URL and authorizes without Shoko's PKCE challenge; Shoko starts the authorization itself from the Setup URL |
| Enable Device Flow | Off |
| Setup URL | `https://stillshoko.com/api/github/setup` |
| Redirect on update | On (after someone adds repositories to the installation, they come back to Shoko's picker) |
| Webhook: Active | On |
| Webhook URL | `https://stillshoko.com/api/github/webhook` |
| Webhook secret | The content of `~/.config/shoko/github-app-webhook-secret` (generated in kb/infra.md, "GitHub App", step 3; paste it, do not retype it) |
| SSL verification | Enabled |
| Repository permissions | **Contents: Read-only** and **Metadata: Read-only**, nothing else (checked live 2026-11-22: exactly these). Organization and account permissions: none |
| Subscribe to events | None needed: `installation` and `installation_repositories` reach every app without subscribing |
| Where can this GitHub App be installed? | **Any account** (customers install it on their own accounts and organizations) |
| Client secrets | "Generate a new client secret", copy it once into `~/.config/shoko/github-app-client-secret` with the `read -rs` command in kb/infra.md step 3 |
| Private keys | Keep the one at `~/Downloads/stillshoko.2026-11-22.private-key.pem` (uploaded from that path in kb/infra.md step 4); never copy it into the repository |

Secrets to make (files, never chat or the repository): `~/.config/shoko/github-app-webhook-secret` (`openssl rand -hex 32`), `~/.config/shoko/github-app-client-secret` (from GitHub), and the existing `.pem`. Upload with the exact commands in kb/infra.md, "GitHub App", step 4.

### Check the GitHub App's webhook

✅ Done 2026-11-23: you ticked Active, and at 07:35 UTC GitHub delivered `installation` `suspend` and `unsuspend` for `testshoko` (an agent suspended and unsuspended it); Shoko answered 200 to both. Step 2 below is no longer needed: `installation_repositories` was delivered and answered 200 on 2026-12-01, and `scripts/smoke-prod.sh --webhook` repeats it ("Smoke-test account", step 4). Kept for reference. What it was: three installations and a delivery list with two pings and nothing else. About two minutes:

1. https://github.com/organizations/stillshoko/settings/apps/stillshoko → **General** → **Webhook**: the **Active** box must be ticked, the URL `https://stillshoko.com/api/github/webhook`. Save.
2. On https://github.com/organizations/testshoko/settings/installations open StillShoko, add or remove a repository, Save.
3. App page → **Advanced** → **Recent Deliveries**: an `installation_repositories` delivery with response 200. Tell the agent; it reads the same list with the app's key.

If the box was already ticked, say so: then the cause is unknown and an agent looks further.

### Smoke-test account

✅ Stored for agents 2026-11-23: the password is in Secret Manager as `smoke-test-password`, the agent key as `smoke-test-agent-key`; `scripts/smoke-prod.sh --sync` runs the whole check (kb/infra.md, "Production smoke test"). Yours:

1. ✅ Password rotated and stored by you 2026-11-23 08:02 UTC (version 2); an agent signed in with it at 08:22 and destroyed the old version.
2. `shred -u ~/.config/shoko/smoke-test-password` once you no longer need the file (Secret Manager holds the same value).
3. Keep it boring: no card and no Upgrade in that organization (Upgrade was pressed there on 2026-11-23 without paying: harmless; an agent expired the two unpaid Checkout sessions at 08:22 UTC), no private repository in the `testshoko` installation, do not delete the library or the agent `release-smoke`. The paid test organization of 2026-11-23 also belongs to this account; delete it as "Cancel and refund" says.
4. ✅ Done 2026-12-01: **a GitHub token so an agent can test "repository added" and "repository removed"**. You made `stillshokobot` an owner of `testshoko` (the membership read `active`, `admin`), and `release` stored its classic `repo` token as version 1 of `smoke-test-github-pat` on your word, from its file without the newline. `scripts/smoke-prod.sh --webhook` then added and removed `testshoko/testwebhook`, both deliveries 200 ([#51](https://github.com/krmrn42/shoko/issues/51); kb/infra.md, "Verified on 2026-12-01 UTC"). When the bot's token is replaced (`stillshokobot.mjs setup`), add it to the secret too, without echoing it: `tr -d '\n' < ~/.config/shoko/github/stillshokobot-token | gcloud secrets versions add smoke-test-github-pat --project stillshoko --data-file=-`, then destroy the older version.

### Walk the GitHub flow once

✅ Done by the owner 2026-11-23 06:36 to 06:39 UTC in the smoke-test account; verified by an agent (kb/infra.md, "Verified on 2026-11-23 UTC (the owner's GitHub walk…)"). Kept for the next time the flow changes. Since 2026-11-23 06:08 UTC (`a981d23`, D25) this is the only way to add a GitHub repository. It needs a GitHub login: yours, or, since 2026-12-01, `stillshokobot`'s, which `release` used for the same walk on a brief (kb/infra.md, "Verified on 2026-12-01 UTC"). About three minutes. Use a repository that is not a library yet.

1. Sign in on https://stillshoko.com. (Better: do this in a separate smoke-test account and organization, which then also gives the release agent something to sync and search after every deploy; kb/infra.md, "What an agent can no longer smoke-test". Otherwise use your own organization; nothing below touches your existing library.)
2. Libraries → **Add library**. You see "Add a library" and five tiles: GitHub, Jira, Confluence, Notion, Linear. In your own organization the GitHub tile says "Connected: streetrace-ai".
3. Click the **GitHub** tile. GitHub opens "Install StillShoko" (or the installation's settings if you pick an account that has it). Choose the account, keep **Only select repositories**, add one small repository, and press **Install** or **Save**.
4. GitHub sends you back to Shoko; if it asks, press **Authorize**. You land on **Add GitHub repositories** with the repositories your GitHub account can see through the app, grouped by account. If GitHub did not bring you back (it only does after an install or a change), go to Add library and click **continue to your repositories** under the tiles.
5. Tick the repository you added, leave the sync frequency, press **Add library**.
6. It worked when: Libraries shows a new library named `owner/repo` that reaches **Ready**; its content is the repository's default branch; on its page, "Who can read it" lists the Everyone group (every person in the organization); your existing library is untouched.
7. Tell the agent. It checks, read-only, the worker's log ("sync succeeded" on the new revision), the library's status and counts, and that the `installation` or `installation_repositories` webhook delivery answered 200. If you used the smoke-test account, also create an agent with a key there and hand both to the release agent through Secret Manager (never in chat).

If something is off: "That GitHub authorization is not valid any more" means more than 30 minutes passed or the browser or organization changed: click **Authorize on GitHub again**. "Your GitHub account cannot see any repository through the Shoko GitHub App" means the installation covers no repository your account can read: add one on GitHub (step 3).

### GitHub App: finish the test (superseded)

✅ Done by the owner 2026-11-23 03:16 to 03:22 UTC with the picker that existed then (authorized, picked a repository, the library is Ready with 761 documents; kb/infra.md). Superseded by "Walk the GitHub flow once": "GitHub through the Shoko app" and "Choose from installed" no longer exist. Kept for the record:

1. Sign in on https://stillshoko.com (create your account if you have none; you must be an owner or admin of the Shoko organization, with a verified address).
2. Libraries → Add a library → **GitHub through the Shoko app** → **Choose from installed**. (Opening `https://stillshoko.com/api/github/setup?installation_id=184848169&setup_action=install` while signed in does the same; it no longer answers 404.)
3. GitHub shows "Authorize StillShoko": click **Authorize**. You come back to Shoko's picker, which should list `streetrace-ai` and the repositories you selected for it. If GitHub instead says the redirect URI is not associated with the application, the app's Callback URL is not exactly `https://stillshoko.com/api/github/callback`: fix it on the app's settings page and repeat.
4. Pick a small repository, **Add library**, and wait for "Ready". Then tell the agent: it checks the worker's log (the first installation token minted in production) and searches the library over MCP.

Also tidy up: `chmod 600 ~/.config/shoko/github-app-*` (both files are world-readable, mode 644), and once a password manager holds the three values, `shred -u` the two files and the `.pem` in `~/Downloads`.

### Install it on `stillshoko` (obsolete)

~~Install the app on `stillshoko` for Shoko's own reads of public repositories, and give the agent the installation id.~~ Obsolete since 2026-11-23 06:08 UTC (D25, `a981d23`): Shoko has no installation of its own any more, public repositories are added through the app like private ones, and `github_app_own_installation_id` is removed from Terraform. The installation you made (184861636 on `stillshoko`, one public repository) is harmless and was left alone; keep it for the smoke-test organization or remove it on GitHub, as you like.

## Voyage payment method

✅ Done 2026-11-23 (steps 1 and 2 by the owner, step 3 by an agent with `36b76fc`; kb/infra.md, "Voyage cap removed"). Kept for reference; to cap the worker again, set the two variables back to numbers.

1. In the Voyage AI dashboard (project of the key in `.env`, `VOYAGEAI_PROJECT_ID`), Billing → add a payment method. The free token allowance (200M tokens) still applies; past it `voyage-4-lite` costs $0.02 per million tokens, about $5.50 to $8.80 per GB embedded (kb/spend.md, kb/unit-economics.md).
2. Check the new limits on the dashboard's rate-limit page (they rise to the tier-1 limits).
3. In `infra/variables.tf` set `voyage_requests_per_minute` and `voyage_tokens_per_minute` to `null` (or to the new tier's numbers if you want the worker to stay under them), commit, `infra/deploy.sh <ref>`. That removes `VOYAGE_REQUESTS_PER_MINUTE` / `VOYAGE_TOKENS_PER_MINUTE` from the worker.

Secrets are never committed. They live in the git-ignored `.env` at the repo root (all accounts there are new and used only by Shoko) and in Secret Manager.
