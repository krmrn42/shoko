# Developer guide

How the code is cut, so the phase 3 agents can work in parallel. Decisions are in [decisions.md](decisions.md); this file only says where things go.

## Package boundaries

```mermaid
C4Component
  title Shared packages and who owns them after phase 1
  Container_Boundary(apps, "apps/") {
    Component(web, "web", "Next.js", "3c dashboard, 3d marketing and docs")
    Component(mcp, "mcp", "Hono", "3b MCP service")
    Component(worker, "worker", "Hono", "3a ingestion")
  }
  Container_Boundary(pkgs, "packages/") {
    Component(config, "config", "zod", "env + logger, everyone reads")
    Component(db, "db", "Drizzle", "schema + migrations, see rules below")
    Component(auth, "auth", "Better Auth", "phase 1, change with care")
    Component(access, "access", "TS", "D16: the only read-access check")
    Component(tools, "mcp-tools", "MCP SDK", "3b")
    Component(search, "search", "TS", "3a")
    Component(conn, "connectors", "TS", "3a")
    Component(billing, "billing", "TS", "4")
    Component(ui, "ui", "React + Tailwind", "3c and 3d")
  }
  Rel(mcp, tools, "mounts")
  Rel(tools, access, "every call")
  Rel(tools, search, "queries")
  Rel(worker, conn, "fetches")
  Rel(worker, search, "indexes")
  Rel(web, auth, "mounts /api/auth")
  Rel(mcp, auth, "verify only")
  Rel(web, ui, "renders")
```

Internal packages are TypeScript source (`exports` point at `src/*.ts`); Next transpiles them and esbuild bundles them into the mcp and worker images.

## Rules

- **Access.** Turn a library id into a turbopuffer namespace only after `readableLibraryIds` or `assertCanRead` from `@shoko/access` returned it. Never take an organization id, namespace or raw filter from tool input. Use `namespaceForLibrary()` from `@shoko/search`.
- **Being deleted** means `libraries.deletion_requested_at IS NOT NULL`, never `status = 'deleting'` (a display value). Any query that should not see deleted libraries filters on the marker; nothing but a deletion request writes it (second security review N2).
- **Denials are tool errors.** Throw `LibraryNotAccessibleError` (same message for missing and forbidden); the MCP layer turns it into `isError: true`. Never a 403.
- **Every Shoko table carries `organization_id`** and references parents by `(id, organization_id)` so cross-tenant rows are impossible in Postgres.
- **Group members** are written as `principal_type` + `principal_id`. The `user_id` / `agent_identity_id` columns are generated; never write them.
- **Config** comes from `getConfig()` inside handlers or factories, never at module top level (Next builds without secrets). Each image sets `SHOKO_SERVICE`; a value that service was not configured with throws when read, so read only what your service needs.
- **OAuth endpoints** are Better Auth's, except `POST /api/auth/oauth2/revoke` (Shoko's, `packages/auth/src/revocation.ts`) and the discovery documents (`authServerMetadata` / `openIdConfigMetadata` in `@shoko/auth`, which add `none` for revocation).
- **Free-plan "person"** for daily budgets is the organization creator's address identity (`freeOwnerOf` in `@shoko/billing`: lower-cased, `+tag` and Gmail dots removed, HMAC-SHA-256 with a key derived from `TOKEN_ENCRYPTION_KEY`), never the user id and never the address itself in a counter key (third security review F4). The 100 MB storage pool (`freePoolKey`) is still per account.
- **Sign-up and verification** (third security review F1/F2): sign-up sets the `shoko-sign-up` cookie (`__Host-` on https) and stores its hash in `sign_up_proofs`; a verification link verifies with the sign-up's password only for the browser presenting it, and otherwise redirects to `/choose-password?token=<the link's token>&next=…`, whose form posts to `POST /api/auth/verify-email/choose-password` (review 4, R5: nothing is created on GET). A sign-up for a never-verified address re-claims it in place (`reclaimNeverVerifiedAccount`), and every path that can change which password an unverified address gets takes `lockAddress` (R1, R4). `createAuth({ originCheck: true })` turns Better Auth's Origin check on in tests (it is off under NODE_ENV=test). Tests that open verification links must send the sign-up's cookie (`apps/web/test/helpers.ts` keeps it per address; `apps/mcp/test/flow.ts` passes it to `verifyEmail`).
- **Logs** are JSON through `createLogger` from `@shoko/config/logger`. Never log tokens, keys, Authorization headers or query text. Log the `Error` itself (`{ error }`), not its message: in production the logger keeps only name, code, status, stack frames and a redacted message (no SQL parameters, emails, link paths; an HTTP error's body is replaced by its status). Better Auth logs through it too.
- **GitHub App** (D24, D25: the only way GitHub is read; there is no public-by-URL source, no anonymous read and no installation of Shoko's own): the private key exists only in the worker (`config.githubApp.app`); web has `config.githubApp.user` (client ID and secret) and the webhook secret. Never mint installation tokens in web, never store a GitHub user token, and never trust `installation_id` from a GitHub redirect: an installation becomes usable by an organization only through `createGithubLibraries` (`apps/web/lib/github/link.ts`) with a flow the same user, organization and session completed, and only for an installation and repository in that flow's result.
- **Connections** (D25, issue #30): a source connected by authorization is a row in `connections`. Web (`apps/web/lib/connections`) runs start and callback and writes the tokens as ciphertext (`sealToken`, bound to the connection id and kind); it never selects the token columns (`connectionColumns`). Only the worker (`apps/worker/src/connections.ts`) decrypts: `resolveAccess` at the start of a slice, refresh, `accessRefused`, revocation. Anything that replaces or acts on a connection's tokens takes `lockConnection` (`@shoko/db/connections`) in its transaction and re-reads the row. Never put provider or user text in a redirect (fixed codes in `CONNECTION_MESSAGES`), never add a `next` parameter to the flow, never read identity from a redirect. A library with `connection_id` has no credential and nothing falls back to one. Only the provider's answer (`invalid_grant`, a 401 to a renewed or checked token) may set `needs_reauth`, and only when Shoko asked as the client the grant was issued to (`connections.client_id`; a worker with another client presents nothing and logs `connection-client-mismatch`); a failure on Shoko's side (decryption, key, client, database, network) or a 403, 429 or 5xx is "try again" and changes no state. Before adding a way for a connection to stop, ask which mistake in Shoko's own configuration would produce the same signal. Whoever writes a connection's tokens writes `client_id` with them. Pass every string a provider supplies through `boundedIdentity` / `boundedResources` / `providerLabel` before storing or showing it; every library name goes through `validateLibraryName` (`insertLibraries` does it), and both use the one rule `isOneLine`. The picker's names come from `libraryNames` (`apps/web/lib/connections/flow.ts`): distinct within a listing and against the organization's libraries (by `nameKey`), with a tag in square brackets that is only ever the resource's own, so never build a library name from a resource anywhere else. Anything that asks "are these two names the same?" or "what does this name end in?" calls `nameKey` or `tagAtEnd` from `@shoko/config/names`; never write a second `normalize`, `toLowerCase` or bracket expression for it. A descriptor whose resources can share a name gives each a `hint` (its parent, path or key) and says what it calls them (`resourceNoun`). An authorization that repaired a connection ends at `connectionRepairedTarget`, any other at the picker; neither takes a `next`. A library with a connection states `connection_provider`; a new connector adds a check like `libraries_fake_connection_ck` that ties its source type to its provider. `SyncDeps.accessRefused` may answer `"renewed"` (the token was only ended early): the engine then continues the run in its next slice. mcp gets no provider variable.
- **Redirect targets.** Anything that redirects to a target a caller named uses `sitePath` (`packages/auth/src/site-path.ts`, or `safeNext` in the web app) and tests it with the table in `packages/auth/test/hostile-redirects.ts`; do not write another check. Better Auth's `callbackURL`, `errorCallbackURL`, `newUserCallbackURL` and `redirectTo` are covered for every endpoint by the first before-hook in `server.ts`.
- **UI** is black and white only. State is shown with weight, borders, inversion and words. Use `@shoko/ui` primitives; add new ones there, not in an app. The one exception is a third party's mark or button (D21a): it is drawn as its owner specifies, from `packages/ui/src/third-party.css`, `components/third-party.tsx` and local assets in `src/third-party/<owner>/`; such a component takes no class name, style, children or `aria-label`, and the asset is never loaded from the owner.
- **A form never stays busy, and never reports a success it did not get, or a failure it did not confirm.** The rules, with the tests that hold them:
  - **The client's calls always come back.** The browser auth client (`@shoko/auth/client`) does not reject when the server cannot be reached: the call returns an error with the code `SERVER_UNREACHABLE` (only for a network failure; an aborted request or a bug is thrown as it is). So the answer has to be read: every call is `const { error } = await authClient.x(...)`, and the caller reads `error` before it carries on (navigates, says "done", shows the new value). `apps/web/test/auth-client-call-sites.test.ts` fails on a call written any other way; its header lists the rules and what it does not see.
  - **An error does not say the server did nothing.** The request can arrive and its answer be lost. After one, a caller does not state the old state as fact: it asks the server and follows what it holds. Sign out asks for the session. The invitation page asks `invitationState` (`apps/web/lib/invitation-state.ts`, a server action for the recipient only), because Better Auth's `get-invitation` answers "not found" for every invitation that is no longer pending and so cannot tell accepted from declined from withdrawn. "Could not confirm …" is said only when that question is not answered either; a retry has to cope with "already done".
  - **A 4xx is the server's answer; anything else is not.** `isServerAnswer`, `reasonFor` and `wordsFor` of the client module decide what a person is shown: the server's words for a 4xx, "the server could not be reached" when it could not, and the control's own words otherwise. A message says what is true of the thing now and, when known, why ("Could not decline the invitation. The server could not be reached. It is still open. Try again."). No control reads `error.message` itself, so a server's text for a failure that is not its answer ("Internal server error") never reaches a person; the call-site test refuses `.message` in a file that uses the client.
  - **A control shows what the server holds**, from the server's rendering, not what was asked for and not a local copy; after any answer to a change the page is rendered again, and controls that depend on it wait until it is (the consent page's Allow waits for the organization picker).
  - **Where a wrong belief would grant something, the server checks it.** Allow on the consent page must name the organization the page shows (`CONSENT_ORGANIZATION_HEADER`); the server refuses an Allow that names none, or another than the session's active organization (`consentReferenceId` and the before-hook in `packages/auth/src/server.ts`). Any script or test that posts consent sends it too.
  - **Tests of these controls talk to the real server.** `apps/web/test/auth-callers.test.ts` runs the real components and client in a DOM (`// @vitest-environment jsdom`) against Better Auth's real handler over Postgres, and controls only the wire (a request never arrives, is answered 500 in the server's place, or is carried out and its answer lost); what the server holds afterwards is read back from it. Do not write a server's answer by hand in such a test: a faked `get-invitation` once hid a branch the real endpoint never takes. A form that calls anything other than the auth client (its own `fetch`, code that can throw) catches it itself.
