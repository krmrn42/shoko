# Shoko connector research (GitHub, Confluence, Jira, Notion, Linear)

Researched 2026-11-21. Legend: **[docs: URL]** = read from official docs this session. **[inferred]** = my judgement or prior knowledge, not re-verified; verify before building. **[community]** = non-official source (forum/KB).
Several Atlassian and GitHub reference pages are JS-rendered and returned truncated text to my fetcher, so some endpoint details (Confluence v2 params, Jira search params, GitHub compare limits) are [inferred] and listed in Open risks.

## 0. Summary matrix

| | GitHub | Confluence Cloud | Jira Cloud | Notion | Linear |
|---|---|---|---|---|---|
| Paste-token option | Fine-grained PAT (Contents: read), single owner | Atlassian API token + email + site URL | Same Atlassian API token | Internal integration secret (workspace owner) or user PAT | Personal API key |
| Paste-token effort for non-engineer | High (6-8 clicks, repo picker, owner-scoped, org approval) | Medium (4 clicks + needs email and site URL) | Same as Confluence (one token covers both) | Medium-high (create integration, then share each page with it) | Low-medium (3-4 clicks; may be disabled by admin) |
| Proper OAuth | GitHub App (manifest flow, no review) | OAuth 2.0 3LO, console-only, review for "unreviewed" warning | same app as Confluence | Public integration, no review needed | OAuth2 app, console-only |
| Webhooks without OAuth/App | Repo webhooks need admin on repo | Admin-only UI webhooks [inferred] | Admin UI webhooks | Per-connection UI only | Workspace admin can create |
| Incremental primitive | Commit SHA / tree SHA compare, ETag | CQL `lastModified` (v1 search) | JQL `updated >=` | search sorted by `last_edited_time` desc | `updatedAt` filter / `orderBy: updatedAt` |
| Deletion detection | Tree diff | Full id listing diff | Full id listing diff | Search `in_trash`, id diff | `includeArchived` + id diff, webhook `remove` |
| Rate limit headline | 60/h anon, 5000/h token | API token exempt from new points model | same | ~3 rps per connection | 2500 req/h API key, 5000/h OAuth |

---

## 1. GitHub

### 1.1 Auth

**(a) Pasted token.**
- Fine-grained PAT: one resource owner per token (a user or one org); org may hold it `pending` until an admin approves and until then only public repos are readable; expiration configurable, org policy can force a maximum; needs repository permission **Contents: read**; write implies read. [docs: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens]
- Classic PAT: `repo` scope grants every repo the user can reach (over-broad, scary for customers). Same page.
- Honest UX: for a non-engineer this is the worst of the five (name, expiry, owner, repository picker, permissions list). Only worthwhile for private repos before the GitHub App ships. [inferred]

**(b) GitHub App (recommended proper path).**
- Public apps can be installed by any account; no GitHub review is required (docs only say others "can also install it"; I found no review gate) [docs: https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/about-creating-github-apps]. Marketplace listing is optional and separate [inferred].
- Permissions are fine-grained and per-repo selectable at install. Contents (read) covers `/contents`, `/git/trees`, `/tarball`, `/commits`, `/compare` [docs: https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps]. Issues (read) and Pull requests (read) cover those endpoints; Metadata read is implicit for apps [inferred].
- Tokens: installation access token expires after 1 hour [docs: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app]. You mint it from a JWT signed with the app private key, so Shoko needs no per-customer stored secret, only the installation id. User-to-server tokens: 8h, refresh token 6 months [docs: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens]. We only need installation tokens for ingestion.
- Webhooks: apps come with built-in webhooks; need a public HTTPS URL; GitHub generates the secret in the manifest flow [docs: manifest page below]. Push events give changes without polling.
- **Manifest flow** [docs: https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest]: POST a JSON manifest to `https://github.com/settings/apps/new` (or org equivalent); the human must still review the name and click **Create GitHub App** (user confirmation is mandatory), then GitHub redirects to `redirect_url` with a code, which your server exchanges via `POST /app-manifests/{code}/conversions` within one hour (rate limited) to get app id, PEM private key and webhook secret. Manifest fields include `url`, `hook_attributes`, `redirect_url`, `callback_urls` (up to 10), `setup_url`, `public`, `default_events`, `default_permissions`.
- Implication: **registering Shoko's own App is a one-time owner task of ~5 minutes by hand or via manifest; it cannot be fully automated by API/CLI.** The manifest flow is mainly useful for generating per-tenant apps (not wanted) or for reproducible dev/staging apps.

