# Security review

**Overall status: NOT COMPLETE.** Every finding is fixed in the code on `build/launch`, which runs in production since 2026-11-22 (`5258fc6`). The production check that day verified H1, H2, M1, M2, L2 to L6, I2, I4, I5 and I7 on the deployment (column "On the deployment") and found two more issues, both fixed and deployed (I2b, I8). Not yet done: an independent re-review of the deployment, Stripe beyond test mode, the custom domain (not mapped yet), and L1 and I6 have regression tests only.

- **Date:** 2026-11-22
- **Scope:** commit `3343db2` of `build/integration`, independent review of the three services (web, mcp, worker), the shared packages, the public pages and the local tooling. Proof-of-concept scripts were run against a local Postgres and in-memory search.
- **Verdict at the time:** not ready: 2 High, 2 Medium, 6 Low, 7 Informational; no cross-tenant read found.
- **Fixes:** branch `build/security-fixes` (PR #12), merged into `build/launch` with the release and billing work. Schema changes are in migration `0004_security_review` (it was `0002_security_review` on the branch; renumbered because production had applied the release's `0002_release_fixes`, and the incremental sync migration became `0003`).

## Findings

| Id | Severity | Finding | Status | Where | On the deployment (2026-11-22, run.app URLs) |
|---|---|---|---|---|---|
| H1 | High | Deleting an organization or an account deleted the row at once; libraries cascaded away and every search index was orphaned. Better Auth's own delete endpoint did the same and queued nothing. | ✅ Fixed | `apps/web/lib/dashboard/organization.ts`, `packages/access/src/organizations.ts`, `apps/worker/src/delete-library.ts`, `tick.ts`, `maintenance/orphan-namespaces.ts`; test `apps/worker/test/organization-deletion.test.ts` | ✅ Verified: deleting a library, an organization (with a library) and an account that solely owned one (with a library) removed access at once (MCP 401, set-active 403, sign-in 401), then the namespace, library rows and organization within 3 s; turbopuffer listed no namespace; the orphan script (dry run) found none |
| H2 | High | Free-tier abuse: no verified email, unlimited organizations each with its own free allowance, no "Sync now" cooldown, shared sync queue, no cap on total free spend, no sign-up limit, unbounded dynamic client registrations. | ✅ Fixed | email verification (`packages/auth/src/server.ts`), `packages/billing/src/free-allowance.ts`, `apps/web/lib/dashboard/libraries.ts`, `apps/worker/src/free-budget.ts`, `packages/jobs`, `packages/auth/src/limits.ts`, `apps/worker/src/maintenance/oauth-clients.ts`; tests in `apps/web/test` and `apps/worker/test` | ✅ Verified: sign-up does not sign in; unverified accounts cannot add a library or accept an invitation (endpoint 403); 4th organization refused in the dashboard and at Better Auth's endpoint; pooled allowance on Billing; Sync now cooldown enforced by the server from a stale page; free syncs dispatched by `sync-jobs-free`; per-network sign-up limit refused the 6th sign-up in an hour; the free embedding budget counter advanced |
| M1 | Medium | grep re-ran the pattern with JavaScript's backtracking RegExp in a 128 MB worker thread per grep per library; a crafted pattern and line burnt the budget and a burst exhausted the instance. | ✅ Fixed | `packages/search/src/line-matcher.ts` (RE2 via re2js), `packages/mcp-tools/src/server.ts` (per-organization rate limit and grep concurrency) | ✅ Verified: `^(a\|aa)+$` and `(a+)+$` answered in 227 and 242 ms |
| M2 | Medium | Deploy identity has broader permissions than deploying needs. | ✅ Fixed (release work), verified in code on `build/launch` | `infra/wif.tf`: the pool accepts only `krmrn42/shoko`, `refs/heads/main`, environment `production` and `deploy.yml@refs/heads/main`, and `workloadIdentityUser` is bound to the one subject `repo:krmrn42/shoko:environment:production`; `infra/iam.tf`: the deployer has `artifactregistry.writer` on the repository, `run.developer` and `serviceUsageConsumer` on the project, `serviceAccountUser` on the three runtime accounts, `storage.objectAdmin` on the state bucket, no secret role. Live IAM not re-checked | ✅ Verified: live IAM matches `infra/iam.tf` and `wif.tf` (deployer roles, single WIF subject, provider condition, no project-level secret accessor, worker invokable only by `tasks-invoker`) |
| L1 | Low | Open redirect after sign-in or sign-up (`/\evil.example`, `/<TAB>/evil.example`). | ✅ Fixed | `apps/web/lib/safe-next.ts` | Regression tests only |
| L2 | Low | No security headers on the web app or the MCP service. | ✅ Fixed | `apps/web/proxy.ts`, `apps/web/lib/security-headers.ts`, `apps/mcp/src/app.ts` | ✅ Verified: web sends a per-request nonce CSP with `strict-dynamic`, HSTS, nosniff, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, referrer and permissions policies; mcp sends `default-src 'none'`, HSTS, nosniff, DENY, `no-referrer` (also on 401); no CSP violation on any page in Chromium |
| L3 | Low | Sign-up revealed whether an address was registered; unverified addresses. | ✅ Fixed | sign-up no longer signs in, so Better Auth answers alike for new and existing addresses | ✅ Verified: same status, body shape and page for a new and a registered address; no cookie; fake id; the owner gets a notice email |
| L4 | Low | Plain members saw names and statistics of libraries they cannot read on group, member and agent pages. | ✅ Fixed | `apps/web/lib/dashboard/groups.ts`, `libraries.ts`, `overview.ts` | ✅ Verified: a plain member saw no library name on dashboard, group, member, agent, billing, connect or settings pages |
| L5 | Low | The consent headline trusted a dynamically registered client's own name. | ✅ Fixed | `apps/web/lib/consent.ts`, consent page | ✅ Verified: a DCR client's consent reads "Published by Not verified. It calls itself …"; Claude Code's (CIMD) reads "Published by claude.ai" |
| L6 | Low | Rate-limit client address on Cloud Run: Better Auth put every multi-entry `X-Forwarded-For` in one shared bucket. | ✅ Fixed | `packages/auth/src/client-ip.ts`, `apps/web/proxy.ts`, `TRUSTED_PROXY_HOPS` | ✅ Verified: Google's front end appends the connecting address last; with forged `X-Forwarded-For` (single, multi-entry, garbage), a forged `X-Shoko-Client-Ip`, `Forwarded` and `X-Real-IP`, Better Auth's limiter and Shoko's sign-up limit both keyed on the real address |
| I1 | Info | Services share secrets; give each service only its own. | ✅ Fixed (release work, extended at the launch merge), verified | `packages/config` `SERVICE_ENV` declares every variable each service reads and ignores the rest when `SHOKO_SERVICE` is set; `infra/services.tf` mounts exactly those and secret readers are derived from the mounts; `packages/config/test/service-env.test.ts` parses `services.tf` and starts each service with only its own variables; the three images were booted that way | ✅ (env per service as planned; plan clean) |
| I2 | Info | No documented or automatic JWT signing-key rotation. | ✅ Fixed | Better Auth `jwks.rotationInterval` (90 days, 30-day grace); procedure in `dev-guide.md` and below | ✅ Fixed further (I2b below); rotation itself not yet observed (first at 2027-02-20) |
| I3 | Info | GitHub Actions are not pinned to commit SHAs. | ✅ Fixed (release work), verified | every `uses:` in `.github/workflows/ci.yml` and `deploy.yml` is a full commit SHA with the version in a comment | Not applicable to the deployment (workflow never run) |
| I4 | Info | Document text returned by tools is attacker-influenced; the boundary with tool output was ambiguous. | ✅ Fixed | `packages/mcp-tools/src/format.ts` (`<document-text id="…">` block) | ✅ Verified: every tool answer in production is fenced in `<document-text id="…">` |
| I5 | Info | Development and production could share turbopuffer namespaces. | ✅ Fixed | `TURBOPUFFER_NAMESPACE_PREFIX` (`dev_lib_` outside production, `lib_` refused there) | ✅ Verified: namespaces are `lib_<library id>` |
| I6 | Info | AES-GCM decryption did not pin the tag length. | ✅ Fixed | `packages/connectors/src/credentials.ts` | Regression tests only |
| I7 | Info | Logged errors could carry SQL parameters, API response bodies, query text, emails and links. | ✅ Fixed | `packages/config/src/log-sanitizer.ts`, logger, Better Auth's logger routed through it | ✅ Verified: Better Auth's own line reads `Sign-up attempt for existing email: [email]`; no email, token, key or query text in app logs |
| I2b | Info | Found on the deployment: the signing key minted before `rotationInterval` was configured had `expires_at` NULL, and Better Auth rotates only a key whose expiry has passed, so it would never have rotated. | ✅ Fixed | migration `0006_jwks_expiry` (created_at + 90 days for such keys); test in `packages/db/test/migrations.test.ts` | ✅ Deployed: the key expires 2027-02-20 08:45 UTC |
| I8 | Low | Found on the deployment: Cloud Run's own request log stores full URLs and referers, so email-verification tokens (which verify and sign in an unverified account for 24 hours), password-reset tokens and invitation ids were in the logs (readable by project owners and log viewers; the apps' own logs drop the query). | ✅ Fixed | `infra/logging.tf` (exclusion `run-request-urls-with-credentials`) | ✅ Deployed: the filter matched the 33 entries of the check; the ones written before it age out in 30 days and their tokens are dead (users deleted, reset link used) |

