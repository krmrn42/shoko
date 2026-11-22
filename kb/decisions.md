# Decisions

Each entry: the decision, then why. Research is in `research/`. Dated 2026-11-21 unless noted.

## Product

**D1. One promise: "Let your agent search your docs."** Register, add a library, give the agent one link. Everything else is secondary.

**D2. A library is one connected data source.** Access is granted per library, read-only, nothing finer. Shoko does not mirror per-page permissions from the source; the docs must say so plainly.

**D3. Agent tools:** `list_libraries`, `glob`, `grep` (regex, with line numbers), `search` (keyword, semantic or hybrid), `read` (a document by path, with a line range). All annotated read-only. Why: these mirror the tools coding agents already know how to use.

**D4. Launch connectors, in order:** public GitHub repo by URL (no customer auth), private GitHub by pasted token, Linear by API key, Notion by pasted integration token, Jira and Confluence by Atlassian API token. OAuth apps and a GitHub App come after launch. Why: none of these needs an app registered with a vendor, so they can ship now; Atlassian OAuth apps also share one global rate-limit pool.

**D5. Pricing:** per GB of extracted source text per month, multiplied only by sync frequency: daily $5, hourly $8, live $12. 100 MB free. $5 monthly minimum on paid. No seat pricing. Searches unmetered but rate-limited. Why: see `research/market-and-pricing.md`. "Live" ships as "every 5 minutes" until webhooks exist.