- **The Better Auth packages move together.** Nine entries are pinned to one exact version (1.7.27 today): `better-auth`, `@better-auth/oauth-provider`, `@better-auth/cimd`, `@better-auth/drizzle-adapter` and `@better-auth/mcp` in `packages/auth`; `better-auth`, `@better-auth/oauth-provider` and `@better-auth/core` in `apps/web`; `@better-auth/oauth-provider` in `apps/mcp`. Raise all of them in one change. `@better-auth/core` is there only for `isSafeUrlScheme`, the condition on which the client leaves the page (`apps/web/app/(auth)/google-button.tsx` must use the client's own). Code that leans on Better Auth's internals and must be read again on an upgrade: the before-hooks and `consentReferenceId` in `packages/auth/src/server.ts`, `fetchOrUnreachable`, and what `get-invitation` answers.

## Where to add things

| Thing               | Where                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An MCP tool         | `packages/mcp-tools/src/tools/<name>.ts` with `defineTool`, then append it to `tools` in `tools/index.ts`. Get library ids from `resolveLibraries` (it calls `@shoko/access`). Annotations, rate limiting and error mapping are automatic. Add a case to `apps/mcp/test/oauth-flow.test.ts` if it changes auth behaviour. |
| A connector         | `packages/connectors/src/<source>.ts` implementing `Connector`. A new source type also needs the `source_type` enum in `packages/db/src/schema/shoko.ts` and a migration.                                                       |
| A connection provider | A descriptor (`ConnectionProvider`: endpoints, exact read-only scopes, PKCE, client authentication, refresh reuse window, `identity`, `resources`, `library`) registered in `packages/connectors/src/connections/registry.ts` from `<PROVIDER>_OAUTH_CLIENT_ID` and `<PROVIDER>_OAUTH_CLIENT_SECRET` (declared for web and worker only); a `Connector` that reads with `ctx.credential`; its fake: `FakeOAuthProvider` (`@shoko/connectors/testing`) with the vendor's routes in `api`, started by `pnpm stack` like `apps/mcp/scripts/fake-oauth.ts`, behind a base URL that production refuses to override. The flow, refresh, revocation and screens need no change. |
| A dashboard page    | `apps/web/app/(app)/app/<section>/page.tsx` (replace the placeholder). Sidebar and settings entries live in `apps/web/lib/dashboard/nav.ts` (menu: Libraries and the Access group; Settings is the bottom row, with its own sub-navigation); a page under `settings/` needs an entry in `SETTINGS_NAV`. Guard writes with `assertCanManage` from `@shoko/access`.                                                     |
| A marketing page    | `apps/web/app/(marketing)/...`. `connect.md` and `llms.txt` go there too (research 6.2).                                                                                                                                       |
| A table or column   | Edit `packages/db/src/schema/shoko.ts`, run `pnpm db:generate`, commit the SQL in `packages/db/migrations/`. Never edit an applied migration; add a new one.                                                                    |
| A Better Auth plugin | `packages/auth/src/server.ts`, then `pnpm auth:schema` and `pnpm db:generate`. Never hand-edit `schema/auth.ts`.                                                                                                               |
| An env variable     | `packages/config/src/index.ts`: schema, `Config`, and `SERVICE_ENV` for exactly the services that read it (a service ignores variables it does not declare); `requirements` if a service must have it; `.env.example`; a test in `packages/config/test`. Then mount it only for those services in `infra/services.tf` (`service-env.test.ts` checks the two agree). |

## Sign-in with Google (D26, issue #62)

- **Where.** `packages/auth/src/google.ts` (the gate `admitIdentity`, `googleIsAuthoritative`, `claimForGoogle`, the provider's options, the allowlist of `/sign-in/social` fields, `pointGoogleAtFake`), `accounts.ts` (`claimUnverifiedAccountForGoogle`, `unverifiedAccountHoldings`), wired in `server.ts` (`user.validateUserInfo`, `socialProviders`, `account`, `DISABLED_PATHS`, `onAPIError.errorURL`, the account hooks that keep tokens out, the `/sign-in/social` and `/callback/:id` hooks). The button is `apps/web/app/(auth)/google-button.tsx`, rendered by the two forms; the messages for each error code of the Google flow are in `apps/web/lib/google-sign-in.ts`, and `/auth-error` (`apps/web/lib/auth-error.ts`) is where Better Auth's own error redirects land and are sorted into sign-in errors and an application's refused request to connect (the URL's `error_description` is never shown). The emailed set-password link is `sendSetPasswordLink` in `apps/web/lib/dashboard/account.ts`.
- **The sign-up answer.** `POST /api/auth/sign-up/email` answers `{"status":true}` when accepted, for every address; scripts and tests read who signed up from the session after verifying, never from that body.
- **Rules to keep.** Every identity a provider asserts passes `admitIdentity`; a new rule for Google sign-ups goes there, with a test per row in `apps/web/test/google-sign-in.test.ts`. Do not add Google to `trustedProviders`, do not set `requireLocalEmailVerified: false`, and do not re-enable a path in `DISABLED_PATHS` without a decision (D26). A Better Auth upgrade or a new plugin that adds an endpoint fails `apps/web/test/auth-endpoints.test.ts` until the endpoint is listed there as reachable or switched off, and one that adds an error code sent to the error page fails `apps/web/test/auth-error.test.ts` until `auth-error.ts` decides it. Better Auth's drizzle adapter runs without a transaction: an email sign-up is three separate writes (user, credential, organization), so anything that verifies or takes over an account must hold the user row `FOR UPDATE` and require its credential, as `claimUnverifiedAccountForGoogle` does. A second provider needs its own decision: the gate refuses every provider but Google.
- **Configuration.** `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, both or neither, web only; Secret Manager `google-client-id` and `google-client-secret`, mounted once both are listed in `optional_secrets_ready`. In Google Cloud the OAuth client is a "Web application" with the authorised redirect URI `https://stillshoko.com/api/auth/callback/google` (the redirect flow needs no JavaScript origin); the consent screen lists the scopes `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile` and must be published ("In production"), or only its test users can sign in.
- **Migration `0018`** adds a unique index on `accounts (provider_id, account_id)` and a partial one on `accounts (user_id)` for Google rows (one Google identity per account) as a custom migration (`src/schema/auth.ts` is generated and has no such index; `drizzle-kit generate` leaves it alone because the snapshot does not know it). Before deploying, `select provider_id, account_id, count(*) from accounts group by 1, 2 having count(*) > 1;` must return no rows; nothing before this release could write a duplicate.
- **Locally.** `pnpm stack up` starts the fake Google (`apps/mcp/scripts/fake-google.ts`) and points web at it; its chooser lists an unregistered Gmail person, the seeded `owner@acme.test` as a Workspace account, an address Google has not verified, one Shoko refuses and one Google is not authoritative for, takes any other address (tick "Google Workspace account" for a non-Gmail one), and has Cancel and "Make Google fail". `STACK_GOOGLE=off pnpm stack up` starts web without a Google client. The stack allows 5 new accounts an hour from one address, Google ones included.
- **Logs.** A refused sign-in is not an error line. "Failed to validate authorization code" stays one: it is also what a wrong client secret looks like.

## Signing keys and secrets (security review I2)

- **JWT signing key (MCP access tokens).** Better Auth's JWT plugin keeps Ed25519 keys in the `jwkss` table and rotates them itself: `jwks.rotationInterval` is 90 days (`JWT_KEY_ROTATION_S`), so the first token signed after a key's `expires_at` mints a new key and signs with it. Old keys stay in `/api/auth/jwks` and are accepted by `@shoko/auth/verify` for a 30-day grace period (`JWT_KEY_GRACE_S`; access tokens live 1 hour). The verifier re-reads the keys when they are more than a minute old, and for an unknown `kid` when they are more than 10 seconds old; staleness is measured from when the keys were read, so a flood of unknown-`kid` tokens costs at most one read per 10 seconds and cannot postpone one: a new key verifies within 10 seconds of being minted (second security review I-9, `packages/auth/test/jwks-reload.test.ts`). Clients notice nothing: their next refresh returns a token signed with the new key.
- **Rotate the key now** (suspected leak): `UPDATE jwkss SET expires_at = now() - interval '30 days 1 minute';` in production. The next token mints a new key; tokens signed with the old one stop verifying within a minute (the verifier re-reads keys at least once a minute), so connected clients see one 401 and refresh (refresh tokens are opaque rows, not signed by the key). To keep old tokens working instead, set `expires_at = now()`: they then verify until their 1-hour expiry.
- **Private keys are encrypted with `BETTER_AUTH_SECRET`.** Changing that secret makes existing private keys unreadable ("Failed to decrypt private key") and invalidates sessions. Rotate it with Better Auth's versioned `BETTER_AUTH_SECRETS` (`"2:<new>,1:<old>"`, newest first) rather than replacing the value, or expire every `jwkss` row in the same change so a new key is minted. `API_KEY_PEPPER` must be set separately so that `shk_` keys survive.

## Activation and sign-up source (SQL)

Read-only queries for production (`psql "$DATABASE_URL"`). Source tables: `mcp_tool_days` (successful MCP tool calls per organization, UTC day, tool and principal type; `principal_type` is `user` for OAuth, `agent` for API keys; errors, rate-limited and denied calls are not counted) and `users.signup_source`. Exclude your own and test accounts as needed. The standing smoke-test account (`sh+test@stillshoko.com`, infra.md "Production smoke test") makes agent calls after every release: the first two queries take `where organization_id not in (select organization_id from organization_states s join users u on u.id = s.created_by_user_id where u.email = 'sh+test@stillshoko.com')`, and the third excludes it below.

Which organizations have had a successful tool call, and when was the first:

```sql
select organization_id, min(first_call_at) as first_call, sum(calls) as calls
from mcp_tool_days
group by 1 order by 2;
```

Calls per day per tool (add `and principal_type = 'agent'` for API-key agents only):

```sql
select day, tool, sum(calls) as calls, count(distinct organization_id) as organizations
from mcp_tool_days
group by 1, 2 order by 1 desc, 2;
```

Sign-ups, verified sign-ups and activated sign-ups (the person created an organization that has had a call) by source:

```sql
select coalesce(u.signup_source, '(none)') as source,
       count(*) as signups,
       count(*) filter (where u.email_verified) as verified,
       count(*) filter (where exists (
         select 1 from organization_states s
         join mcp_tool_days d on d.organization_id = s.organization_id
         where s.created_by_user_id = u.id)) as activated
from users u
where u.email not like '%@resend.dev'
  and u.email <> 'sh+test@stillshoko.com'
group by 1 order by 2 desc;
```

Links to share carry `?ref=<tag>` (lower case, `[a-z0-9_-]`, at most 64 characters; `utm_source` is the fallback), for example `https://stillshoko.com/?ref=show-hn`. Anything else is dropped. First touch wins: the tag is stored when the account is created and cannot be changed (`update-user` drops it), except that a sign-up which re-claims a never-verified account (third security review R1) replaces it with its own tag, or with none, because nothing of the replaced sign-up is kept. Writes are best effort: an activity-write failure logs `activity counter write failed` and the tool call is unaffected.

## Tests

- `pnpm test` runs every `apps/*/test` and `packages/*/test` file against the `shoko_test` database. Files run one at a time and truncate tables between tests.
- `@shoko/db/testing` gives `setupTestDatabase()` and `fixtures(db)` for users, organizations, members, agents, libraries, groups and grants.
- Better Auth seeds the MCP resource row once per instance: truncate before `createAuth()` in a test, as `oauth-flow.test.ts` does.
- `fixtures().member` inserts a membership directly and skips the organization hooks (no Everyone membership). Use `join()` from `apps/web/test/helpers.ts` when the test needs production behaviour.
- `SHOKO_LIVE_GITHUB=1 pnpm vitest run apps/worker/test/live-github.test.ts` syncs a real repository (default `chalk/chalk`, or `SHOKO_LIVE_GITHUB_REPO`) through the real connector into the in-memory index. It needs `GITHUB_TOKEN` (any token that reads the repository, for example `GITHUB_TOKEN=$(gh auth token)`), which the test hands the engine the way the worker hands a library its installation token: the connector reads nothing without one (D25). It is skipped otherwise. `apps/worker/test/live-github-delta.test.ts` (same flag) syncs `chalk/chalk` at `v5.6.2`, then a delta to `v6.0.0`, and asserts the manifest and index equal a full sync of `v6.0.0` (about 10 requests; `SHOKO_LIVE_GITHUB_FROM` / `_TO` change the tags).
- `SHOKO_LIVE_GITHUB_APP=1 pnpm vitest run apps/worker/test/live-github-app.test.ts` uses the GitHub App's real private key (`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_FILE` in the environment or `.env.local`, never the key itself in a file of the repository): mints an app JWT, reads `GET /app` and the installations, refuses a missing installation, and syncs the smallest repository of the first installation end to end. Skipped otherwise. The GitHub App flow and sync are otherwise tested against recorded responses (`packages/connectors/test/github-app.test.ts`, `github-oauth.test.ts`, `apps/web/test/github-link.test.ts`, `apps/worker/test/github-app-sync.test.ts`).
- Tests export `TEST_DATABASE_URL` themselves when a worktree uses its own test database: vitest does not read `.env.local`.
- `scripts/e2e-stripe-test.sh` proves billing against Stripe test mode: see "Stripe test-mode run" below. Not part of `pnpm test` or CI (it needs a vendor key).
- Drizzle applies a migration only if its journal `when` is later than the last one the database applied, and says nothing about the ones it skips. A local database that ran a branch's migration before the merge reordered the chain (for example `shoko` after `build/security-fixes-3`'s end-to-end run applied `0011_signup_proofs` before `0010_activation` existed in its journal) silently skips the earlier one: drop and re-create it (`DROP DATABASE shoko WITH (FORCE); CREATE DATABASE shoko;` in the local Postgres, then `pnpm db:migrate`), or point `DATABASE_URL` at a fresh database. Production applies them in order.

