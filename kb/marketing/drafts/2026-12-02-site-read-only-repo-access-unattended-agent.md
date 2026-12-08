Filed by: marketer, https://github.com/krmrn42/shoko/pull/317

# New problem page: "Read-only repo access for an unattended agent" (M-013 page 2)

Copy drafted 2026-12-02 for the marketer and corrected the same day by an Opus review (section "Opus review 2026-12-02" at the end). Read against `origin/main` at `4079560`. Same structure as #138; like #138, it waits on a `researcher` record of the GitHub quotes before it is ready. The draft is kept in `kb/marketing/drafts/2026-12-02-site-read-only-repo-access-unattended-agent.md`.

## Verdict first

**Unattended (non-interactive) use is supported today.** An unattended agent authenticates with an agent API key (`shk_` plus 32 letters and digits), sent as `Authorization: Bearer shk_...` on every request to `https://mcp.stillshoko.com/mcp`. Verified in code and in the product's own docs; run against production with plain JSON-RPC requests, and by the Deploy workflow's smoke test with agent `release-smoke`'s key. Details and file:line in the claims table. What is NOT verified: an agent framework running it (the smoke test is a script of plain JSON-RPC calls run from the Deploy workflow, so the page names no CI system at all).

Status: NOT COMPLETE. ✅ Every Shoko sentence was re-read against `origin/main` in this review. 🚧 The GitHub sentences were re-fetched on 2026-12-02 and match (G1 to G13), but through a fetch tool that returns quoted sentences from a summarising model, not the raw page, and no page shows a last-updated date. ❌ A `researcher` record in `kb/research/` (as #138 required for its vendor claims) does not exist yet; the issue is `blocked` until it merges.

## Proposed metadata

- Path: `/read-only-github-access-unattended-agent`
- Title (page part, 45 characters): `Read-only repo access for an unattended agent`. Rendered by the marketing layout template `%s · Shoko` (`apps/web/app/(marketing)/layout.tsx:10`, re-read 2026-12-02): `Read-only repo access for an unattended agent · Shoko` (53 characters).
- Meta description (148 characters): `How to give a CI job or background AI agent read-only access to GitHub repositories: fine-grained tokens, App tokens, deploy keys or a hosted index.`
- Copy length: 1,091 by `wc -w` over the fenced block's contents (counts table pipes, heading and bullet markers, step numbers and the request lines as words); about 1,017 words of prose without those (arithmetic from the `wc` counts, not a second tool). Limit 700 to 1,100: the raw count leaves 9 words of room, so any addition needs a cut. The implementer recounts the final text and states it in the PR. Title and meta lengths counted with `wc -m`.

## Page copy

````markdown
# Read-only repo access for an unattended agent

A scheduled job, a CI step or a background AI agent has nobody at the keyboard to sign in, and it should not be able to write. Four ways to give it read access to your GitHub repositories, and where each one stops.

## At a glance

| | 1. Fine-grained token | 2. GitHub App token | 3. Deploy keys | 4. Hosted index (Shoko) |
|---|---|---|---|---|
| Belongs to | A person | An app you own | One repository | An agent identity in your Shoko organization |
| Reach | Selected repositories of one user or organization | Repositories the app is installed on, narrowed per token | One repository per key | Libraries granted to the agent's groups |
| Lifetime | You choose; no expiry unless an organization or enterprise policy caps it | 1 hour per token | No expiry | No expiry; you revoke it |
| Read-only by | Setting Contents to read | Asking for read permissions | Default | Read-only key scope and tools |
| The agent can | Clone | Clone | Clone one repository | Search and read the default branch |

## 1. A fine-grained personal access token

Nothing to build or host. Create the token for the user or organization that owns the repositories, select only the repositories it needs, and set Contents to read. GitHub: "Each token is limited to access resources owned by a single user or organization." Repositories under two owners need two tokens. An organization can require approval; until then the token "will only be able to read public resources".

The token belongs to a person. GitHub: tokens are "tied to the user who generated them and will become inactive if the user loses access to the resource." When that person leaves the organization, the job stops. GitHub's own advice: "for long-lived integrations, you should use a GitHub App."

Choose it for a short-lived job, or when one person can own the credential.

## 2. A GitHub App installation token

You create a GitHub App and install it on the repositories; the job asks GitHub for a token each run. GitHub: "In all cases, you must have a private key and the ID of your GitHub App." The job signs a JSON web token and exchanges it for an installation token, which "will expire after 1 hour." The request can narrow the repositories and permissions, so you ask for read only.

It belongs to the app, not to a person. Its private key is the long-lived secret.

Choose it when the agent must clone, build, test or read other branches, and the credential must outlive any one engineer. It involves no third party, and for many jobs it is the right answer.

## 3. Deploy keys

An SSH key attached to one repository. GitHub: "Deploy keys are read-only by default" and "only grant access to a single repository." You "can't reuse a deploy key for multiple repositories." GitHub lists the drawbacks: they are "usually not protected by a passphrase", "don't have an expiry date", and "aren't linked directly to organization membership."

Choose it for one or two repositories on one server. Twenty repositories need twenty key pairs.

## 4. A hosted read-only index (Shoko)

Shoko keeps a searchable copy of the text in your repositories and gives your agent five read-only tools behind one MCP endpoint. The job holds one Shoko key, never a GitHub credential.

1. Install the Shoko GitHub App on the repositories you choose. It asks for two permissions: read repository contents and read metadata. Then tick the repositories in Shoko; each becomes a library. No token is pasted.
2. As an owner or admin, open **Agents**, create an agent identity and add it to a group that holds those libraries. New libraries are granted to the Everyone group by default; an agent is in it only if you add it.
3. Create a key for the agent. It starts with `shk_` and is shown once. Store it where the job reads secrets.
4. Send it on every request:

```
POST https://mcp.stillshoko.com/mcp
Authorization: Bearer shk_...
Content-Type: application/json
Accept: application/json, text/event-stream
```

Client configuration: [Other MCP clients and headless agents](/docs/connect/other).

The key reads only the libraries its agent's groups are granted. The agent belongs to the organization, not to a person. When someone leaves on their own, the keys they created keep working. When you remove a member, Shoko revokes their keys unless you untick **Also revoke these keys**. Revoke one key, or disable the agent to stop all its keys at once; every request is checked.

What it costs and misses, plainly:

- It is an index, not a live clone. A library syncs daily on the free plan, hourly or every 5 minutes on paid plans. `list_libraries` shows `last_synced_at`.
- Default branch only, text files up to 1 MB. No clone, no build, no other branches.
- Keys do not expire by themselves. To rotate, create a new key, switch the job to it, revoke the old one.
- Access is per library, not per file. GitHub's repository permissions are not mirrored.
- Each agent gets about 60 tool calls in a burst, then one a second; an organization about 300, then five a second.
- The text is stored at turbopuffer. Voyage AI computes embeddings of it and of semantic and hybrid search queries. Hosting is on Google Cloud in the United States.
- Shoko is run by one person, has no SOC 2 report and no uptime guarantee. A job that must run needs a fallback.
- Free: {{freeMb}} MB and {{freeLibraries}} libraries, no card. Paid: ${{rateDaily}}, ${{rateHourly}} or ${{rateLive}} per GB of text a month by sync frequency, ${{minimum}} monthly minimum, no seats. Paid plans cannot be bought yet (#350, #406).

We have tested the key path against production with plain MCP requests only, not with an agent framework.

## Which one

- The agent must clone, build, test or read other branches: a GitHub App token, or a fine-grained token for a short-lived job.
- One or two repositories on one server: a deploy key.
- Many repositories, questions to answer, and no GitHub credential in the job: Shoko.
- Policy forbids a third-party copy of source code: not Shoko.
- Code on GitLab, Bitbucket or GitHub Enterprise Server: Shoko cannot read it.

## Try it

Add two repositories, create an agent key, and ask a question that spans both.

[Start free](/sign-up)

Questions: hello@stillshoko.com
````

## Claims table: Shoko (each re-read on `origin/main` `4079560`, 2026-12-02, by the Opus review)

| # | Claim on the page | File:line | What it says / how verified |
|---|---|---|---|
| S1 | An unattended agent uses an API key sent as `Authorization: Bearer` | `apps/web/content/docs/connect/other.md:15,22-40` | "An unattended agent cannot open a browser, so it uses an API key." Steps at `:26-29`, request at `:33-38` (the page's four request lines are copied from there) |
| S2 | Endpoint `https://mcp.stillshoko.com/mcp`, POST, Bearer parsed from the header, `shk_` goes to the API-key path | `apps/mcp/src/app.ts:190-196`; `packages/auth/src/verify.ts:315-318`; `packages/auth/src/constants.ts:14`; URL as `kb/infra.md:1171` (the dashboard snippets show it) | Code read |
| S3 | Key is `shk_` plus 32 base62 characters, shown once, only an HMAC is stored | `packages/auth/src/api-keys.ts:5-12,47-55`; `apps/web/content/pages/security.md:52` | Code read |
| S4 | The key acts as its agent identity; its only scope is `libraries:read`; it reads only libraries granted to its groups ("the key only reads") | `packages/auth/src/verify.ts:307-312`; `packages/auth/src/constants.ts:2`; `apps/web/content/docs/teams-and-access.md:15,23,39`; `kb/decisions.md:69` (D17) | Code read. There is no write scope |
| S5 | An owner or admin creates the agent under **Agents**, adds it to a group, creates a key shown once | `apps/web/content/docs/connect/other.md:26-28`; `apps/web/lib/dashboard/agents.ts:100-104,218-220` (`requireManage(ctx, "agent.manage")`); `apps/web/content/docs/teams-and-access.md:27,39` ("Owners and admins manage libraries, groups, agents and members") | Code read |
| S6 | New libraries are granted to Everyone by default; an agent is in Everyone only if added | `apps/web/content/docs/teams-and-access.md:31,33`; `apps/web/content/pages/security.md:16`; `apps/web/lib/dashboard/agents.ts:120-122` (`input.everyone`) | Docs and code read |
| S7 | Keys do not expire by themselves | `apps/web/lib/dashboard/agents.ts:231-236` (`createApiKey` passes no `expiresAt`); `packages/auth/src/api-keys.ts:57-63`; `packages/auth/src/verify.ts:275` | Code read. Grep for `createAgentApiKey` over `apps/`: the dashboard is the only non-test caller (`apps/mcp/scripts/e2e-live.ts:110` is a test script) |
| S8 | Revoke a key; disabling the agent stops all its keys at once; every request is checked | `apps/web/lib/dashboard/agents.ts:178-198,250-272`; `packages/auth/src/verify.ts:271-278` (revoked, expiry and agent status in the lookup each call); `apps/mcp/src/app.ts:190-196` (verify on every POST) | Code read |
| S9 | The identity belongs to the organization; keys of someone who leaves on their own keep working; removing a member revokes their keys unless **Also revoke these keys** is unticked | `apps/web/content/docs/teams-and-access.md:37,41`; `kb/decisions.md:73`; production: `kb/infra.md:1217` (after Remove, the key 200 → 401, box checked by default) | Docs, decision and one production run |
| S10 | About 60 tool calls in a burst then one a second per agent; about 300 then five a second per organization | `packages/mcp-tools/src/rate-limit.ts:14` (`capacity: 60, refillPerSecond: 1`, per principal), `:21` (`capacity: 300, refillPerSecond: 5`, per organization); `apps/web/content/docs/tools.md:268`; `apps/web/content/docs/sync-and-limits.md:63-64` | Code read. The buckets are in process memory per instance (`rate-limit.ts:3-4`), hence "about" |
| S11 | Five read-only tools | `apps/web/content/docs/tools.md:8-18`; `packages/mcp-tools/src/server.ts:97` (`readOnlyHint: true`) | Read |
| S12 | Link "Other MCP clients and headless agents" to `/docs/connect/other` for client configuration | `apps/web/content/docs/connect/other.md:2,44-60` (title; the JSON shape, "Key names vary by client") | Read. The JSON block was cut from the page for length |
| S13 | Key path tested against production with plain MCP requests only, not with an agent framework | `kb/infra.md:1024` (agent `release-bot`), `:1141` (`tools/list` 5 tools, all `readOnlyHint`, invalid key 401), `:1171` (agent `domain-bot`); smoke-test key of agent `release-smoke` used by the Deploy workflow: `kb/infra.md:162,401` | Recorded runs, plain JSON-RPC |
| S14 | Shoko's GitHub App asks for read contents and read metadata only; no token pasted; Shoko never writes | `apps/web/content/pages/security.md:40,42`; `apps/web/content/docs/sources/github.md:12,33,41`; `packages/connectors/src/github-app.ts:61` (`READ_PERMISSIONS`), `:249-254` (`isReadOnlyScope`) | Code and docs read |
| S15 | You install the app on GitHub, then tick repositories in Shoko, each a library | `apps/web/content/docs/sources/github.md:14-17` | Docs read. The sentence "installing needs an organization owner" (`github.md:21`) was removed from this copy on 2026-12-07 (M-029): no `kb/research/` record and no GitHub page fetched that day states it |
| S16 | The job never holds a GitHub credential | Inference from S2, S4, S14 (only the sync service holds the app's private key: `security.md:43`) | Inference, labelled |
| S17 | Index, not live; daily on free, hourly or every 5 minutes on paid; `list_libraries` shows `last_synced_at` | `apps/web/content/docs/sync-and-limits.md:8,14-20,45`; `apps/web/content/docs/tools.md:59` | Read |
| S18 | Default branch only; text files up to 1 MB | `apps/web/content/docs/sources/github.md:8,27,45,53`; `packages/billing/src/units.ts:90` | Read |
| S19 | Access per library, GitHub repository permissions not mirrored | `apps/web/content/docs/sources/github.md:67`; `apps/web/content/docs/teams-and-access.md:15` | Read |
| S20 | Text at turbopuffer; Voyage AI embeds it and semantic and hybrid queries; Google Cloud, United States | `apps/web/content/pages/security.md:59` | Read |
| S21 | One person, no SOC 2, no uptime guarantee | `apps/web/content/pages/security.md:79,81` | Read |
| S22 | Free: 100 MB, 3 libraries, no card | `packages/billing/src/units.ts:76-80`; `apps/web/content/docs/billing.md:18`; `apps/web/content/pages/pricing.md:18` | Read. Placeholders `{{freeMb}}`, `{{freeLibraries}}` on the page, never typed |
| S23 | $5 / $8 / $12 per GB a month by frequency; $5 minimum; no seats | `packages/billing/src/units.ts:18-22,34`; `apps/web/content/pages/pricing.md:14-16,19,25` | Read. Placeholders `{{rateDaily}}`, `{{rateHourly}}`, `{{rateLive}}`, `{{minimum}}` on the page |
| S24 | No GitLab, Bitbucket or GitHub Enterprise Server | `apps/web/content/docs/sources/` holds only confluence, github, jira, linear, notion; `packages/connectors/src/github.ts:47`, `github-app.ts:24`, `github-oauth.ts:17` all fixed to `https://api.github.com`; `kb/marketing/audience.md:33` | Re-read in this review |
| S25 | "Policy forbids a third-party copy" as a disqualifier | `kb/marketing/audience.md:33` | Read |
| S26 | Contact line; Start free to `/sign-up` | `apps/web/app/(marketing)/_lib/site.ts:48`; `apps/web/app/(marketing)/page.tsx:72-73` | Both re-read in this review |

## Claims table: GitHub (re-fetched 2026-12-02 by the Opus review; no page shows a last-updated date)

Mark for a `researcher` to record in `kb/research/`: **all G1 to G13**. The fetch tool answers through a summarising model and returns quoted sentences; the researcher records each from the page itself.

| # | Claim on the page | URL | Quoted sentence (as returned on 2026-12-02) |
|---|---|---|---|
| G1 | A fine-grained token covers one owner only | https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens ("Types of personal access tokens") | "Each token is limited to access resources owned by a single user or organization." |
| G2 | You select which repositories | same ("Creating a fine-grained personal access token", step 11) | "Under Repository access, select which repositories you want the token to access." |
| G3 | Tied to a person, inactive when access is lost | same ("Types of personal access tokens") | "Both fine-grained personal access tokens and personal access tokens (classic) are tied to the user who generated them and will become inactive if the user loses access to the resource." |
| G4 | Organization approval; reads only public resources until approved | same (after step 14) | "your token will be marked as `pending` until it is reviewed by an organization administrator."; "Your token will only be able to read public resources until it is approved." |
| G5 | Permissions have levels; lifetime can be unlimited unless a policy caps it | same (step 7; "Pre-filling ... Supported query parameters") | "Infinite lifetimes are allowed but may be blocked by a maximum lifetime policy set by your organization or enterprise owner."; "Permissions can be set to `read`, `write`, or `admin`, but not every permission supports each of those levels." |
| G6 | GitHub advises an App for long-lived integrations | same ("About personal access tokens") | "To access resources on behalf of an organization, or for long-lived integrations, you should use a GitHub App." |
| G7 | A token works for Git over HTTPS (clone) | same ("Using a personal access token on the command line") | "Once you have a personal access token, you can enter it instead of your password when performing Git operations over HTTPS." |
| G8 | App token lifetime; narrowed by repositories and permissions | https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app | "The installation access token will expire after 1 hour."; "Optionally, you can use the `repositories` or `repository_ids` body parameters to specify individual repositories that the installation access token can access."; "Optionally, use the `permissions` body parameter to specify the permissions that the installation access token should have."; step 1 "Generate a JSON web token (JWT) for your app." |
| G9 | The job needs the app's private key and ID | https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app | "In all cases, you must have a private key and the ID of your GitHub App."; "Your JWT must be signed using the `RS256` algorithm and must contain the following claims." |
| G10 | An App token can clone | https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation | "You can also use an installation access token to authenticate for HTTP-based Git access."; example `git clone https://x-access-token:TOKEN@github.com/owner/repo.git` |
| G11 | Deploy keys: read-only by default, one repository, no reuse | https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys ("Deploy keys": pros, cons; "Using multiple repositories on one server") | "Deploy keys are read-only by default, but you can give them write access when adding them to a repository."; "Deploy keys only grant access to a single repository."; "You can't reuse a deploy key for multiple repositories." |
| G12 | Deploy key drawbacks | same (cons) | "Deploy keys are usually not protected by a passphrase, making the key easily accessible if the server is compromised."; "Deploy keys are credentials that don't have an expiry date."; "Deploy keys aren't linked directly to organization membership." |
| G13 | One key pair per repository | same ("Using multiple repositories on one server") | "If you use multiple repositories on one server, you will need to generate a dedicated key pair for each one." |

Not used, because it could not be sourced: that a workflow's automatic `GITHUB_TOKEN` cannot read other repositories. Keep it out.

Inferences on the page, not quoted by GitHub (accepted by the review; the researcher may source or the marketer may cut): (a) "Nothing to build or host" for a fine-grained token; (b) "Repositories under two owners need two tokens" (from G1); (c) "When that person leaves the organization, the job stops" (from G3: leaving is one way to lose access); (d) "The job signs a JSON web token" (from G8 step 1 and G9; the JWT page says it must be signed with RS256 and that you need the private key, not in one sentence that the key signs it); (e) "you ask for read only" (from G8); (f) "The private key is the long-lived secret" (G9 says nothing of its lifetime; inference from it being needed "in all cases"); (g) the table's "Reach", "Lifetime" and "Read-only by" cells for options 1 to 3 summarise G1, G2, G5, G8, G11, G12; (h) "Clone" for options 1 and 2 (G7, G10; that a read-only Contents permission is enough to clone is not quoted); (i) "It involves no third party" for an App token.

## Proposed acceptance criteria (mirroring #138 and the lead's additions)

- [ ] Page at `/read-only-github-access-unattended-agent` renders the copy above; `<title>` is `Read-only repo access for an unattended agent · Shoko` (53 characters); the meta description is the 148-character text; canonical URL set via `pageMetadata` (`apps/web/app/(marketing)/_lib/metadata.ts`).
- [ ] H1 is the working title; the comparison table renders, is readable at phone width and by keyboard; D21 colour tokens only (warm neutrals, no accent; `kb/decisions.md` D21, since PR #261), light and dark.
- [ ] Copy is 700 to 1,100 words (the fenced block only); the PR states the count and how it was counted.
- [ ] Every Shoko claim matches the Shoko table (S1 to S26); a reviewer re-reads each file:line. Where a line moved, the sentence is re-checked, not the number.
- [ ] Every GitHub claim (G1 to G13) is recorded with URL, section, exact quote and date in `kb/research/` by a `researcher` first (separate kb-only PR; this issue stays `blocked` until it merges, as #138 did). The PR text is checked against that record on the day of the PR.
- [ ] Prices and plan limits are not typed: the page is built with the pricing placeholders (`{{rateDaily}}`, `{{rateHourly}}`, `{{rateLive}}`, `{{minimum}}`, `{{freeMb}}`, `{{freeLibraries}}`), read from `apps/web/app/(marketing)/_lib/pricing.ts` and `@shoko/billing/units`.
- [ ] "AI agent" wherever the text is not about one tool; no client or vendor product name except GitHub (the page is about GitHub access), Shoko, and the two subprocessors the security page names; none of the avoid-words in `kb/marketing/messaging.md` "Vocabulary"; no customer count, no "in minutes", no setup call or demo offer; no criticism of any vendor; no claim of secret scanning for `shk_` keys.
- [ ] The only call to action is "Start free" linking to `/sign-up`; `hello@stillshoko.com` appears once as a plain line.
- [ ] Path added to the sitemap (`apps/web/app/(marketing)/sitemap.xml/route.ts`) and linked from `llms.txt` and from `/docs/connect/other` (the page about headless agents).
- [ ] `marketing-links` and `pricing` web tests pass; light and dark screenshots at desktop and phone width are attached to the PR.
- [ ] The `post-validator` returns PASS on the final text before it merges.

## Open questions

1. **GitHub quotes.** Re-fetched and matching on 2026-12-02 (G1 to G13), but through a summarising fetch tool and with no page date. A `researcher` records them from the pages before the issue can become `ready`.
2. **Free plan and agents.** A grep over `apps/` and `packages/` for an agent or key limit found none (not exhaustive). The page says nothing about it; the "Try it" line assumes a free account can create an agent key. Worth one click-through before the page ships.
3. **Named CI use.** Only plain MCP requests and Shoko's own smoke test were run (S13). The page says so. If the marketer wants to name a CI product, someone must run it first.
4. **Key expiry.** The verifier and `createAgentApiKey` support `expiresAt` (S7), but the dashboard does not offer it. A product issue ("optional expiry for agent keys") would change this page; the marketer may want to file it.
5. **Secret scanning.** `packages/auth/src/constants.ts:13` says the `shk_` prefix "enables secret scanning later"; nothing is registered today. The page does not claim it and must not.
6. **Notion, Linear, Jira, Confluence.** Left out on purpose: they take a pasted token and are untested against the real services (`kb/marketing/audience.md:13`). The page is about repositories only.
7. **Overlap with #138.** Both pages touch `sitemap.xml/route.ts` and `llms.txt/route.ts`; a rebase settles it.
8. **Audience.** Segment 2 (`kb/marketing/audience.md:36-46`), ranked second. Its test A6 (does anyone use an agent API key) has no result yet; the owner may want that before spending a PR on it.
9. **Endpoint literal.** The copy types `https://mcp.stillshoko.com/mcp`; the docs use the `{{mcp}}` placeholder. The implementer should use whatever the marketing pages use for the endpoint, so the page follows the canonical host.

## Opus review 2026-12-02

Method: every Shoko sentence re-read against the file:line in this worktree (`origin/main` `4079560`); every GitHub quote re-fetched from docs.github.com with WebFetch; #138 re-read with `gh issue view 138 --comments`. Verified means read in code, docs or a recorded production run; inferences are listed in the GitHub table's note and as S16.

Defects found and fixed (17):

| # | Defect in the sonnet draft | Kind | Fix |
|---|---|---|---|
| 1 | "The identity belongs to the organization, so it keeps working when the person who made it leaves": the keys of a removed member are revoked by default (`teams-and-access.md:41`, D17 `decisions.md:73`, production `kb/infra.md:1217`). Set against "your job stops" for tokens, it overstated the advantage | Misleading | Says both cases: leaving on one's own keeps keys; removal revokes them unless unticked |
| 2 | Step 1 said the GitHub App "ticks the repositories you choose" | False | You choose repositories on GitHub, then tick them in Shoko (`sources/github.md:14-17`) |
| 3 | Step 1 omitted that installing in a GitHub organization needs an organization owner (`sources/github.md:21`) | Omission a reader hits | Added, then removed 2026-12-07: the rule has no source (M-029) |
| 4 | Step 2 omitted that only owners and admins manage agents (`agents.ts:104,219`) | Omission | "As an owner or admin" |
| 5 | Step 2 did not warn that agents are not in Everyone, to which new libraries go by default; the commonest reason for an empty `list_libraries` | Omission | Added (`teams-and-access.md:31,33`) |
| 6 | Rate limit gave only the per-agent bucket; the per-organization bucket (300, 5 a second) binds many jobs in one organization | Omission | Added (`rate-limit.ts:14,21`, now verified in code, not only docs) |
| 7 | "We have run ... not with every CI product or agent framework" implied some were tested | Implies a test not run | "We have tested the key path against production with plain MCP requests only, not with an agent framework." Names no CI system either way: "never inside a CI system" would be false, because the Deploy workflow's smoke test sends the `release-smoke` key from a CI runner (`kb/infra.md:401`) |
| 8 | "The cost is that you build and keep the minting step": unsourced | Unsourced | Cut; replaced by G9 ("you must have a private key and the ID of your GitHub App") and G8 (JWT, 1-hour token) |
| 9 | "nothing long-lived is in the job except the app's credentials": understates that the private key is a long-lived secret in the job | Misleading | "Its private key is the long-lived secret." |
| 10 | "This is GitHub's own route": unsourced | Unsourced | Replaced by GitHub's own sentence (G6) in option 1, and "for many jobs it is the right answer" in option 2 |
| 11 | "The fastest" (fine-grained token): an unmeasured comparison | Number or ranking not measured | "Nothing to build or host." |
| 12 | "Choose it when ... there are few of them": no source for a count limit (GitHub names a limit of 50 tokens, not of repositories) | Unsourced | Cut; "Choose it for a short-lived job, or when one person can own the credential." |
| 13 | "Your job stops the day that person leaves": GitHub says "if the user loses access" | Overstated | "When that person leaves the organization, the job stops," after the quote (inference (c)) |
| 14 | Lifetime cell: "unless your organization blocks it"; GitHub says "organization or enterprise owner", and that infinite is allowed, not the default | Imprecise | "You choose; no expiry unless an organization or enterprise policy caps it" |
| 15 | "Clone, read any branch" for tokens, and "twenty keys to place and rotate" for deploy keys: no GitHub source; deploy keys do not expire, so "rotate" is a policy, not a need | Unsourced | Cells now "Clone" (G7, G10); "Twenty repositories need twenty key pairs" (G13) |
| 16 | Prices and free-plan figures typed as numbers on the page ($5, $8, $12, 100 MB, 3) | Against #138's criterion | Placeholders in the copy |
| 17 | JSON config shown without the docs' caveat that key names vary by client (`other.md:46`), and no raw request for a script; plus the Voyage line left out that semantic and hybrid queries are sent too (`security.md:59`) | Omission | The four request lines from `other.md:33-38` added; the JSON replaced by a link to `/docs/connect/other` (which carries the caveat), also to fit 1,100 words; Voyage line completed; hosting region added |

Also corrected in the tables: S6 and S9 were split by fact; S22 and S24 (carried from #138 unread) re-read; the meta description changed "many GitHub repos" to "GitHub repositories" (deploy keys reach one) and is 148 characters; the GitHub table now holds G1 to G13 with the sections, including the three new quotes (G6, G9, G10/G13).

Checked and true as drafted: the `shk_` format and once-only display, Bearer dispatch, `libraries:read` as the only scope, revocation and agent status checked on every request, no expiry from the dashboard, the five read-only tools, two GitHub App permissions, default branch and 1 MB, per-library access, no SOC 2, no GitLab, Bitbucket or GitHub Enterprise Server connector, the `Start free` target and the contact address, the title template. No "setup call", no avoid-words, no exclamation marks, no criticism of GitHub (its own listed drawbacks are quoted, not judged), no secret-scanning claim.

Open for the `researcher` (record in `kb/research/`, a kb-only PR, before this issue is `ready`): G1 to G13 verbatim from the pages, with section and date, and a source for inferences (d), (f) and (h) if one exists; otherwise the marketer cuts those words.