**D5 details (decided 2026-11-22, billing build):**
- **Units are decimal everywhere the customer sees or pays:** 1 GB = 1,000,000,000 bytes, 1 MB = 1,000,000 bytes. The free tier is 100,000,000 bytes and the per-file cap 1,000,000 bytes. Why: the pricing page already said 10^9; one definition for code, UI, docs and invoices.
- **No free allowance on the paid plan.** The $5 minimum includes 30 weighted GB-days (1 GB at daily sync for 30 days); everything above is billed. Why: simplest to explain, and the minimum already covers the first GB.
- **The minimum is the first tier of one graduated metered Stripe price:** first 30 units flat $5.00 (charged even at zero usage), then 16.666666666667 cents per weighted GB-day ($5/30 at Stripe's 12-decimal limit). One product, one meter, one price, one invoice line pair. Why: no second price or credit grant to keep in sync; verified in test mode that zero usage previews $5.00.
- **A month in the price is 30 days.** Stripe periods are calendar months from the upgrade day (28 to 31 days); 1 GB daily costs $5.17 in a 31-day period. Each UTC day is reported once, timestamped at its close, so it is billed in the period containing that instant.
- **Spending limit:** default $50 for a new paid organization, owner-editable, minimum $5. When the period's projected bill would pass it, growth stops like the free cap; search keeps working.
- **Billable floor for frequent syncs** (decided 2026-11-22, launch merge): hourly libraries are billed as at least 10 MB and every-5-minutes libraries as at least 20 MB (`MIN_BILLABLE_BYTES` in `@shoko/billing`); daily libraries have no floor, and free plans sync daily so never have one. Why: a changes-only sync costs a fixed few cents per library per month whatever its size (`unit-economics.md`, "with deltas"), so tiny frequent libraries would lose money.

**D6. Free-tier limits:** 100 MB total, daily sync only, 3 libraries. Per-file cap 1 MB of text; binary and vendored files skipped.

**D6 details (decided 2026-11-22, security review H2 and the launch merge):**
- **Email verification is required** before anything costs money or reaches people: an unverified account cannot add libraries, invite, create agents or keys, or accept an invitation. Sign-up does not sign in; it answers the same for new and existing addresses. Opening a password-reset link also verifies the address. Why: free-tier abuse and invitation squatting (H2, L3). Consequence: nobody can use the product without email delivery, so web refuses to start in production without an email provider.
- **No session before verification** (decided 2026-11-22, second security review N1, replacing "browse unverified with a banner"): sign-in refuses an unverified account and no path creates a session for one; sign-up and sign-in end on "check your email" with a resend button. A never-verified account is **replaced** by the next sign-up for its address (old user, credential, empty personal organization and reset tokens deleted, new password, new link; verification links are bound to the user id, so old ones stop working). An address signed up more than once within the link's 24 hours is "contended": its link verifies nothing and leads to choosing a password with a reset link, which only the inbox owner receives. Verifying (by link or reset) deletes every other session, disconnects OAuth clients and revokes API keys the account created. A verified account is never replaced. Why: a squatter's session, password and grants survived the real owner's verification. Accepted residual: someone who opens a verification link for a sign-up they did not make verifies that sign-up's password (the email says to ignore it); a later reset fixes the password but leaves that account's OAuth grants, which the reset page then offers to disconnect.
- **Sign-up limits** (second review N6): only attempts that pass validation count; the global brake (200 accounts an hour) counts only attempts that create or replace an account, and when over it lowers the per-address rate from 5 to 1 an hour and logs one alert line per 10 minutes, never refusing everyone. Every address-keyed limit counts IPv6 by /64 (Shoko's and Better Auth's). The per-address limit counts every valid attempt, also for registered addresses, so a client cannot learn which addresses exist from its own allowance.
- **3 organizations per person** (the personal one included), on every path (dashboard and Better Auth's endpoint). Deleting one frees the slot.
- **The free allowance is per person, pooled:** the 100 MB and 3 libraries are shared by every free organization the same person created (`organization_states.created_by_user_id`), oldest libraries first. Paid organizations are outside the pool.
- **Manual-sync cooldowns:** "Sync now" (and a replaced token) may start a sync once an hour per library on the free plan, every 5 minutes on a paid plan; scheduled syncs are not affected.
- **A daily free embedding budget,** global across all free accounts (`FREE_DAILY_EMBED_BYTES`, 200 MB a day to start). When it is used up, free syncs pause until 00:00 UTC with a plain message; paid syncs are never affected. Public pages describe it as a fair-use pause.
- **At a cap a sync does not stop** (release build, kept at the merge): new and growing documents that do not fit are left out, deletions and non-growing changes are applied, the library ends `limit_reached`. The same rule holds at the free allowance, at the spending limit and after a cancel.

## Architecture

**D7. Monorepo, pnpm workspaces, TypeScript everywhere.** Three deployables: `web` (Next.js: marketing, docs, dashboard, OAuth authorization server), `mcp` (small Hono server), `worker` (ingestion). Shared packages for db, auth, search, connectors and tools. Why: the MCP endpoint must cold-start fast and must not wake the Next.js app.

**D8. Hosting: Google Cloud Run, region us-central1, scale to zero, max 3 instances per service.** Infrastructure in Terraform, state in a GCS bucket, deploys by GitHub Actions through Workload Identity Federation.

**D9. Database: Postgres through Drizzle ORM.** Neon free tier in production, Docker Postgres locally and in CI. Why: $0 idle; plain Postgres keeps the door open to Cloud SQL.

**D10. Auth: Better Auth, self-hosted,** with its organization plugin (owner, admin, member, invitations), its OAuth provider for MCP clients (both dynamic client registration and Client ID Metadata Documents), and API keys (`shk_` prefix) for headless agents. Fallback if the OAuth provider fails against real clients: WorkOS AuthKit. Human sign-in at launch: email and password. Google and GitHub sign-in when the owner creates those OAuth apps.

**D11. MCP endpoint: `POST https://mcp.stillshoko.com/mcp`, stateless Streamable HTTP, JSON responses** (both protocol eras; `GET` and `DELETE` answer 405 with `Allow: POST`, and the server does not advertise `tools.listChanged`, so clients open no listen stream; 2026-11-22). The authorization server is `https://stillshoko.com`. Unauthenticated calls get 401 with `WWW-Authenticate` pointing at the protected-resource metadata. A library the caller may not read is a tool error, never a 403. Hostnames come from configuration so the same build runs on `*.run.app` URLs before the domain exists.

**D12. Search backend: turbopuffer, one namespace per library,** named `lib_<libraryId>`. Documents are chunked; each chunk row carries path (glob-enabled and filterable), content (regex and BM25 enabled), a 512-dimension vector, title, url, chunk index, start and end line, document id, content hash, updated-at. Hybrid search is a multi-query fused with reciprocal rank. Grep re-runs the regex in the app over returned chunks to produce line numbers. Deleting a library deletes its namespace. Region: `gcp-us-central1`.

**D13. Embeddings behind one interface, 512 dimensions.** Production uses Voyage `voyage-4-lite` (key available since 2026-11-22). Providers: Voyage `voyage-4-lite` (about $5.50 per GB), Vertex `gemini-embedding-001` (works with existing GCP credentials, about 7x the price), and a deterministic fake for tests. The provider is chosen by configuration and recorded per library, because switching means re-embedding.

**D14. Ingestion: Cloud Tasks pushes to the private `worker` service.** Work is cut into resumable slices under 20 minutes with a cursor saved in Postgres. One Cloud Scheduler tick every 5 minutes enqueues libraries that are due. Locally, the web app calls the worker directly over HTTP. Every sync does a full id-diff so deletions are caught. _Amended by D14a (2026-11-22): the full id-diff runs once a day; syncs in between are deltas._

**D14a. One full sync a day, deltas in between** (amends D14, decided 2026-11-22). Each library gets one FULL sync per 24 hours (complete listing, id-diff, deletions caught). Between full syncs, hourly and 5-minute libraries run DELTA syncs that ask the source only for what changed since the last successful sync, with 10 minutes of overlap. A run is full when: the library has never completed one (or a full re-sync was requested), the last full one started 24 hours ago or more, the source settings or token changed, there is no usable delta state, Sync now is pressed on a library at its storage limit, or the connector cannot answer a delta and no full sync has run in the last 24 hours (otherwise the run is postponed to that point). Sync now is otherwise a delta. The delta state advances only when a run succeeds. Deletions at the source therefore take up to a day to leave search unless the source's change feed reports them: GitHub's commit diff does (deltas are complete); Linear, Notion and Confluence report archive and trash only; Jira reports none. Why: a full listing of 1 GB of a paginated source takes about 17 minutes, so an hourly full sync loses money and a 5-minute one cannot finish (`unit-economics.md`). Daily libraries, including every free one, stay full.

**D15. Customer source tokens are encrypted with AES-256-GCM** using a key from Secret Manager, stored as ciphertext in Postgres, decrypted only in the worker. Why: near-zero cost; can move to KMS envelope encryption later without a schema change (the key id is stored with each ciphertext).

**D16. Tenant isolation is enforced in one place:** a function that resolves "which library ids may this principal read" from groups and grants. Every MCP tool calls it; the turbopuffer namespace name is derived from a library id that passed that check, never from client input.

**D17. Access model.** Principals are users and agent identities, both inside one organization. Groups hold principals. Grants link a group to a library. Owners and admins can read every library in the organization and manage everything; members read only what their groups grant. An OAuth-connected client acts as the user who approved it. An API key acts as its agent identity.

**D18. Billing: Stripe, one usage meter (GB-days weighted by sync frequency), Checkout and the customer portal.** Built behind configuration so the product runs without Stripe keys (everyone is on the free tier until keys exist).

**D18 details (decided 2026-11-22, billing build):**
- **Cancel:** at the end of the period (portal setting, no proration). The organization then returns to free. Nothing is deleted and everything stays searchable. Only the 3 oldest libraries of the free allowance sync; while they hold more than 100 MB their syncs apply deletions and non-growing changes but add nothing (amended at the launch merge, 2026-11-22: the billing build had stopped all syncing over 100 MB, which left documents deleted at the source in the index). The partial last day of the period is not billed.
- **Payment failure:** the subscription goes `past_due` and Stripe retries. Libraries keep syncing for a 7-day grace period, then stop syncing (search keeps working, nothing deleted) until a payment succeeds. Usage keeps being reported meanwhile. What Stripe does after its last retry (cancel or leave unpaid) is a dashboard setting the owner chooses; either way Shoko follows the subscription's state.
- **Webhooks are triggers, not state:** the handler re-reads the subscription from the Stripe API under a per-subscription lock, so late or out-of-order events cannot move an organization back. Idempotent by event id.
- **Stripe Tax** is a configuration flag (`STRIPE_AUTOMATIC_TAX`), off. The owner decides registrations first (research 4.3).

**D19. Domain and TLS: Cloud Run domain mappings, DNS in the Route 53 hosted zone that came with the domain** (decided 2026-11-22). `stillshoko.com` and `www` → `web`, `mcp.stillshoko.com` → `mcp`. Why: free, no extra account, and MCP responses are plain JSON so no long-lived streams need a proxy. Domain mappings are a preview feature; if they misbehave, the fallback is Cloudflare's free proxy in front of Cloud Run.

**D20. Email: Resend,** behind an interface with a console-logging fallback. The fallback is for development and for local production builds on a plain-http loopback URL only: a real deployment without `RESEND_API_KEY` does not start (amended 2026-11-22, because sign-up requires email verification). A failed send shows "We could not send the email. Try again in a minute." and is logged without the address. Password reset: a link that works once for 1 hour, signs out every session and leaves OAuth grants (connected agents) alone, except on a never-verified account, where they are disconnected and its API keys revoked; the success page offers "Disconnect all agents and revoke keys" (a one-time 15-minute token, second review I-8).
- **Email capacity** (2026-11-22, second review N5): account emails (verification, existing-account notice, reset) retry twice on 429/5xx/network with a short backoff, and only 5 of their own failures within a minute open the 60-second outage window. Invitations never retry, never fail the request and never open the window; a provider 429 pauses that organization's invitation emails for a minute. Invitation emails are limited to 3 per recipient a day, 20 an hour and 50 a day per sender (5 a day while the account is younger than a day) and per organization, and 30 a minute overall (a quarter of Resend's default rate); over a limit the invitation is created without an email and the dashboard says to send the link. The subject is fixed; organization and inviter names appear only quoted, labelled as typed by the sender, capped at 60 characters, with `.`, `:`, `/` and `@` bracketed so nothing becomes a link.

## Brand

**D21. Black and white only, no accent colour. IBM Plex Sans (and IBM Plex Mono for code).** Very few words. No hype words. Light and dark both supported, each strictly monochrome.

**D22. Comparison point in messaging is AWS Bedrock Knowledge Bases,** not Kendra (closed to new customers in July 2026).

## Budget

**D23. Caps: $30 to launch, $20 a month while there are no visitors.** Expected idle run rate about $17.60: turbopuffer minimum $16, domain $1.25, GCP about $0.35. A GCP budget alert is set at $5. No paid analytics, status page or monitoring.