## Stripe test-mode run

`scripts/e2e-stripe-test.sh` (`pnpm e2e:stripe`) runs the whole paid path against Stripe **test mode** with Shoko in a local stack, and checks Shoko's own state after every step. Run it for any change under `packages/billing`, to the Stripe webhook (`apps/web/app/api/stripe`, `apps/web/lib/stripe-webhook.ts`), to Checkout, the portal or organization deletion (`apps/web/lib/dashboard/billing.ts`, `organization.ts`), or to the worker's usage reporting and non-payment steps; paste its "Result" block into the PR. Live mode is then only for what differs there: the live key's permissions, the live webhook endpoint, Dashboard settings, a real card. Nobody pays to test what this run shows.

```sh
scripts/e2e-stripe-test.sh              # about 10 minutes; exit 0 only if every step passed and Stripe is clean
scripts/e2e-stripe-test.sh --cleanup    # only delete what runs that died left in Stripe (older than two hours)
scripts/e2e-stripe-test.sh --help       # usage; an unknown argument is refused before anything is touched
E2E_KEEP_STACK=1 scripts/e2e-stripe-test.sh   # leave the stack up afterwards to look around
pnpm stack up --stripe                  # just a stack with Stripe test mode and a movable clock
```

Needs `pnpm install`, the local Postgres, a Chromium (`E2E_CHROMIUM` when it is not in `/usr/bin`), and the standing test-mode objects (`pnpm stripe:setup`, once per Stripe account; the run only reads them). It replaces the worktree's stack and stops it at the end.