### How each fix was proved

- **H1.** The reviewer's `delete-org.poc.ts` showed the worker answering `gone` with the namespace still holding the text, and Better Auth's endpoint answering 200 with no deletion job. Now the organization row stays until the last namespace is deleted (tests for dashboard and account deletion, a lost job finished by the tick, a crash between library and organization, a namespace deleted when its row is already missing, a live library never deleted, Better Auth's endpoint 404, API keys and membership refused at once). `pnpm --filter @shoko/worker orphans` lists orphaned namespaces with this environment's prefix and deletes them only with `--apply`; it was tested against the in-memory turbopuffer and never run against a real account.
- **H2.** Tests: unverified accounts cannot add libraries, invite (dashboard or Better Auth endpoint) or create agents and keys; the reviewer's squatter cannot accept an invitation; a fourth organization is refused on every path; the free allowance is pooled per creator in the dashboard and in the worker; "Sync now" cooldown (free 1 hour, paid 5 minutes, race-safe); the daily free embedding budget pauses free syncs with a clear status and never touches paid ones; free syncs go to `TASKS_QUEUE_FREE`; sign-up per address and global limits; unused OAuth clients cleaned up. The local end-to-end run (offline fake pass) verifies email, adds a library and proves the cooldown.
- **M1.** The reviewer's `redos.mts` (`^(a|aa)+$`, 300 chunks with a 41-character line): before, 1 grep took 2,001 ms wall and 2.0 s CPU and timed out; 60 concurrent greps took 2,015 ms, 44.5 s CPU and 791 MiB peak RSS, all timed out. After, 1 grep takes 4 ms; 60 take 42 ms and 0.1 s CPU at the process's baseline memory (about 82 MiB); 600 take 307 ms and 0.4 s CPU; all match. re2js was confirmed working inside the built `apps/mcp` Docker image (a grep with the pattern answered from the container, an invalid pattern got RE2's message).
- **L1–L6, I2, I4–I7.** Each has a regression test that fails on the old code (for L1 a table of hostile values; for L2 the production build in a browser: marketing, docs, sign-up, sign-in, the dashboard with its banner, adding a library, polling, Sync now, copy buttons, agent and key creation, settings and consent, all with nonces on every script and no CSP violation in the console; the web image sends the headers).

### Choices worth knowing

- **CSP.** Nonce-based with `'strict-dynamic'` and no `'unsafe-inline'` for scripts or style elements in production. Next.js only puts nonces on its scripts when it renders per request, so every page is now rendered per request (the root layout reads `headers()`); prerendered marketing pages could not carry a nonce, and Next's experimental hash-based alternative does not cover the inline scripts it emits. `next dev` additionally gets `'unsafe-eval'` and inline styles, which its tooling needs.
- **RE2.** `re2js` 2.9.1 is a maintained pure-JavaScript port of RE2 with no dependencies: nothing native or WebAssembly to install in the slim or alpine images, and esbuild bundles it. It matches in linear time, so no worker threads or kill timers are needed; the loop yields every 5 ms and stops at 1.5 s anyway.
- **Organization deletion state** lives in a Shoko table, `organization_states`, so Better Auth's generated schema is untouched. The same table records who created each organization (for the free allowance and the 3-organization limit; existing organizations were attributed to their oldest owner).
- **Email verification bypass.** There is none. Tests read links from an injected email sink; local scripts read them from the development console fallback, which never prints anything in production.

## Signing-key rotation (I2)

Better Auth's JWT plugin keeps Ed25519 keys in `jwkss` and supports rotation: with `jwks.rotationInterval` set, the first token signed after the current key's `expires_at` mints a new key; old keys stay in `/api/auth/jwks` for `gracePeriod`. Shoko rotates every 90 days with a 30-day grace (the MCP verifier's grace is the same, and access tokens live 1 hour). Clients notice nothing. To rotate at once after a suspected leak, expire the keys (`kb/dev-guide.md` has the statement): connected clients get one 401 and refresh. `BETTER_AUTH_SECRET` encrypts the private keys, so rotate that secret with Better Auth's `BETTER_AUTH_SECRETS` rather than by replacing it.

## Checked and found sound

Condensed from the review and confirmed in the code on this branch:

- Tenant isolation: every MCP tool resolves library ids through `@shoko/access`; namespaces are derived only from those ids; child rows reference parents by `(id, organization_id)`, so cross-organization rows are impossible in Postgres. No cross-tenant read was found.
- A library a caller may not read is indistinguishable from a missing one (same tool error).
- OAuth: PKCE required, S256 only; the `resource` parameter is required and a foreign resource is refused; redirect URIs match exactly (loopback port excepted, as RFC 8252 allows); DCR refuses `javascript:`, `data:`, non-loopback `http:`, fragments and reserved schemes, and refuses `client_credentials` without authenticated registration; access tokens live 1 hour and carry the organization; disconnecting a client revokes its tokens at once.
- Better Auth endpoints reached directly respect organization roles (outsiders and members cannot set-active, list, invite into or update another organization); `update-user` cannot change the email; change-email, delete-user and the JWT `/token` endpoint are disabled; sign-in answers the same for an unknown address and a wrong password.
- API keys are stored as HMAC-SHA-256 with a server pepper; source tokens are AES-256-GCM with the library id as additional data.
- Connectors follow no redirects except to allowed hosts, and user-supplied Atlassian sites must match `*.atlassian.net` (SSRF guard).
- The worker accepts only OIDC tokens from the invoker service account or, locally, the shared secret; the MCP service refuses browser origins it does not know.

## Not covered

- Domain mappings (not created yet). The `X-Forwarded-For` chain was verified on the run.app URLs only; a domain mapping goes through the same Google front end, but check L6 again after the switch.
- Real turbopuffer and Voyage were exercised by the production check of 2026-11-22 (public GitHub libraries, every tool), not by the review itself.
- Deep parsing in the Linear, Notion, Jira and Confluence connectors (only recorded HTTP).
- Stripe beyond test mode: webhooks are verified by signature and re-read from the API (billing tests); Checkout was opened in test mode under the CSP on 2026-11-22, but no live payment, portal session or webhook delivery from Stripe has been exercised.
- Real-browser clickjacking and CSRF testing beyond the headers and Better Auth's origin checks.

## Residual risks

- In-memory MCP limits (per principal, per organization, concurrent greps) are per instance: up to 3x with 3 instances.
- Someone can register another person's address and wait for that person to open the verification email; the email says to ignore it if they did not sign up. The account cannot accept invitations or add libraries until the address is verified.
- The free daily budget counts a batch's bytes before embedding, so a batch that then fails still counts (it errs towards spending less).
- Password reset: Better Auth's per-client-address limit on `/request-password-reset` runs only in production and was checked by reading its source; a known address waits for the send while an unknown one does not (a timing difference Better Auth also has).

## Public claims

| Claim (security, privacy and data-processing pages) | Before the fixes | Now |
|---|---|---|
| Shoko never writes to your sources | True | True |
| Access is per library, decided by one check | True | True |
| Libraries in different organizations are separate | True (no cross-tenant read found) | True |
| Source tokens are encrypted with AES-256-GCM | True, but the tag length was not pinned | True |
| API keys are stored hashed | True | True |
| We do not log tokens, keys or search queries | Mostly: errors could carry SQL parameters, emails and links | True in production (errors are sanitised) |
| Deleting a library deletes its index | True | True, usually within minutes (pages now say so) |
| Account and organization deletion remove your data | False: indexes were orphaned | True: access goes at once, indexes within minutes, then the rest |
| Traffic uses HTTPS | True on Cloud Run | True, plus HSTS and a strict CSP |
| Indexed content is treated as data | Warning only | Warning, plus an unforgeable boundary in tool output |
| Searches are unmetered but rate-limited | Per person or agent, per instance | Also per organization and 2 concurrent greps, per instance |
| Free plan: 100 MB and 3 libraries | Per organization, unlimited organizations | Per person, across up to 3 organizations they create |
| No SOC 2, no SSO, no uptime guarantee | True | True |