### 1.2 Full sync
- Preferred for whole repo: `GET /repos/{owner}/{repo}/tarball/{ref}` returns a 302 to a short-lived URL (private-repo link expires after 5 minutes); follow redirects and stream-extract in memory/tmp [docs: https://docs.github.com/en/rest/repos/contents]. One request instead of N; good for Cloud Run (stream, do not buffer). Filter by extension/size while streaming; skip binaries.
- Alternative for selective sync: `GET /git/trees/{sha}?recursive=1` — capped at 100,000 entries / 7 MB, `truncated: true` means walk sub-trees non-recursively [docs: https://docs.github.com/en/rest/git/trees]. Then blobs via contents API: <=1 MB fully supported; 1-100 MB only raw/object media types; >100 MB unsupported [docs: contents page]. Use `Accept: application/vnd.github.raw+json`.
- Issues/PRs/discussions are optional later libraries; keep MVP to files + READMEs/docs.
- Markdown: files already text. Treat `.md/.mdx/.rst/.txt` and source code as-is; fence code files as markdown by extension if you want uniform shape [inferred].

### 1.3 Incremental
- Store `commit_sha` (default branch HEAD) per library. Cheap check: `GET /repos/{o}/{r}/commits/{branch}` (or conditional request with ETag; 304 handling reportedly does not consume primary quota, not verified here [inferred]).
- Diff: tree SHAs; compare old and new recursive trees by blob SHA; added/changed/removed falls out, including deletions and renames. This is more robust than `compare` (which paginates and has file-count caps I could not verify [inferred]).
- Webhooks: GitHub App `push` event; for PAT/public mode, poll (e.g. hourly).

### 1.4 Limits and traps
- Rate: 60/h unauthenticated per IP; 5,000/h for PAT/user tokens; installation tokens 5,000/h minimum, +50/h per repo and per user above 20, up to 12,500/h; secondary: 100 concurrent, 900 points/min per endpoint (GET = 1 point), 90 s CPU per 60 s [docs: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api].
- Tarball approach is 1-2 requests per repo, so quotas are rarely the issue.
- Traps: huge/monorepo trees, vendored dirs (`node_modules`, `dist`, lockfiles, minified), LFS pointers (you get pointer text, not content), submodules (no content), binaries, generated files. Apply default ignore list plus per-file cap (e.g. 1 MB) and per-library byte budget. [inferred]

### 1.5 Naming and metadata
- `owner/repo/path/to/file.ext` (doc id = `repo-id:blob-path`; stable id by path, content hash = blob sha). Title = file path basename or first H1. URL = `https://github.com/{o}/{r}/blob/{sha-or-branch}/{path}`. Updated-at: blob has no timestamp; use the commit date of the sync commit or last commit touching the file (expensive; use sync commit date) [inferred]. Keep: sha, branch, language, size.

### 1.6 Public repos, no auth
- Unauthenticated REST is 60 requests/hour per IP [docs: rate-limit page above]. Since Shoko runs from shared Cloud Run egress IPs, the 60/h pool is shared across all users, so it will exhaust fast. Fine-grained PATs and apps always read public repos [docs: PAT page].
- Tarball path is cheap in requests (resolve ref: 1 call; tarball: 1 call), and `codeload.github.com` downloads are generally not subject to API rate limits [inferred; verify]. So the "paste a public URL" demo could work with ~2 API calls per repo; but protect with a Shoko-owned token (5,000/h) for all public-repo calls and a per-IP/user throttle. Recommended: use a Shoko-owned read-only token (fine-grained PAT, public repos only, no permissions) for anonymous "try it".

---

## 2. Confluence Cloud

### 2.1 Auth
**(a) API token.** Created at id.atlassian.com/manage-profile/security/api-tokens: Create API token, name, expiry (1-365 days, default 1 year), copy once. Used as Basic auth with the account email as username. Unscoped tokens call `https://{site}.atlassian.net`; **scoped** tokens must call `https://api.atlassian.com/ex/confluence/{cloudId}` (and `/ex/jira/{cloudId}`). Tokens carry the creating user's permissions. [docs: https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/] User needs three values: site URL, email, token. Non-engineer rating: medium; tokens are tied to a person (breaks when they leave) and they must paste an email. No plan restrictions found.
Traffic with API tokens is exempt from the new points-based quota (still has burst limits) [docs: https://developer.atlassian.com/cloud/jira/platform/rate-limiting/].

**(b) OAuth 2.0 (3LO).** Registered by hand in developer.atlassian.com console (no API to create apps) [inferred]. New apps are private by default; enable sharing in Distribution and give users the authorization URL; users see a warning that Atlassian has not reviewed the app until approved via the Marketplace listing steps (no informative listing needed) [docs: https://developer.atlassian.com/cloud/oauth/getting-started/managing-oauth-apps/]. Refresh tokens are rotating, single-use, 30-day expiry [community, older: https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/ ; verify in the "refresh token flow" doc]. Needs HTTPS callback URL, scopes (e.g. `read:page:confluence`, `read:space:confluence`, `offline_access`). Webhooks for OAuth apps are available via REST but are quota-limited and need renewal (see Jira) [inferred for Confluence].

### 2.2 Full sync
- Spaces: `GET /wiki/api/v2/spaces` (cursor pagination). Pages: `GET /wiki/api/v2/spaces/{id}/pages` or `/pages?space-id=`; body requires `body-format` (without it the body is empty) with `storage` and `atlas_doc_format` (and `view` on single get) [community: https://community.developer.atlassian.com/t/get-body-of-a-page-through-api-v2/67966]. Cursor pagination via `limit` + `cursor`, next URL in `Link` header / `_links.next` [docs: https://developer.atlassian.com/cloud/confluence/rest/v2/intro/].
- Hierarchy: v2 pages have `parentId`; build path from the tree (`/pages/{id}/ancestors` or `/spaces/{id}/pages?depth=root` + children) [inferred].
- Clean text: ask for `atlas_doc_format` (ADF JSON) and convert to markdown yourself (e.g. a TS ADF-to-markdown walker), or `storage` (XHTML + macros) and convert with a HTML-to-markdown lib; ADF is cleaner. Macros (expand, includes, Jira macro) lose content; accept. [inferred]
- Attachments: separate endpoint; skip in MVP (or index only filename/link).

### 2.3 Incremental
- CQL search lives only in v1: `GET /wiki/rest/api/search?cql=lastModified >= "2026-11-01 10:00" and type=page`; community sources (2026) say v1 search remains the only CQL option with no v2 replacement planned [community: https://community.developer.atlassian.com/t/rest-api-v2-cql-and-expand/68601 and activepieces 2026 guide]. Atlassian is deprecating individual v1 endpoints, so keep this call isolated behind an adapter.
- Fallback robust approach: v2 pages list sorted by modified date (sort values to verify) and stop at the watermark [inferred]. Version number on each page (`version.number`, `version.createdAt`) gives change detection.
- Deletions: CQL won't tell you; do a periodic id-only listing diff (trashed/archived appear in status filter) [inferred].
- Webhooks: need OAuth app/Connect/Forge or admin; skip for MVP.

### 2.4 Limits
- API-token traffic keeps old burst limits; OAuth/Forge/Connect apps are under the points model from 2026-03-02: 65,000 points/hour global pool shared across ALL tenants by default (!), per-tenant pool only after Atlassian review; 429 with `Retry-After` and `RateLimit-Reason` [docs: https://developer.atlassian.com/cloud/jira/platform/rate-limiting/]. **This makes a multi-tenant OAuth app on the global pool a real throughput risk**, and token-paste actually gets better treatment.
- Traps: huge pages (tables, macros), pagination depth, embedded images/attachments, page versions/drafts.

### 2.5 Naming
`SPACEKEY/Parent/Child.md` built from slugged titles (collisions: append page id, e.g. `Child~12345.md`; titles can contain `/`, escape it). Doc id = page id. URL = `_links.base + _links.webui`. Keep: spaceKey, version, authorId, labels, parentId, createdAt, updatedAt (`version.createdAt`). [inferred]

---

## 3. Jira Cloud

### 3.1 Auth
Same API token as Confluence (one token covers both products, if unscoped) and same OAuth 3LO app (add Jira scopes like `read:jira-work`). Scoped tokens use `https://api.atlassian.com/ex/jira/{cloudId}` [docs: support page above]. Dynamic webhooks via `POST /rest/api/3/webhook` for OAuth/Connect apps: expire after 30 days unless refreshed, max 5 per app per user per tenant for OAuth; admin UI webhooks do not expire (not stated; inferred) [docs: https://developer.atlassian.com/cloud/jira/platform/webhooks/].

### 3.2 Full sync
- Projects: `GET /rest/api/3/project/search` (offset paging).
- Issues: **`/rest/api/3/search/jql`** (GET or POST), token-based `nextPageToken` pagination. The old `/rest/api/3/search` and `/rest/api/2/search` were removed (410 Gone reported) [community/KB: https://confluence.atlassian.com/display/JIRAKB/Run+JQL+search+query+using+Jira+Cloud+REST+API]. New endpoint no longer returns total; unbounded JQL (no restriction) is rejected [inferred; verify]. Always bound with `project = X` and `ORDER BY updated`. Request `fields=summary,description,comment,updated,status,...`; comments beyond the embedded set (first 20 per issue, verified 2026-11-22 from RFC-61) need `/issue/{key}/comment` paging.
- Body format: v3 returns ADF for description/comments; v2 returns wiki markup or rendered via `expand=renderedFields` (HTML). Convert ADF to markdown. [inferred]
- Upcoming: JQL validation behaviour change 2026-10-08 for custom functions; JQL on voter/watcher/creator entity properties deprecated 2026-11-16 [docs: https://developer.atlassian.com/cloud/jira/platform/changelog/]. Not relevant to our queries.

### 3.3 Incremental
JQL `project = X AND updated >= "yyyy/MM/dd HH:mm" ORDER BY updated ASC`; JQL time precision is minutes and in the user's timezone, so overlap the watermark by a few minutes and dedupe by (key, updated) [inferred]. Deletions: periodic key listing diff; also moved issues change keys. Webhooks as above.

### 3.4 Limits
Same Atlassian regime (global 65k points/h for OAuth apps; API tokens exempt; per-second ~100 rps GET steady) [docs: rate-limiting]. Cost: base 1 point + 1 per core object returned, so a 100-issue page is ~100+ points, i.e. one tenant's 10k issues is ~10k+ points of a 65k/h shared pool. [inferred from docs]

### 3.5 Naming
`PROJ/PROJ-123.md`; optionally `PROJ/Epic-KEY/PROJ-123.md`. Content: title, status, type, assignee, labels, description, then comments chronologically. Metadata: key, status, priority, assignee, reporter, labels, fixVersions, parent, updated. URL `https://{site}/browse/PROJ-123`.

---

## 4. Notion

### 4.1 Auth
- **Internal integration secret**: workspace owner creates in the developer portal; the user must then open every top-level page, ••• menu, Add connections, pick the integration; unshared pages 404 [docs: https://developers.notion.com/guides/get-started/authorization]. Non-engineer rating: poor (owner-only, per-page sharing is easily forgotten).
- **Personal access token (PAT)**: created in the developer portal; name, select Notion API capability, create; shown once; acts with the creator's permissions across their accessible pages in one workspace; configured by capabilities, not scopes [docs summary via search: https://developers.notion.com/guides/connections-and-tokens/overview]. This is new and attractive (no per-page sharing) but I could not verify plan restrictions or whether it is intended for third-party services; treat as [inferred] suitable for token-paste.
- **Public integration (OAuth)**: Shoko registers once in the portal (by hand); Marketplace submission/review is not required to start authorization; user picks pages in a page picker during the consent; response includes access and refresh tokens (store both; refresh endpoint exists; expiry value not confirmed) [docs: authorization page above]. Best UX for non-engineers: 3 clicks. Needs HTTPS redirect URI.
- Versions: send `Notion-Version` header always; latest named is `2026-03-11`; 2025-09-03 introduced the data source model; SDK `@notionhq/client` >= 5.12 supports 2026-03-11; 2026-03-11 renames `archived` to `in_trash`, `after` to `position`, block `transcription` to `meeting_notes` [docs: https://developers.notion.com/reference/versioning, https://developers.notion.com/guides/get-started/upgrade-guide-2026-03-11]. Pin to `2026-03-11`. Correction (2026-11-22): pages in that version carry both `in_trash` and `is_archived`; there is no `archived` field [docs: https://developers.notion.com/reference/page].

### 4.2 Full sync
- Enumerate: `POST /v1/search` with `filter: {property: "object", value: "page"}` and also `data_source`; cursor pagination (`start_cursor`, `next_cursor`, `has_more`); can sort by `last_edited_time`; warns that search is not a complete inventory (excludes duplicate linked databases; `request_status.incomplete_reason: query_result_limit_reached` possible) [docs: https://developers.notion.com/reference/post-search]. For databases: query each data source for its pages.
- Content: **`GET /v1/pages/{page_id}/markdown`** (version 2026-03-11) returns Notion-flavored markdown (`markdown_version=v2` recommended; v1 deprecated, will be rejected next version), `truncated` flag (about 20,000 blocks cap), `unknown_block_ids` (re-request them as page_id; 404 if inaccessible); bookmarks/embeds/link previews unsupported [docs: https://developers.notion.com/reference/retrieve-page-markdown]. Fallback: block children API (`GET /v1/blocks/{id}/children`, recursive) and own converter.
- Path: parents via `parent` on each page (walk up to build breadcrumb; cache titles).

### 4.3 Incremental
Search sorted by `last_edited_time` descending; stop paging when results are older than watermark minus small overlap [docs: search page]. Caveat: a page's `last_edited_time` does not always bump when child page/blocks inside change; and parent title changes don't propagate [inferred]. Deletions: `filter.in_trash` listing, or id diff. Webhooks: configured per connection in UI only; events like `page.content_updated` are aggregated and can lag a minute or two, payload carries only ids so you refetch; HMAC `X-Notion-Signature`; no API subscription described [docs: https://developers.notion.com/reference/webhooks]. So webhooks = not a MVP feature.

### 4.4 Limits
180 req/min per connection (600/min on Business/Enterprise), separate workspace-wide limit, data-source queries about 3 rps; 429 with `Retry-After` (<=60s per-connection), also retry 529 [docs: https://developers.notion.com/reference/request-limits]. Practical: about 2-3 pages/sec, so 1,000 pages is ~6-8 minutes; fits a Cloud Run job. Traps: markdown endpoint one call per page (plus unknown block follow-ups), files/images are expiring S3 URLs (don't store), databases with thousands of rows, synced blocks.

### 4.5 Naming
`Workspace/Parent/Child.md` (use top-level page title as root; database rows under `Database Name/Row.md`; dedupe collisions with short id). Metadata: page id, url, last_edited_time, created_by, parent id, database properties (status, tags) as frontmatter.

---

## 5. Linear

### 5.1 Auth
- **Personal API key**: Settings > Account > Security & Access > New API key, label, permissions, copy; header `Authorization: <key>` (no Bearer); can be disabled by workspace admin; carries the creating user's access [community: https://linear.app/docs/api-and-webhooks]. 4 clicks; the best token-paste UX of the five. Rate limit lower (2,500 req/h).
- **OAuth2 app**: created by hand at linear.app/settings/api/applications/new with redirect URLs; docs mention no review/approval gate; `actor=user|app`; auth-code access token 24 h, refresh token 30 days, rotates on refresh; client-credentials tokens 30 days with no refresh (workspace-owned, useful for server-to-server but app must be installed by admin); PKCE supported; scopes `read` always included [docs: https://linear.app/developers/oauth-2-0-authentication].
- Webhooks: UI (Settings > API) or `webhookCreate`; only workspace admins or OAuth apps with `admin` scope; resources include Issue, Comment, Document, Project etc.; `Linear-Signature` HMAC-SHA256; failure retries at 1 min, 1 h, 6 h; `remove` action on deletes [docs: https://linear.app/developers/webhooks]. The `admin` scope requirement is a trust friction.

### 5.2 Full sync
GraphQL at `https://api.linear.app/graphql`. Queries: `teams`, `team.issues`, `issues(filter:..., first:, after:)`, `projects`, `documents`; `pageInfo.hasNextPage/endCursor`; default 50 per page [docs: https://linear.app/developers/pagination]. Issue `description` is markdown already; comments via `issue.comments`; Documents have `content` markdown [inferred; docs not fully verified]. Complexity: a query above 10,000 points is rejected, so keep page size and nesting modest (e.g. `first: 50` issues with `comments(first: 50)`) [docs: https://linear.app/developers/rate-limiting]. Use the official `@linear/sdk` or raw fetch.

### 5.3 Incremental
`issues(filter: {updatedAt: {gt: "ISO"}}, orderBy: updatedAt, first: 50, includeArchived: true)` [orderBy: docs; filter and includeArchived: inferred]. Archived/deleted issues appear with `archivedAt`; hard-deleted ones need webhook `remove` or id diff.

### 5.4 Limits
2,500 req/h and 3,000,000 complexity points/h for API keys; 5,000 req/h and 2,000,000 points for OAuth; Business 2x, Enterprise 5x; leaky bucket; 429 with `RATELIMITED` and `Retry-After` [docs: rate-limiting]. Per-workspace scale is small (issues in the thousands), so this is the easiest connector.

### 5.5 Naming
`TEAMKEY/ENG-45.md`, projects at `TEAMKEY/projects/Project-Name.md`, docs at `TEAMKEY/docs/Title.md`. Metadata: identifier, state, priority, assignee, labels, project, cycle, url, updatedAt.

---

## 6. Recommendations

### 6.1 MVP order and auth

| # | Source | Auth at launch | Owner hand setup | Incremental | Non-engineer friendliness |
|---|---|---|---|---|---|
| 1 | Public GitHub repo by URL | None for the user; Shoko-owned read-only token server-side | Create one fine-grained PAT (or the GitHub App) | Poll default-branch HEAD sha; tree-sha diff | Excellent: paste a URL |
| 2 | Linear | Personal API key | None | `updatedAt` poll; webhook later | Good: 4 clicks, may be admin-disabled |
| 3 | Notion | Public OAuth integration if owner can register (5 min, no review), else PAT | Create public integration (portal, by hand) | search sorted by last_edited_time | OAuth: good; PAT/internal secret: poor |
| 4 | Jira + Confluence | Atlassian API token (+ email + site URL) in one form | None | JQL `updated`, CQL `lastModified` | Fair: three fields; token tied to a person |
| 5 | Private GitHub | GitHub App (follow-up) | Register App once (manifest flow, still one human click) | push webhook + sha diff | Good: 3 clicks, repo picker on GitHub |
| 6 | Atlassian OAuth | Follow-up, only if token-paste hurts conversion | Console app, enable sharing, optionally Marketplace review for approval warning | polling; webhooks limited | Good UX, but global 65k points/h shared pool |

Rationale: GitHub App and Notion OAuth are the two best-UX proper integrations with no review gate. Atlassian OAuth is the weakest case because of the shared global quota and the unreviewed warning, while API-token traffic is exempt, so token-paste is actually the technically better Atlassian path.

### 6.2 Common TypeScript interface (design sketch, not repo code)

```ts
interface Connector<Cfg, Cursor> {
  readonly kind: 'github' | 'confluence' | 'jira' | 'notion' | 'linear';
  validate(cfg: Cfg, secret: Secret): Promise<{ ok: boolean; label: string; scopeNote?: string }>;
  listScopes(cfg, secret): Promise<Scope[]>;            // repos / spaces / projects / teams, for the picker
  // Full or incremental: yields batches; cursor is opaque JSON persisted after each batch.
  list(scope: Scope, state: SyncState<Cursor>): AsyncIterable<{ refs: DocRef[]; cursor: Cursor }>;
  fetch(ref: DocRef): Promise<Doc | null>;              // null = gone
  changedSince?(scope, since: Cursor): AsyncIterable<{ refs: DocRef[]; cursor: Cursor }>;
  listIds?(scope): AsyncIterable<string[]>;             // for deletion diff
  deleted?(scope, since: Cursor): AsyncIterable<string[]>; // webhooks/trash feeds, if available
}
interface Doc { id: string; path: string; title: string; url: string; markdown: string;
  updatedAt: string; bytes: number; meta: Record<string, string | number | string[]> }
interface SyncState<C> { cursor?: C; watermark?: string; fullScanAt?: string; bytesThisRun: number }
```
Notes: (inferred design)
- Byte accounting: `Doc.bytes = Buffer.byteLength(markdown)` computed centrally by the runner, not the connector; the runner enforces a per-run and per-library budget and aborts with a resumable cursor.
- `changedSince` is optional; the fallback is `list` plus content-hash compare. Always run a periodic full `listIds` diff (e.g. weekly) because few sources signal deletions reliably.
- Cursor must be resumable, because Cloud Run jobs have timeouts: persist every batch.
- Central retry/backoff honoring `Retry-After` (Atlassian, Notion, Linear all send it).
- All five fit: GitHub (cursor = commit sha + tree), Atlassian (cursor = watermark + next page token), Notion (watermark + cursor), Linear (watermark + endCursor).

### 6.3 Secrets handling
- Customer tokens are bearer credentials; a plain DB leak would be a breach. Options [inferred, pricing not verified because the pricing pages returned truncated text]:
  1. **Envelope with Cloud KMS**: one KMS key (symmetric, software), per-secret DEK (AES-256-GCM) wrapped by the KMS key and stored beside the ciphertext; decrypt calls only when a job starts. Cost is small: a single key version plus a few thousand operations/month is pennies (verify current price list). Gets IAM-scoped access, audit logs, rotation, and the key never touches the app disk.
  2. **App-level key in Secret Manager**: one secret holding a master key, loaded at boot, AES-GCM in app. Cheapest (essentially free tier) but the master key is in process memory, rotation is manual, and a compromised service reads everything.
  3. Per-customer secrets in Secret Manager: priced per secret version; scales badly. Avoid.
- Recommendation: option 1 (KMS envelope), AAD = tenant id + connection id, tokens decrypted only in the ingestion job, never logged, never returned by API. Cost difference vs option 2 is negligible at this scale. For GitHub App use, store only installation ids and keep the App private key as one Secret Manager secret.

### 6.4 Next sources (demand vs effort)

| Source | Demand | Effort | Verdict |
|---|---|---|---|
| Upload files (md/txt/pdf/docx) | High | Low | Cheap early win; build with MVP; no auth, no sync; PDF/docx text extraction is the work |
| Website / sitemap crawl | High | Low-medium | Cheap early win: `sitemap.xml`, fetch, HTML to markdown (Readability + turndown), `ETag/Last-Modified` for incremental, robots.txt respect, politeness delay, SSRF protection; path = host + URL path |
| Google Drive | Very high | Medium-high | OAuth app with restricted scopes (`drive.readonly`) triggers Google verification and a third-party security assessment (CASA); plan weeks, not days [inferred] |
| Slack | Medium-high | Medium-high | Data is conversational, needs thread chunking; app distribution and rate limits for non-Marketplace apps are tight [inferred] |

### 6.5 Framework vs thin clients
All judgments [inferred]; I did not verify current licences or pricing this session (Nango docs fetch failed).
- **Airbyte**: heavy (Java/Python, container per connector, Postgres), built for warehouse ELT; not near-zero idle cost; no.
- **Nango**: nice token vault + OAuth + refresh + sync functions (TypeScript). Self-hosting needs Postgres/Redis (idle cost) and parts are source-available not OSS; cloud tier costs money per connection. Optional later for Atlassian/Google OAuth plumbing, but you'd carry a dependency just for a refresh loop you can write in a day.
- **Unstructured**: a document parsing (PDF/DOCX) tool, not a sync framework; consider only for upload connector, as a hosted API or later.
- **LlamaIndex readers**: Python-first (a TS port exists with fewer readers), each reader is thin and mediocre on incremental sync; useful as reference for field mapping, not as dependency.
- **Onyx connectors**: good reference implementations (Python, per-source quirks encoded such as Confluence CQL and Jira JQL handling); the repo is MIT for community edition but Python and tied to Onyx's models. Read it for edge cases; don't adopt.
- **Recommendation: thin TypeScript clients** (about 300-500 lines each) over `fetch` plus official SDKs only where they help (`@octokit/*`, `@notionhq/client`, `@linear/sdk`); Atlassian via raw `fetch`. This keeps cold start small and idle cost zero on Cloud Run.

---

## Decisions recommended

1. Launch with: public GitHub URL (zero-auth UX, Shoko-owned token behind it), then Linear key, Notion, Jira/Confluence API token. Ship GitHub App for private repos next.
2. Use tarball download for GitHub full sync and tree-SHA diff for incremental; ignore-list + per-file/per-library byte caps.
3. Pin Notion API to `2026-03-11` and use `GET /pages/{id}/markdown` with `markdown_version=v2`, with a block-API fallback.
4. Jira: only `/rest/api/3/search/jql`; always bounded JQL with `updated` watermark and a few minutes overlap. Confluence: v2 for content, v1 CQL only inside an isolated adapter.
5. Prefer Atlassian API tokens over OAuth until there is a reason; defer OAuth because of the shared 65k points/h pool and unreviewed-app warning.
6. Cloud KMS envelope encryption for stored customer tokens; GitHub App private key in Secret Manager.
7. Build upload and sitemap-crawl connectors early; defer Drive (verification) and Slack.
8. Write thin clients; use Onyx and LlamaIndex code only as reference; skip Airbyte/Nango for now.
9. Mandatory periodic full id-diff for deletions on every connector.

## Open risks

- Atlassian: Confluence v2 parameter details (`sort` values, `limit` max, ancestors endpoint), Jira search parameters (`nextPageToken`, unbounded JQL rejection, comment embedding limits) were not confirmed from official reference; OAuth refresh-token expiry is from an older community source.
- Atlassian points-based quota (since 2026-03-02) with a single global 65k/h pool could throttle every OAuth customer simultaneously; per-tenant pool requires Atlassian review.
- Confluence CQL exists only in v1 with no stated v2 replacement; endpoint-level deprecations could land.
- Notion: PAT capabilities, plan restrictions, and OAuth token lifetime not verified; `last_edited_time` may not bump for nested changes; search can be incomplete; markdown endpoint omits bookmarks/embeds.
- GitHub: unauthenticated limit of 60/h is per IP and Cloud Run egress is shared; codeload download rate behaviour unverified; `compare` limits unverified; LFS/submodules not ingested.
- Linear: OAuth approval/distribution policy not documented in what I read; `admin` scope needed for webhooks; filter syntax for `updatedAt` and `includeArchived` unverified.
- Token-paste tokens are tied to individuals and expire (Atlassian up to 365 days, fine-grained PATs per policy); you need expiry warnings and a reconnect flow.
- Prompt injection and data leakage: indexing customer content for agents means per-tenant isolation and read-only credentials are mandatory.
- Pricing for KMS/Secret Manager and licences for Nango/Onyx were not verified (fetches were truncated or failed).
- Not covered by docs reading: per-document copyright/ToS for public GitHub repo indexing in the free tier (only public content, respect licence, offer takedown).

## Verified while building the connectors (2026-11-22)

Checked against current official docs (and, where marked, live calls) before the connectors were written. Where this contradicts an [inferred] line above, this section wins.

- **GitHub.** Recursive trees cap at 100,000 entries / 7 MB and set `truncated: true`; the docs say to list sub-trees without `recursive` [docs: https://docs.github.com/en/rest/git/trees]. `size` is optional in the schema but present on blob entries [empirical]. The tarball endpoint returns 302 to `codeload.github.com/{owner}/{repo}/legacy.tar.gz/...`; the archive's top directory is `{owner}-{repo}-{shortsha}/` and a pax global header carries `comment=<commit sha>` [empirical]. The 302 did not increase `x-ratelimit-used` [empirical]; codeload's own limits are undocumented. Primary and secondary limits both use 403 or 429; tell them apart by `x-ratelimit-remaining: 0` (wait until `x-ratelimit-reset`) or `retry-after` [docs: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api]. A token without access to a private repo gets 404, an invalid token 401 "Bad credentials". Blobs up to 100 MB; `application/vnd.github.raw+json` returns raw bytes.
- **Linear.** Verified in the published schema: `issues(first ≤ 250, after, filter, includeArchived, orderBy: createdAt|updatedAt)`; `IssueFilter` supports `team: { key: { in } }`, `id: { in }`, `updatedAt: { gt }`. `ProjectFilter.accessibleTeams` and `DocumentFilter.team` / `.project` exist; `Document` has no `team` field. Project `content` and Document `content` are markdown. Personal keys go in `Authorization` without `Bearer`. Rate limiting is HTTP 429 with `RATELIMITED` and `Retry-After` (seconds); `X-RateLimit-Requests-Reset` is epoch milliseconds [docs: https://linear.app/developers/rate-limiting]. An invalid key returns 401 with `AUTHENTICATION_ERROR` [empirical].
- **Notion.** `Notion-Version: 2026-03-11` is current. `GET /v1/pages/{id}/markdown` exists in it; pass `markdown_version=v2` (v1 is the deprecated default). Response: `markdown`, `truncated`, `unknown_block_ids`. Search `page_size` ≤ 100 and returns database rows as pages; Notion warns search is not a complete inventory. `GET /v1/data_sources/{id}` and `GET /v1/databases/{id}` both give a `title`. 429 carries integer-second `Retry-After`; also retry 529 [docs: https://developers.notion.com/reference/request-limits].
- **Jira.** `POST /rest/api/3/search/jql`: `jql`, `nextPageToken`, `maxResults`, `fields` (default is `id` only, so always pass fields). Response `issues`, `nextPageToken` (absent on the last page, valid 7 days), `isLast`. Unbounded JQL ("empty, or only ORDER BY") is rejected with 400; Shoko bounds it with `project IS NOT EMPTY` when no project keys are set (a community pattern, no official recommendation). `fields=comment` embeds at most 20 comments per issue. `GET /project/{key}` returns 404 for both "missing" and "no permission".
- **Confluence.** v2: `GET /spaces?keys=` (≤ 250 keys), `limit` 1–250; `GET /spaces/{id}/pages` takes `status`, `sort`, `body-format` (storage or atlas_doc_format), `limit` 1–250, and returns `parentId`, `parentType` (page, whiteboard, database, embed, folder) and `version.number`. `GET /pages?id=1,2,...` takes up to 250 ids with the same two list body formats; `body.atlas_doc_format.value` is a JSON string. `GET /folders/{id}` exists. Page titles are unique within a space [docs: Atlassian KB "Unable to update a page ... due to its title"].

## Verified for deltas (2026-11-22)

Checked against official references (or the official OpenAPI / GraphQL schema files where the HTML did not render) before building D14a. No authenticated calls were made. Where this contradicts section 1.3, 2.3, 3.3, 4.3 or 5.3, this section wins. Items marked [unverified] are handled defensively in code.

- **GitHub compare** [docs: https://docs.github.com/en/rest/commits/commits?apiVersion=2022-11-28#compare-two-commits]: `files` lists at most 300 files for the whole comparison and only on the first page; there is no truncation flag, so 300 means "maybe cut". `status` is `ahead`, `behind`, `identical` or `diverged`, with `merge_base_commit`; the comparison is `BASE...HEAD` (merge-base based), so for `diverged` (force push) changes on the old side are missing [three-dot reading: https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/about-comparing-branches-in-pull-requests]. File `status`: added, removed, modified, renamed (`previous_filename`), copied, changed, unchanged; no file mode. A vanished base: 404 or 422 [unverified which]. Shoko therefore diffs the old and new recursive trees first and uses compare only for truncated trees, when `ahead` and under 300 files.
- **GitHub trees** [docs: https://docs.github.com/en/rest/git/trees]: recursive limit 100,000 entries / 7 MB, `truncated: true` beyond.
- **GitHub conditional requests** [docs: https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api]: "does not count against your primary rate limit if a 304 response is returned and the request was made while correctly authorized". Unauthenticated 304s still count.
- **Linear** [schema: https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql]: `issues`, `projects`, `documents` take `filter`, `includeArchived` (does not include deleted resources), `orderBy: updatedAt` ("newest first with `first`"). `IssueFilter`, `ProjectFilter`, `DocumentFilter` have `updatedAt: DateComparator` (`gt`, `gte`, ...); `IssueFilter` also `archivedAt`. Issue, Project, Document have `archivedAt` and `trashed`; deleting moves to the trash (archived, 30-day grace) and then it is gone from the API. `updatedAt` is "last meaningfully updated"; whether archiving moves it is [unverified]. No query lists permanently deleted entities (audit log needs admin).
- **Jira search** [spec: https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json]: `POST /rest/api/3/search/jql` with `jql`, `nextPageToken` (valid 7 days), `maxResults`, `fields`; unbounded JQL rejected; "Recent updates might not be immediately visible". **JQL `updated`** [docs: https://support.atlassian.com/jira-software-cloud/docs/jql-fields/]: formats `yyyy/MM/dd HH:mm`, `yyyy-MM-dd HH:mm` and date-only; minute precision; "relative to your configured time zone (which is by default the Jira server's time zone)"; relative `-15m` allowed. `GET /rest/api/3/myself` returns `timeZone` (profile zone, else the instance default; IANA format [unverified]). Moved issues: old keys still resolve; the id staying the same is [unverified, community only]. No API lists deleted issues for API-token users (`/auditing/record` needs Administer Jira).
- **Confluence v2 pages** [spec: https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json]: `GET /pages` takes `space-id` (up to 100), `status` (current, archived, deleted, trashed; default current and archived), `sort` (`id`, `created-date`, `modified-date`, `title`, each with `-`), `limit` 1-250, next page in `Link` / `_links.next`. Whether trashing a page changes its modified date is [unverified]. **CQL search v1** (`/wiki/rest/api/search`) is not deprecated [docs: https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-search/], but `lastmodified` is read in the user's time zone [docs: https://developer.atlassian.com/cloud/confluence/cql-fields/]; v2 sorted by modified date is one request per 100 spaces with absolute timestamps, so Shoko uses that.
- **Notion search** [docs: https://developers.notion.com/reference/post-search, https://developers.notion.com/reference/search-optimizations-and-limitations]: sort `last_edited_time` ascending or descending; trash listed with `filter.in_trash: true`; pages carry `in_trash` and `is_archived` in 2026-03-11; "The index takes time to reflect changes"; results can change while paging. `last_edited_time` is rounded to the minute [docs: https://developers.notion.com/guides/resources/historical-changelog, 2021-06-28].

## Verified for the GitHub App (2026-11-22)

Checked against docs.github.com before building D24, and where marked against the live API with the app's key (no installation existed yet, so nothing was read through an installation token). Where this contradicts 1.1 (b) or 1.6, this section wins.

- **App JWT** [docs: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app]: RS256; `iat` recommended 60 s in the past; `exp` no more than 10 minutes after; `iss` the client ID or the app ID, "use of the client ID is recommended". [empirical] A JWT with `iss` = client ID `Iv23liJVPa8iMiyEF4xc` was accepted by `GET /app`: app `stillshoko`, id 5879629, owner organization `stillshoko`, permissions exactly `{contents: read, metadata: read}`, no webhook events subscribed, 0 installations (`GET /app/installations` = `[]`). `GET /app/installations/1` answers 404.
- **Installation token** [docs: https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app]: `POST /app/installations/{id}/access_tokens` with `repository_ids` (or `repositories`, up to 500) and `permissions`; without them the token covers every repository and permission of the installation; it cannot get permissions the app lacks; expires one hour after creation; 201 returns `token`, `expires_at`, `permissions`, `repository_selection`, `repositories`; 404 installation not found; 422 validation failed. Which status a repository removed from the installation gives is not documented beyond 422 [unverified live]; Shoko treats 403 and 422 alike. Token format: from 2026-04-27 tokens move to a longer stateless `ghs_APPID_JWT` format, so nothing may assume 40 characters.
- **Installation** [docs: same page, "Get an installation for the authenticated app"]: `repository_selection` (`all` / `selected`), `suspended_at` (null or a time), `app_id`, `account`; 404 when it does not exist.
- **User authorization** [docs: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app]: `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri` (must match a configured callback URL), `state`, `code_challenge` and `code_challenge_method` (PKCE supported, S256 only, "plain" is not), `allow_signup`; exchange at `POST https://github.com/login/oauth/access_token` with `client_id`, `client_secret`, `code`, `redirect_uri`, `code_verifier`; user token `ghu_`, 8 hours, refresh token 6 months when expiring tokens are on; the code expires after 10 minutes [docs: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps]. `Accept: application/json` gives JSON. [empirical] A JSON body is accepted, and a wrong client secret answers **200** with `{"error":"incorrect_client_credentials", ...}`, so success is "has `access_token`", not the status. Up to 10 callback URLs [docs: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url].
- **What the user can see** [docs: https://docs.github.com/en/rest/apps/installations]: `GET /user/installations` lists installations of the app the user has explicit read, write or admin access to (owned, collaborator, or through organization membership); `GET /user/installations/{id}/repositories` lists the installation's repositories the user can access, 404 otherwise; both `per_page` ≤ 100.
- **Who can install** (read 2026-12-09, https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party, section "Requirements to install a GitHub App"; the source text is in `github/docs`, `content/apps/using-github-apps/installing-a-github-app-from-a-third-party.md` and `data/reusables/apps/repo-admin-install-restriction.md`, and matches the rendered page):
  - Owners: "Organization owners can install GitHub Apps on their organization."
  - Repository admins, two conditions and a scope: "Repository admins can install GitHub Apps in the organization that owns the repository if the app does not request any organization permissions or the "Repository administration" permission. When doing so, they can only install the app with access to the repositories that they administer."
  - Adding to an owner's installation: "If an organization owner has already installed an app, repository administrators can update the existing installation to give the app access to repositories that they administer. They can make this update regardless of the app's permissions because the organization owner approved those permissions when they installed the app."
  - Owners can stop it: "Organization owners can restrict GitHub App installation by repository admins. When this restriction is enabled, repository admins cannot install or add GitHub Apps for their repository and must instead request that organization owners install the desired app."
  - Others: "Organization members and outside collaborators that cannot install an app on the organization can still select the organization during the install process. Instead of installing the app, GitHub will send a notification to the organization owner to request the organization owner to install the app. The ability to make these requests can be controlled using app access request policies."
  - App manager: "The "app manager" role does not give a person the ability to install a GitHub App on the organization."
  - Not on the page: whether the owners' restriction is on or off by default (not found; the linked page "Limiting OAuth app and GitHub App access requests and installations" was not read). So whether a given organization lets repository admins install is not known without asking its owners.
  - **Shoko's case** [inferred]: `stillshoko` has "Contents: Read-only" and "Metadata: Read-only", "Organization and account permissions: none" (D24, `kb/decisions.md:94`; `kb/infra.md:250`, read live with an App JWT 2026-11-23: "permissions exactly contents read and metadata read"; `kb/owner-actions.md:145`). Both conditions hold, so a repository admin can install it in an organization, for the repositories they administer, unless the owners turned the restriction on. "Only an organization owner can install" is therefore wrong as a rule; "an owner, or a repository admin for their own repositories, unless the owners restrict it" is what GitHub's page supports. If the app ever asks an organization permission or "Repository administration", only owners can install it.
  - **Shoko's link flow** [inferred, not tested live]: the flow (`apps/web/lib/github/link.ts:20-33`) checks no GitHub role; it lists `GET /user/installations` and `GET /user/installations/{id}/repositories`, which per the entry above list installations "the user has explicit read, write or admin access to (owned, collaborator, or through organization membership)" and the repositories they can access. A repository admin has admin access to those repositories, so an installation they made, or an owner's installation covering their repositories, should appear for them with those repositories. The installation might not show repositories they cannot access. Not verified: that GitHub lists an installation to a repository admin who is not an owner, because nobody has installed as one (testing it is out of scope, #504).
- **Setup URL** [docs: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url]: GitHub appends `installation_id`; "Bad actors can hit this URL with a spoofed installation_id ... you should not rely on the validity of the installation_id parameter"; instead generate a user access token and confirm the installation belongs to the user. "Request user authorization (OAuth) during installation" disables the Setup URL field [docs: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app]. The install URL `https://github.com/apps/<slug>/installations/new` accepts a `state` that is passed through [docs: https://docs.github.com/en/apps/sharing-github-apps/sharing-your-github-app]; Shoko does not need it.
- **Revoking the user token** [docs: https://docs.github.com/en/rest/apps/oauth-applications]: `DELETE /applications/{client_id}/token` with basic auth (client ID, client secret) and `{access_token}`; 204; works for `ghu_` tokens.
- **Webhooks** [docs: https://docs.github.com/en/webhooks/webhook-events-and-payloads, https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries]: `installation` (`created`, `deleted`, `new_permissions_accepted`, `suspend`, `unsuspend`) and `installation_repositories` (`added`, `removed`, with `repositories_removed`) are sent to every app without subscribing. `X-Hub-Signature-256` = `sha256=` + hex HMAC-SHA-256 of the body with the webhook secret; compare in constant time.
- **Rate limits** [docs: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api]: unauthenticated 60 an hour; installation tokens 5,000 an hour, +50 per repository and per organization user above 20, at most 12,500 (15,000 on Enterprise Cloud); user tokens share the user's 5,000.
- **Not verified**: whether an installation token reads public repositories outside its installation (the docs do not say; it is the usual behaviour of authenticated requests) and how those reads are counted. Shoko's own installation does not exist yet, so its token path is tested against recorded responses only.