**The key** is named, never passed. By default it is read from `~/.config/shoko/stripe-test-key` (`$XDG_CONFIG_HOME/shoko/stripe-test-key`): a file, mode 600, holding the test-mode secret key and nothing else, which the owner makes once per machine with an editor. `STRIPE_TEST_KEY_FILE` names another file (one holding only the key, or a dotenv file, from which only `STRIPE_SECRET_KEY` or `STRIPE_SK`, or the variable named by `STRIPE_TEST_KEY_VAR`, is taken), and `STRIPE_TEST_KEY_ENV` names an environment variable holding the key. The repository's `.env` also holds the live keys, so it is opened only when `STRIPE_TEST_KEY_FILE` names it. Only `sk_test_` and `rk_test_` keys are accepted, a variable named as live or production is never read, and the key reaches web and the worker through their environment only, never `.stack.json`, a log or a command line (`apps/mcp/scripts/stripe-test-key.ts`).

**How it works** (`apps/mcp/scripts/stripe-e2e.ts`, `stripe-e2e/harness.ts`, `stack-stripe.ts`, `fake-clock.mjs`):

- *Time.* One Stripe test clock for the lifecycle scenario. Web and the worker of a `--stripe` stack load `fake-clock.mjs`, which adds the milliseconds in `.stack/clock-offset` to `Date`; the run advances Stripe's clock, waits until it is `ready`, then moves the apps to the same time. Stripe goes first, because it refuses a meter event ahead of its own clock.
- *Webhooks.* Stripe cannot reach a local stack and no Stripe CLI is needed: the run lists events of the eight handled types, keeps those of its own customers, and posts them to `/api/stripe/webhook` signed with a secret the stack made up. That is also how it delivers a batch newest first, twice, late, or forged. It asks again until Shoko shows the expected state instead of pausing for a fixed time.
- *Checkout* is Stripe's hosted page, paid in headless Chromium with the card `4242 4242 4242 4242`. A customer follows a test clock only if it was created on it, so for those organizations the run creates the customer the way `startCheckout` does and writes its id to `subscriptions` before clicking Upgrade; scenario 2 lets the product create the customer.
- *Libraries* are rows with a size (`paused`, no source): billing reads sizes, and no source is synced.
- *Cleanup.* Every customer and the test clock carry `shoko_e2e=<run id>` (names and addresses start with `shoko-e2e`) and are deleted at the end, also after a failed step or Ctrl-C; deleting the clock deletes its customers and subscriptions. A run, and `--cleanup`, delete marked leftovers only when they are older than two hours (a killed run), so two runs at once do not delete each other's objects; `--cleanup --all` deletes every marked object at once and ends any run going on, for when you know there is none. Ctrl-C stops the scenarios at the next step or wait, then cleans up. Stripe keeps what it lets nobody delete: events, meter events, and the cancelled subscriptions and invoices of the three deleted customers that were on no clock (scenarios 1 and 2). The run fails if a customer or clock of its own is left or the count of standing objects or webhook endpoints changed.

| Scenario | Steps (each asserts on Shoko) |
|---|---|
| 1. Bank debit, in real time (test clocks do not collect bank debits) | A subscription whose first debit succeeds seconds later: paid plan with nothing more to do. One whose first debit fails: **known failure, issue #43** (Shoko keeps `paid/past_due` for an organization that never paid). The step turns into "unexpected pass" and fails the run once #43 is fixed: remove its `knownIssue` mark then |
| 2. Upgrade from nothing, then delete the organization | The product creates the Stripe customer; Checkout charges $5.00; the success page applies the plan before any webhook; deleting the organization in Settings minutes later cancels the subscription (`invoice_now`) with a final invoice that has no new minimum |
| 3. A subscription's life on a test clock | Checkout with the plan applied by webhooks only; 30 days of usage reported, equal to Stripe's meter; the renewal invoice ($5.00 in advance, 30 GB-days at $0, the rest at $5/30) equal to `usageLineCents`; tier and billing threshold raised; a failed renewal delivered newest first: `past_due` dated by the clock; replayed, concurrent, late and forged webhooks; Manage billing opens the portal; cancel at period end and undo, in both ways Stripe records it; immediate cancellation; subscribing again; unpaid day 6 (syncs), day 8 (suspended), the ending for non-payment (email, hidden libraries), day 30 (deleted); deleting the organization that subscribed again: a final invoice for its month of usage, no new $5, paid |

**What it cannot show**, and who does: Stripe's own webhook delivery and the endpoint's API version, a restricted key's permissions, Dashboard settings (payment methods, "Manage failed payments", which decides when Stripe gives up: the run fails with that name if the test account never ends the unpaid subscription), a real card. These are the `release` agent's and the owner's short checks in live mode (kb/owner-actions.md). The customer portal is opened (Manage billing) but its dialogs, which are Stripe's, are not clicked: the end date they set is set through the API instead, once as `cancel_at` at the period end (what the portal records) and once as `cancel_at_period_end`. The last, partial day of a deleted organization is reported but may miss the `invoice_now` invoice (D18 accepts it), so the final invoice is checked against what Stripe had metered before the deletion. The worker's tick records usage on the day it runs, so the run lets it see every day (one tick after each midnight); it does not sync real sources, so the spending limit stopping a sync is not shown here. Sources for Stripe's behaviour: [research/stripe-test-mode.md](research/stripe-test-mode.md).

## Search and tools

```mermaid
C4Component
  title How a tool call reaches turbopuffer
  Container_Boundary(mcp, "apps/mcp") {
    Component(app, "app.ts", "Hono", "verifies the caller, builds the search service from config")
  }
  Container_Boundary(tools, "packages/mcp-tools") {
    Component(server, "server.ts", "MCP SDK", "registration, rate limit, error mapping, instructions")
    Component(libs, "libraries.ts", "TS", "resolveLibraries: library arg -> ids via @shoko/access")
    Component(t, "tools/*.ts", "TS", "glob, grep, search, read: arguments in, compact text out")
  }
  Container_Boundary(search, "packages/search") {
    Component(svc, "search-service.ts", "TS", "glob, grep, search, read, stats, fan-out")
    Component(idx, "library-index-impl.ts", "TS", "LibraryIndex for the worker")
    Component(chunk, "chunking.ts / text.ts", "TS", "line-aware chunks, normalisation")
    Component(re, "regex.ts / line-matcher.ts", "TS", "pattern translation and size limit, worker-thread pool for RE2 line matching")
    Component(lmw, "line-matcher-worker.ts", "worker thread", "RE2 matching per line, streams matches back")
    Component(emb, "embedders.ts", "TS", "Voyage, Vertex, fake")
  }
  System_Ext(tp, "turbopuffer", "namespace lib_<libraryId>")
  Rel(app, server, "mounts")
  Rel(server, t, "calls")
  Rel(t, libs, "every call")
  Rel(t, svc, "queries with authorised ids")
  Rel(svc, tp, "query / multiQuery")
  Rel(svc, re, "grep")
  Rel(re, lmw, "postMessage; terminate at the deadline")
  Rel(svc, emb, "query vectors")
  Rel(idx, chunk, "chunks")
  Rel(idx, emb, "document vectors")
  Rel(idx, tp, "write")
```

- **Contract.** The worker uses `createLibraryIndexFromConfig(config)` (or `createLibraryIndex`) and the `LibraryIndex` interface in `library-index.ts`. `contentHash` is sha256 of the content string's UTF-8 bytes as given; `decodeDocumentBytes()` helps connectors turn raw bytes into text (returns `null` for binary).
- **Chunks partition documents.** Stored chunks never overlap, so `read` reassembles by concatenation and a grep hit is reported once. Overlap (title, path, tail of the previous chunk) goes only into the text that is embedded. A line longer than 2,000 characters is cut into pieces that each report that line.
- **Line numbers** are 1-based over the normalised text (BOM dropped, CRLF and CR to LF, lone surrogates to U+FFFD).
- **Replacing a document** writes chunk ids `<sha256(sourceId)[0:32]>:<n>` and, in the same request, deletes `doc_id = X AND chunk >= n`. Safe in any order; see the header of `library-index-impl.ts`.
- **grep** sends `(?m)` + pattern to turbopuffer, then re-runs the pattern per line with RE2 (`re2js`, a pure-JavaScript port: linear time, no native code, bundles as is) in a shared pool of worker threads (`line-matcher.ts`; security reviews M1, N4 and F3). Linear is not cheap (time is about program size times line length), so: `compileGrepPattern` refuses patterns whose RE2 program exceeds 2,500 instructions (`MAX_PROGRAM_SIZE`, estimated before compiling); lines are matched in their first 2,000 characters (`grepLineChars`, the chunker's own cut); one grep call has ONE budget of 1.5 s of worker time (`regexTimeoutMs`) across all its libraries (`grepLibraries`), charged for the time its matching actually runs, not for waiting, and a call's libraries run one at a time so the budget is exact. The pool has `availableParallelism() - 1` workers (1 to 4; libuv honours the container's CPU quota) and a queue per organization (the principal's, never a tool argument): the dispatcher takes turns between organizations with work, one 50 ms time slice each (a job stops between lines at the end of its slice and resumes later), so a trivial grep waits about one slice per other busy organization instead of behind whole slow jobs. Limits, all in memory per instance (`LINE_MATCHER_DEFAULTS`): a job that has waited 4 s in all for a worker is answered with what it found and a "server was busy" note (a tool error if nothing was found); at most 12 unfinished jobs per organization (2 greps x 6 libraries) and 256 in all, past which the agent gets `GrepBusyError` ("retry in a few seconds"); each organization may use 30 s of worker time per sliding minute, past which its new grep calls get `GrepQuotaError` ("Retry in N s"). When the budget runs out a worker stops between lines, or is terminated and replaced if it is inside one; matches stream back per chunk, so the tool returns what was found with a "Matching stopped at the 1.5 s matching time limit" note (a tool error if nothing was found). The grep tool caps its printed matches at 256 KB. The worker is `line-matcher-worker.ts`: run as TypeScript source under tsx and vitest, and as `dist/line-matcher-worker.mjs` next to the bundle in apps/mcp (a second esbuild entry in its `build` script; the image copies `dist/`). `apps/mcp/scripts/grep-probe.ts` checks the pool in a built image (see its header). `compileGrepPattern` emits one string that RE2 and turbopuffer's Rust engine both read (`\x{...}`, `\p{Greek}`), and rejects look-around, backreferences, `\A`/`\z`, nested classes and mid-pattern flags with a message for the agent.
- **Glob semantics are turbopuffer's:** `*` crosses `/` (so `*.md` is recursive), `**/` also matches zero directories.
- **Tests.** `@shoko/search/testing` has an in-memory turbopuffer that enforces the schema rules (glob/regex/filterable). The live suite is `SHOKO_LIVE_TESTS=1 pnpm vitest run packages/search/test/live.test.ts` with `TURBOPUFFER_API_KEY` and `VOYAGE_API_KEY` in the environment; it uses `dev_lib_test-*` namespaces and deletes them. Namespaces are `<prefix><libraryId>`: `lib_` in production only; every other environment defaults to `dev_lib_` (`TURBOPUFFER_NAMESPACE_PREFIX`, I5) and the config refuses `lib_` outside production. `pnpm --filter @shoko/mcp e2e:live` also exercises the tools when `TURBOPUFFER_API_KEY` is set. `E2E_PASS=fake scripts/e2e-local.sh` runs the whole system locally with a local fake turbopuffer (`apps/mcp/scripts/fake-turbopuffer.ts`; only public GitHub is contacted), and `E2E_LIVE=1 E2E_PASS=fake|voyage` against a real (development) turbopuffer account. It reads email verification links from the web app's console email fallback (development only), so it runs the web app with `next dev`. It runs (sign-up, dashboard operations, worker, GitHub, turbopuffer, MCP over OAuth and an API key, re-sync, deletion); see the header of the script.
- **Errors.** Throw `SearchError` (or a subclass) for anything the agent should read; the tool layer returns its message. Any other error is logged through `onToolError` and the agent sees a generic tool error.
- **Rate limit.** `createTokenBucket` (60 burst, 1/s per principal) plus a per-organization bucket (300 burst, 5/s across all its people and agents) and at most 2 concurrent greps per organization (`createConcurrencyLimiter`; a third gets a tool error asking to retry). All in memory: each instance has its own, so the effective limits are up to 3x with 3 instances.

## What a sync may do

One rule set for full syncs and deltas (`loadOrgLimits` in `@shoko/billing`, enforced by the engine; tested row by row in `apps/worker/test/plan-rules.test.ts`). The free allowance (100 MB, 3 libraries, decimal units) belongs to the person who created the organization and is shared by every free organization they created; paid organizations have none.

The cap is enforced per batch under a transaction-scoped advisory lock on the pool (the free allowance's owner, or the paid organization): the engine re-reads `loadOrgLimits` (which also turns the spending limit into bytes), cuts the batch to what fits and reserves the growth on its library's `stored_bytes` before the lock goes, so libraries of one pool syncing at once cannot overshoot together (second security review N10). Under a cap, documents already indexed are fetched first; new ones are no longer fetched once the run left one out or no room is left (only requests already in flight complete).

| Plan state | Syncs? | New and grown documents | Deletions, same-size and shrinking changes | Library ends | Queue, frequency, Sync now |
|---|---|---|---|---|---|
| Free, within the allowance | yes, in slices of at most 3 minutes or 25 MB fetched | indexed; each batch first takes bytes from the person's daily allowance, then the global daily free budget | applied | `ready` | `sync-jobs-free`, daily, Sync now once an hour; 10 libraries added per person per UTC day |
| Free, allowance full (also after a cancel left more than 100 MB) | yes | only what fits; new documents are not downloaded once one did not fit | applied (a delta applies reported deletions first, so their room is usable at once) | `limit_reached` | same |
| Free, 4th or later library of the allowance (oldest first) | no | none | none | `error`, "includes 3 libraries" | same |
| Free, the person's daily allowance used up (`FREE_PERSON_DAILY_EMBED_BYTES`, 150 MB a UTC day across their free organizations; the person is the creator's address identity, `freeOwnerOf` (F4); deleted libraries' and accounts' bytes still count) | pauses before embedding | none until 00:00 UTC | a delta's already-applied deletions stay; a full sync applies none | `error`, "the free plan indexes up to 150 MB of text a day per person", next sync after midnight | same |
| Free, daily free budget used up (`FREE_DAILY_EMBED_BYTES`, all free accounts; 25 MB reserved for accounts at least 24 h old and at most 5 MB into their day; one address identity alone cannot use it up, seven distinct ones with day-old accounts can; one warning logged a day when it runs out) | pauses before embedding | none until 00:00 UTC | a delta's already-applied deletions stay; a full sync applies none | `error`, "paused until 00:00 UTC", next sync after midnight | same |
| Cancelled (period over) | as free | as free | as free | as free | as free |
| Paid | yes | indexed | applied | `ready` | `sync-jobs`, its frequency (deltas between one full sync a day), Sync now every 5 minutes |
| Paid, spending limit reached (projected period bill; the limit in force is the owner's, at most $50 until one usage invoice is paid and $500 until three, N7) | yes | only what fits | applied | `limit_reached`, points to Billing | same |
| Paid, payment failed, within 7 days | yes | indexed | applied | `ready` | same |
| Paid, payment failed for more than 7 days | no | none | none | `error`, "Payment failed" | same |
| Ended for non-payment, library over the free allowance, 14 days after the failed payment (N7) | no; not searchable; deleted by the tick at 30 days | none | none | `error`, "payment failed" | as free |

Billing: hourly libraries count at least 10 MB and every-5-minutes libraries at least 20 MB (`MIN_BILLABLE_BYTES`); daily ones count their size. Sync now on a `limit_reached` library is a full sync (it offers the left-out documents again).

## Adding a connector

1. Add the source type to the `source_type` enum (migration) and to `SourceType` in `@shoko/connectors`.
2. Describe the form in `packages/connectors/src/sources.ts`. Keys and types there are a contract with the dashboard.
3. Write `packages/connectors/src/<source>.ts` with a `create<Source>Connector(options)` factory and register it in `registry.ts`. Use `HttpClient` from `http.ts` for every request: it retries 429 and 5xx, honours `Retry-After`, spaces requests (`minIntervalMs`), follows no redirect unless you allow its host, and never logs. A user-supplied host must pass an allow-pattern first (see `site-url.ts`).
4. Rules every connector follows:
   - `validate` throws `ConnectorError` with a message a non-engineer can act on (which token, where to get it, which key is unknown).
   - `list(ctx, cursor)` returns one page and an opaque cursor. It must be deterministic for a given cursor, because the engine re-requests the same page when a slice resumes. Return every document, including ones over the per-file cap (set `bytes`); the engine skips and counts them.
   - `sourceId` is stable for the life of the document (an id, not a title). `path` is unique within the library and glob-friendly (`pathSegment()`). `version` is the cheapest change signal the listing has (blob sha, `updatedAt`, version number); equal version and path means no fetch.
   - `fetch` returns null for a document that is gone or turns out unindexable. Implement `fetchMany` when the source can return many documents in one request.
   - `listChanges(ctx, since, cursor)` (D14a, optional but every launch connector has it) returns one page of a delta: `upserts` (refs exactly as `list` would return them), `deletes` (source ids gone, archived, trashed or moved out of scope; unknown ids are ignored), `cursor` (next page, null on the last), `deltaCursor` (optional, where the next delta starts) and `complete` (true only when every removal since `since` is in `deletes`). `since.lastSyncStartedAt` is the start of the last successful sync by the worker's clock; time-based connectors start `DELTA_OVERLAP_MS` (10 minutes) earlier, so clock skew, minute-rounded timestamps and lagging search indexes cannot lose a change. Reporting an unchanged document again is harmless (version equal, no fetch). `since.cursor` is the last `deltaCursor` reported by `list` or `listChanges` in that successful sync. Return `{ unavailable: reason }` on the first page when the delta cannot be computed; the engine then runs a full sync if none ran in the last 24 hours, otherwise postpones the run. An empty delta should cost one or two requests.
5. Test against recorded HTTP with `mockFetch` from `packages/connectors/test/helpers.ts`: pagination, rate limiting, error messages, conversion, and the delta (empty, paged, overlap, removals, unavailable).

### What a delta catches (D14a)

Verified against the official API references on 2026-11-22 (URLs in `research/connectors.md`, "Verified for deltas"). The daily full sync catches everything in the last column.

| Source     | Delta request (empty delta)                                                                                                     | Caught by a delta                                                                                                               | Only the daily full sync                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub     | `app/installations/{id}` and a token mint (D24); then `commits/{branch}` with the stored ETag (1, free on 304); then old and new recursive trees, or `compare` when a tree is truncated | Every change: additions, edits, deletions, renames (delete + add), force pushes. Deltas are complete.                           | Nothing, except when the delta is unavailable: old tree gone and compare unusable (rewritten history or 300+ files), or the remembered default branch renamed. |
| Linear     | one GraphQL request for issues, projects and documents, `updatedAt >= since`, `includeArchived`, `orderBy: updatedAt` (1)       | New and edited items; archived and trashed (deleted) issues by `archivedAt`; projects and documents if archiving moves `updatedAt`; issues moved to a team outside the library | Permanent deletion (after Linear's 30-day trash), lost access, projects or documents moved out of the selected teams, archived projects/documents if `updatedAt` did not move |
| Jira       | `myself` (time zone) + `search/jql` with `updated >= "<local time>"` across all projects (2)                                    | New and edited issues (any field, comment); issues moved between projects, or out of the selected projects                      | Deleted issues, lost permission (no API reports either to an API token)                                                                                        |
| Confluence | v2 `pages?space-id=…&status=current,archived,trashed&sort=-modified-date` until older than the cutoff (1)                       | New and edited pages; archived and trashed pages when that counts as a modification                                             | Permanent deletion, restrictions, moves to an unselected space, trash/archive that did not count as a modification, path changes of children of a renamed or moved page |
| Notion     | `search` sorted by `last_edited_time` descending until older than the cutoff, then the same with `in_trash` (2)                 | New and edited pages and database rows; archived pages; pages moved to the trash                                               | Pages unshared from the integration, permanent deletion, edits that do not move a page's `last_edited_time`, path changes of children of a renamed or moved page |

## How a sync runs

```mermaid
sequenceDiagram
  participant Q as Cloud Tasks (or direct call locally)
  participant W as worker POST /sync
  participant D as Postgres
  participant C as Connector
  participant I as LibraryIndex
  Q->>W: {libraryId, syncRunId?, slice?}
  W->>D: take the lease (locked_until + lock_token), unless deletion_requested_at is set
  W->>D: find or create the run, drop the delivery if that slice already ran
  W->>D: first slice: decide full or delta (sync_runs.kind)
  loop pages until the slice budget is used
    alt full
      W->>C: list(cursor)
    else delta
      W->>C: listChanges(since, cursor)
      W->>D: renew the lease if still ours and not being deleted
      W->>I: deleteDocuments(reported removals)
    end
    W->>D: diff the page against documents (source_version, path, title, url)
    W->>C: fetchMany / fetch what changed (indexed documents first under a cap)
    W->>D: storage lock on the pool, re-read limits, reserve the batch's growth
    W->>D: renew the lease if still ours and not being deleted
    W->>I: upsertDocuments (batches of 32 docs or 4 MB)
    W->>D: upsert manifest rows (last_seen_run_id = run), renew the lease
  end
  alt listing complete
    W->>I: full only: deleteDocuments(rows not seen by this run)
    W->>D: run succeeded, library ready, totals, next_sync_at, delta_state (+ last_full_sync_at)
  else budget used
    W->>D: save cursor, release lease
    W->>Q: enqueue slice n+1
  end
```

- **Full or delta (D14a, `apps/worker/src/sync/kind.ts`).** Decided once per run by its first slice and recorded in `sync_runs.kind`. Full when, in order: the request has `full: true`; `libraries.last_full_sync_at` is null (never fully synced, or `requestFullResync()` cleared it); it is `FULL_SYNC_INTERVAL_MS` (24 h) old; the trigger is `initial`; Sync now on a `limit_reached` library (so what the cap left out is offered again); the `fingerprint` (source type, settings, sha256 of the token ciphertext) differs from the one in `libraries.delta_state`; `delta_state` is missing or unreadable; the connector has no `listChanges`. Otherwise a delta from `delta_state` (`{ v, since, cursor, fingerprint }`). If the connector answers `unavailable`, or has no delta, a full sync runs only if none started in the last 24 hours; otherwise the run ends `cancelled` with outcome `postponed` and `next_sync_at` at that point. Manual Sync now is a delta when one is possible. `delta_state` and `last_full_sync_at` change only when a run succeeds, so after a failed or abandoned run the next delta starts from the last good one and redoes its work idempotently. Daily libraries (all free ones) are always full in practice: their runs are 24 hours apart.
- **Delta pages** apply reported removals first (which frees room under the storage cap), then diff the upserts like a listing page. A document a delta reports changed that can no longer be indexed (too big, blank, gone, invalid) is removed at once, as the full sync's deletion step would. A delta has no "listed nothing" guard and no deletion of unseen rows. Documents the cap left out are offered again by the next full sync or when they change again.
- **Scheduling.** The tick creates the `queued` run itself and enqueues `{ syncRunId, slice: 1 }`. While that run waits or runs, the tick's NOT EXISTS skips the library, so a slow queue cannot stack syncs; a duplicate delivery is dropped as a finished slice; a lost task is resumed by the stalled-run reaper.
- The slice budget is `SYNC_SLICE_SECONDS` (default 900), under the worker's 20-minute request timeout. The lease lasts the budget plus 5 minutes.
- **Free slices** (second security review N3) end after `FREE_SLICE_MS` (3 minutes) or `FREE_SLICE_FETCH_BYTES` (25 MB of fetched text), whichever comes first, at the next batch or page boundary, and enqueue their continuation to `TASKS_QUEUE_FREE` (one dispatch at a time). Cloud Tasks dispatches roughly in schedule-time order, so the continuation goes behind the free syncs already waiting; that ordering is best effort, not guaranteed. What is guaranteed: one free slice holds the free slot for at most about 3 minutes plus the batch in flight (at most 4 MB, plus up to 2 minutes waiting on the embedding rate limit).
- **The lease has an owner** (N2, I-5): taking it writes `locked_until` and a random `lock_token`. Every write a slice makes to its library row, and the lease renewal that runs after each page and batch and right before every `LibraryIndex` write (one indexed `UPDATE ... RETURNING`), is conditional on the token, the `locked_until` it set, and `deletion_requested_at IS NULL`. A slice that finds the lease taken stops with outcome `locked` and writes nothing more; one whose library is being deleted cancels its run, releases the lease and returns `gone`. Status, totals and schedule are never written once a deletion was requested, so a sync cannot undo one.
- A resumed slice re-lists the page it stopped in; documents already handled by the run compare equal and are skipped. The run's counters stay exact: a document counts as seen when its manifest row first gets this run's `last_seen_run_id`, and one skipped without a manifest update (too big, blank, gone, invalid, over the storage cap) is remembered in the cursor's `pageSkipped` until its page completes, so it is neither fetched nor counted again.
- Outcomes: `succeeded`, `continued`, `failed` (with a user-facing `libraries.last_error`), `duplicate` (that slice or run already finished), `locked` (another slice holds the lease: 409 for a continuation so Cloud Tasks retries, 200 for a fresh request), `gone`. Unexpected errors (database, index) return 500, keep the run, and fail it after 5 in a row.
- Caps: see "What a sync may do" below. At a cap a sync does not stop: new documents and growing updates that do not fit are skipped (no manifest row, or the old row with its old `source_version`, so a later sync fetches them again), shrinking and same-size updates and deletions are applied, the run succeeds and the library ends `limit_reached` with the count in `last_error`. `limit_reached` libraries are searchable and scheduled like `ready` ones.
- If a complete listing returns nothing while the index has documents, the run fails instead of deleting everything.
- `POST /internal/tick` (Cloud Scheduler, every 5 minutes) enqueues due libraries (free plans at daily frequency), resumes runs whose task was lost, fails runs stuck for 6 hours, and writes today's `usage_days` row per organization (peak stored bytes and weighted GB-days; ingested bytes are added during sync).
- **Being deleted** is `libraries.deletion_requested_at` (N2), written only by the dashboard's library deletion, organization and account deletion, and the tick (libraries of an organization being deleted); `status` is set to `deleting` alongside for display, and the dashboard shows `deleting` whenever the marker is set. Every reader keys on the marker: `@shoko/access` (so MCP `list_libraries` and every tool), dashboard lists and counts, billing and storage sums, the free pool ("oldest 3 libraries"), the tick's scheduling and the worker's deletion.
- `POST /internal/delete-library` takes the lease with its own token, deletes the namespace, checks with `LibraryIndex.libraryExists` that it is gone (a write already in flight could re-create it) and deletes it again, up to 3 times; then the library row (documents, runs and grants cascade), then the organization if its deletion was requested and this was its last library. If the namespace keeps coming back it releases the lease and answers `retry` (503), leaving the row for the tick. It only acts on a library whose `deletion_requested_at` is set (`not_marked` otherwise); a library id with no row anywhere still gets its namespace (`<prefix><libraryId>`) deleted (outcome `gone`).
- **Deleting an organization** (dashboard, or account deletion for an organization the user is alone in) sets `organization_states.deletion_requested_at` and, in one transaction, sets every library's `deletion_requested_at` (and status `deleting`) and removes members, invitations, OAuth consents and tokens, disables agents and revokes their keys: the organization is gone for sign-in, the dashboard, MCP and `@shoko/access` at once. The row itself stays until the worker has deleted the last namespace (`finishOrganizationDeletion`); the tick retries both. Better Auth's `POST /organization/delete` is disabled. `pnpm --filter @shoko/worker orphans` lists namespaces named exactly `<prefix><uuid>` (lowercase canonical UUID, I-6) that no library row owns; `--apply` deletes them. Any other name under the prefix is listed as skipped and never deleted.
- The worker's `LibraryIndex` is `createLibraryIndexFromConfig(config, { specFor })` (apps/worker/src/library-index.ts): each write embeds with the model recorded on the library row (D13). Without `TURBOPUFFER_API_KEY`, development and tests use an in-memory index and production answers 503 to `/sync`.
- **Embedding model per library.** At the first index the engine stamps the library with the model actually used (clearing the namespace first). An indexed library whose model this deployment cannot produce fails its sync with a clear message; semantic search reports that it could not search that library (`Use mode keyword or grep`) and hybrid falls back to keyword with a note.
- **Rate-limited embeddings.** `VOYAGE_REQUESTS_PER_MINUTE` / `VOYAGE_TOKENS_PER_MINUTE` turn on a client-side window in the worker; a 429 waits its full `Retry-After` within a 120 s budget per batch. Upsert batches are then sized to about a minute of tokens. `EmbeddingRateLimitedError` ends the slice and the next one is scheduled after the wait (`SyncJob.notBefore`, Cloud Tasks `scheduleTime`). A single document that cannot be embedded within the budget is deferred and the run ends `failed`, never `ready`.
- **Bad documents** (empty or >4000-byte path or source id) are skipped and counted; source ids are deduped within an upsert (last wins). The manifest's `content_hash` and `bytes` are the index's own results (sha256 and length of the content's UTF-8 bytes as given).
- **Deletions** the worker refused (a slice held the lease, or the namespace kept reappearing) are re-sent by the tick on every tick from 10 minutes after `deletion_requested_at`; a slice notices the marker before its next index write and releases the lease at once.
- **There are no public GitHub libraries** (D25). The I-9 check (a public library re-reading the repository's visibility) went with them: a repository is read only through an installation that covers it. A `github` library without an installation (added by URL or with a pasted token earlier; migration 0014) fails every sync with `LEGACY_GITHUB_LIBRARY` and makes no request.
- **GitHub through the app** (D24, `apps/worker/src/github-access.ts`): `SyncDeps.resolveAccess` runs at the start of every slice. For a `github` library it reads the `github_installations` link of the library's organization, checks the installation on GitHub (`libraryAccess` in `@shoko/connectors`: exists, this app, not suspended) and mints a token for `repository_ids: [github_repository_id]` with contents and metadata read; the connector gets it as `ctx.credential` and the repository's current `owner/name` as `config.repo`. A refusal is a `ConnectorError` (the run fails with its message) and is recorded on the link (`removed_at`, `suspended_at`). The branch is the repository's default branch, read at every full sync (no `ref` is stored for libraries added since D25). Other sources: null, and the engine decrypts the stored token.
