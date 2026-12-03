Filed by: marketer, https://claude.ai/code/session_01FFhAckbEqAVM1Q2hpzQtiT

> Superseded 2026-12-02: this text was filed as issue #138; the issue (with its triage criteria) is authoritative. Truth check 2026-12-02: the Shoko claims and their file:line proofs below still hold; the stale words are in the triage criteria on #138 ("black and white only"; the look is warm paper and ink since PR #261) and the `kb/infra.md:767` and `:815` references (that file has grown: the Claude Code runs are now under "Verified on 2026-11-22" near lines 1150 and 1237, and again with 2.1.334 under "Verified on 2026-12-02 UTC").

# New problem page: "Claude Code across many repos: three ways"

Label: `marketing`. Drafted 2026-11-27. Nothing on the site has been changed; this issue holds the full copy for an implementer to build.

## Summary

Add one public page that answers the query "how do I make Claude Code see my other repos" by comparing three real options: Claude Code's own multi-directory support, a workspace-root repo, and a hosted read-only index over MCP (Shoko). Shoko is one of three, with its real downsides and a "when not to use Shoko" list. Audience: engineering leads of 5 to 50 person teams on Claude Code with code in many GitHub repositories (`kb/marketing/audience.md`, segment 1). One call to action: start free.

- Title: page part `Claude Code across many repos: three ways` (41 characters); the marketing layout's template `%s · Shoko` (`apps/web/app/(marketing)/layout.tsx:10`) renders `<title>` as `Claude Code across many repos: three ways · Shoko` (49 characters).
- Meta description (153 characters): `How to make Claude Code see other repositories: --add-dir, a workspace-root repo, or a hosted read-only index over MCP. Trade-offs of each, with sources.`
- Slug: `/claude-code-multiple-repos` (matches the words people search; the working title stays the H1).
- Page copy length: 929 words (see Acceptance criteria).

## Where it goes

Existing marketing routes are single top-level pages under `apps/web/app/(marketing)/`: `/pricing`, `/changelog`, `/connect`, plus `/docs/...` for help and `/{terms,privacy,security,...}` for legal (`content.ts:150` lists the legal slugs). A problem page is neither help nor legal, so:

- Proposal: a new route `apps/web/app/(marketing)/claude-code-multiple-repos/page.tsx`, rendered like `pricing/page.tsx`, with `pageMetadata({ title, description, path: "/claude-code-multiple-repos" })` from `_lib/metadata.ts` (canonical URL). It sits under the marketing layout, which mounts `SourceCapture` (`layout.tsx:27`), so a visitor who lands with `?ref=` is attributed as on any marketing page. The implementer may instead choose a markdown file in `apps/web/content/` with a new loader; either is fine if the URL stays the same.
- Sitemap: add the path to the `fixed` list in `apps/web/app/(marketing)/sitemap.xml/route.ts:4`.
- `llms.txt`: add a link to the page (a new section such as "Guides", or under "Documentation") in `apps/web/app/(marketing)/llms.txt/route.ts`. That file links to `.md` versions; the implementer decides whether to serve a markdown copy through the existing `md` route or link the HTML page.
- Inbound links: one link from the home page footer (the home page has no alternatives section today) and one from `/docs/quickstart`. Do not add it to the main nav until the owner decides.
- Tests: run the web tests `marketing-links` and `pricing` after the change (`shoko-docs`).
- Call to action: the internal button goes to `/sign-up`, as on the home page (`page.tsx:72`). The `?ref=<tag>` convention (`kb/launch/first-week.md:45`: lower case, `[a-z0-9_-]`, at most 64 characters, one tag per listing or post) is for links shared outside the site; when the marketer shares this page, the link is `https://stillshoko.com/claude-code-multiple-repos?ref=<channel>`. No ref is added to the on-site button (see Not verified).

## Page copy

````markdown
# Claude Code across many repos: three ways

By default, Claude Code reads the folder you start it in. If your code lives in more than one repository, the agent changes one service without knowing how another calls it. Three ways to close that gap, and where each one stops.

## At a glance

| | 1. `--add-dir` | 2. Workspace-root repo | 3. Hosted index over MCP (Shoko) |
|---|---|---|---|
| Setup | A flag, a command or a settings key | A parent folder or meta-repo with submodules or a clone script, plus a `CLAUDE.md` map | Tick repositories in a GitHub App, add one MCP link, sign in |
| Best for | Two or three repos cloned on one machine | A fixed set of repos that change together | Many repos, a whole team, bots without a person's token |
| Misses | Repos nobody cloned; docs and tickets | The same, and the map goes stale | Other branches, uncommitted work, writes; lags by the sync interval |
| Extra cost | None | None, plus upkeep | Free to 100 MB and 3 libraries, then $5, $8 or $12 per GB a month, $5 minimum |
| Freshness | Your disk | Your last pull | Daily on free; hourly or every 5 minutes on paid |
| Code location | Your machine | Your machine | Your machine, plus a copy of the text in Shoko's search index (turbopuffer) |

## 1. Claude Code's own multi-directory support

Start with `claude --add-dir ../other-repo`, run `/add-dir` inside a session, or list paths under `permissions.additionalDirectories` in a settings file. Claude can then read and edit files there, under the same permission rules as the folder you started in ([permissions](https://code.claude.com/docs/en/permissions#working-directories)).

It grants file access, not configuration. Directories in the settings key load no configuration at all. With `--add-dir` or `/add-dir`, skills, commands and subagents load, but the directory's `CLAUDE.md` loads only if you set `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` ([what loads](https://code.claude.com/docs/en/permissions#additional-directories-grant-file-access-not-configuration)).

Good: no extra cost, always current, and Claude can edit across repos. Limits: each repository must already be cloned on the machine of every engineer who needs it, relative paths in a committed setting assume the same layout, and it covers code on disk, not your wiki or tickets.

## 2. A workspace-root repo

Make a parent folder or a meta-repo. Add the repositories as submodules or with a clone script. Write a root `CLAUDE.md` that says what each repo is and which calls which. Start Claude Code at the root. It loads `CLAUDE.md` files from the working directory and every parent at launch, and each subdirectory's file on demand ([large codebases](https://code.claude.com/docs/en/large-codebases#layer-claude-md-files-by-directory)).

Good: one place, no new vendor, and Claude can edit and run tests across repos. Limits: the map is prose that someone must keep true, submodule pins fall behind unless someone updates them, every laptop holds every repository, and the checkout grows with each repo you add.

## 3. A hosted read-only index over MCP

Shoko keeps a searchable copy of the text of your repositories and gives your agent one remote MCP link.

1. In Shoko, add a GitHub library: install the Shoko GitHub App on your account or organization and tick the repositories. Each becomes a library. No token is pasted.
2. Run `claude mcp add --transport http shoko https://mcp.stillshoko.com/mcp`, then `/mcp` in Claude Code and sign in.
3. The agent gets five read-only tools: `list_libraries`, `glob`, `grep` with line numbers, `search` (keyword, semantic or hybrid) and `read` by line range. `glob`, `grep` and `search` run across every library the agent may read. Nothing is cloned.

Good: repositories are added once for the whole team; each engineer adds the link and signs in. The same tools work over every repo, and a headless bot can use its own API key. Notion, Linear, Jira and Confluence can be added too, each with a pasted API token; Shoko never writes with it.

What it costs and misses, plainly:

- It is an index, not a live query. A library syncs daily on the free plan, hourly or every 5 minutes on paid plans. `list_libraries` shows `last_synced_at`.
- Only the default branch, and only text files up to 1 MB. Lockfiles and dependency or build directories are skipped. Issues, pull requests, submodules and symbolic links are not indexed.
- It reads and never writes.
- It does not mirror GitHub's repository permissions. Anyone granted a library can search all of it.
- A copy of the text is stored at turbopuffer, and Voyage AI computes its embeddings. Shoko is run by one person, has no SOC 2 report and no uptime guarantee.
- Free: 100 MB and 3 libraries, no card. Paid: $5, $8 or $12 per GB of text a month by sync frequency, $5 monthly minimum, no seats.

## When not to use Shoko

- Two or three repos on one laptop: use `--add-dir`. It costs nothing and reads your disk as it is.
- You need writes, other branches or uncommitted changes: use the local checkout.
- You need GitHub's repository permissions mirrored automatically: in Shoko you grant each library to groups yourself.
- Policy forbids a third-party copy of source code.
- Your code is on GitLab, Bitbucket or GitHub Enterprise Server: there is no connector.

The ways combine. Work in the repos you edit, add a close sibling with `--add-dir`, and let the agent search the rest through the index.

## Try it

Add two repositories, give your agent the link, and ask a question that spans both.

[Start free](/sign-up)

Questions: hello@stillshoko.com
````

## Proof (Shoko claims)

| Claim on the page | Proof (file:line) |
|---|---|
| Hosted searchable copy of the text; the copy lags the source by up to the sync interval | `apps/web/content/docs/sync-and-limits.md:8` |
| `glob`, `grep` and `search` run across every library when `library` is left out; `read` needs it | `apps/web/content/docs/tools.md:18` |
| Five read-only tools with those names; `grep` with line numbers; `search` keyword, semantic or hybrid; `read` by line range | `apps/web/content/docs/tools.md:8-16` |
| Tools annotated read-only in code | `packages/mcp-tools/src/server.ts:97` (`readOnlyHint: true`) |
| `list_libraries` returns `last_synced_at` to show freshness | `apps/web/content/docs/tools.md:59` |
| Each repository becomes a library; added through the Shoko GitHub App; no token | `apps/web/content/docs/sources/github.md:8-12` (steps 1 to 4 at lines 12-18) |
| App reads contents and metadata only, no write access; Shoko never writes to GitHub | `apps/web/content/docs/sources/github.md:33,40` |
| Default branch only | `apps/web/content/docs/sources/github.md:8,27` |
| Skipped: files over 1 MB, lockfiles, dependency and build directories, symbolic links, submodules; issues, pull requests not indexed | `apps/web/content/docs/sources/github.md:50,51,53,55,57` |
| Connect command and `/mcp` sign-in in Claude Code | `apps/web/content/docs/connect/claude-code.md:19,22`; endpoint `https://mcp.stillshoko.com/mcp` as in `kb/infra.md:767` |
| Claude Code connect run against production (real OAuth client, five tools used, correct cited answer) | `kb/infra.md:767`, `kb/infra.md:815` |
| Bot can use its own key (agent identity, `shk_` key) | `apps/web/content/docs/teams-and-access.md:39` |
| Notion, Linear, Jira and Confluence take a pasted API token; Shoko never writes to sources. Not "read token": the Atlassian token is a plain, unscoped token with "the same access as the account that created it" | `apps/web/content/docs/sources/{notion.md:14,linear.md:13,jira.md:17-19,confluence.md:17-19}`; `apps/web/content/pages/security.md:12,51` |
| Free 100 MB, 3 libraries, daily sync, no card | `apps/web/content/pages/pricing.md:18`; values `packages/billing/src/units.ts:76-80` |
| $5 / $8 / $12 per GB per month by frequency; $5 monthly minimum; no seats | `apps/web/content/pages/pricing.md:9-14,19,25`; values `packages/billing/src/units.ts:18-22,34` |
| Hourly and every-5-minutes need a paid plan | `apps/web/content/docs/sync-and-limits.md:20` |
| Does not mirror GitHub's repository permissions; anyone granted a library can search all of it; grants are per library, to groups | `apps/web/content/docs/sources/github.md:67`; `apps/web/content/docs/teams-and-access.md:13-15,51` |
| Each engineer adds the link and signs in (libraries are set up once per organization) | `apps/web/content/docs/connect/claude-code.md:19-24`; `apps/web/content/docs/teams-and-access.md:45` |
| Copy of the text at turbopuffer; Voyage AI computes embeddings | `apps/web/content/pages/security.md:59` |
| No SOC 2; one person; no uptime guarantee | `apps/web/content/pages/security.md:79,81` |
| No GitLab, Bitbucket or GitHub Enterprise Server connector (the five sources are GitHub, Notion, Linear, Jira, Confluence; GitHub is github.com only) | directory `apps/web/content/docs/sources/` lists exactly `confluence, github, jira, linear, notion`; `apps/web/content/docs/tools.md:57`; the GitHub API base is hard-coded `https://api.github.com` (`packages/connectors/src/github.ts:47`, `github-app.ts:24`) |
| Contact line | `apps/web/app/(marketing)/_lib/site.ts:48` |
| "Start free" button to `/sign-up` | `apps/web/app/(marketing)/page.tsx:72-73` |
| "Policy forbids a third-party copy of source code" as a disqualifier | `kb/marketing/audience.md` (segment 1, "Disqualifiers"); the data location is `security.md:59` |

Vocabulary check against `kb/marketing/messaging.md` and `brand.md`: none of "real-time", "permission-aware", "knowledge base", "AI-powered", "enterprise search", "secure", "seamless", "powerful", "in minutes" appear; "live" appears only as "not a live query" (the messaging objection answer's own words). Prices as in `pricing.md`; no "setup call" or demo offer.

## Sources (external claims, all read 2026-11-27)

| Claim | URL | Exact quote |
|---|---|---|
| Three ways to add a directory | https://code.claude.com/docs/en/permissions.md (section "Working directories") | "**During startup**: use `--add-dir <path>` CLI argument"; "**During session**: use `/add-dir` command"; "**Persistent configuration**: add to `additionalDirectories` in settings files" |
| Default access is the launch folder | same section | "By default, Claude has access to files in the directory where you launched it." |
| Same permission rules as the primary directory | same section | "Files in additional directories follow the same permission rules as the original working directory: they become readable without prompts apart from the network path check, and file editing permissions follow the current permission mode." |
| File access, not configuration | https://code.claude.com/docs/en/permissions.md (section "Additional directories grant file access, not configuration") | "Adding a directory extends where Claude can read and edit files. It doesn't make that directory a full configuration root: most `.claude/` configuration is not discovered from additional directories, though a few types are loaded as exceptions." |
| Settings key loads nothing | same section | "Directories listed in `permissions.additionalDirectories` in a settings file grant file access only and don't load any of the configuration below." |
| Skills, commands, subagents load from `--add-dir`; CLAUDE.md only with the variable | same section, table | Skills: "Yes, with live reload"; commands: "Yes, without live reload"; subagents: "Yes, without live reload"; "CLAUDE.md files, `.claude/rules/`, and `CLAUDE.local.md`": "Only when `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` is set." |
| CLAUDE.md from added directories not loaded by default | https://code.claude.com/docs/en/memory.md (section "Load from additional directories") | "By default, CLAUDE.md files from these directories are not loaded." |
| `--add-dir` flag definition | https://code.claude.com/docs/en/cli-reference (flags table) | "Add additional working directories for Claude to read and edit files. Grants file access; Claude Code doesn't discover most `.claude/` configuration from these directories. Validates that each path exists as a directory." |
| Same mechanism covers another repository; relative paths resolve against the start directory | https://code.claude.com/docs/en/large-codebases.md (section "Grant access across packages or repositories") | "The same mechanism grants access to a separately checked-out repository."; "Relative paths resolve against the directory you start Claude from." |
| CLAUDE.md loading from the working directory, parents and subdirectories (workspace root) | https://code.claude.com/docs/en/large-codebases.md (section "Layer CLAUDE.md files by directory") | "Claude Code loads every CLAUDE.md file from your working directory and every parent directory at launch, then loads each subdirectory's file on demand." |
| Team can commit `additionalDirectories` | same page, "Grant access across packages or repositories" | "For sibling directories that everyone in this area needs, commit `additionalDirectories` to `.claude/settings.json`." |
| Trust prompt on `--add-dir` | https://code.claude.com/docs/en/permissions.md ("Working directories", note) | "If you use `claude --add-dir` or `/add-dir` in an interactive terminal session to add a folder your workspace trust doesn't cover, Claude Code asks you to trust it first. Requires Claude Code v2.1.326 or later." (not used in the page copy; context for the implementer) |

Claude Code docs also describe, on large-codebases.md, exposing an existing code index as an MCP tool: "if your organization already runs a code search or RAG index over the repository, expose it as an MCP tool so Claude queries it instead of reading files directly". Not quoted on the page; it supports option 3 as a pattern the docs themselves name.

## Acceptance criteria

- [ ] Page at `/claude-code-multiple-repos` renders the copy above with `<title>` exactly `Claude Code across many repos: three ways · Shoko` (49 characters) and the meta description of 153 characters; canonical URL set.
- [ ] H1 is the working title; the comparison table renders and is readable at phone width and by keyboard; black and white only, per the UI canon.
- [ ] Page copy is 600 to 1,100 words (the fenced markdown block only); state the count in the PR.
- [ ] Every Shoko claim matches the Proof table; every Claude Code claim matches the Sources table. The three links to code.claude.com resolve to the named sections. A reviewer re-reads the Claude Code docs pages on the day of the PR and updates any sentence that changed.
- [ ] None of the words in `messaging.md` "Vocabulary" (avoid column) appears; no customer count, no "in minutes", no setup call or demo offer.
- [ ] Prices appear only as `pricing.md` states them; prefer the `{{rateDaily}}` style placeholders if the page is built from markdown, so they cannot drift.
- [ ] The only call to action is "Start free" linking to `/sign-up`; `hello@stillshoko.com` appears once as a plain line.
- [ ] Path added to the sitemap (`sitemap.xml/route.ts`) and linked from `llms.txt`.
- [ ] `marketing-links` and `pricing` web tests pass; a screenshot at desktop and phone width is attached to the PR.
- [ ] The `post-validator` agent returns PASS on the final text before the page merges (it is outgoing public text; `kb/marketing/guardrails.md`).

## Not verified

- Attribution: the marketing layout mounts `SourceCapture` (`apps/web/app/(marketing)/layout.tsx:27`), which remembers `?ref=` from the landing URL for the tab, first touch wins. Not checked: whether `/sign-up` (outside the marketing layout) would also read a `?ref` put on the internal button, so none is proposed. Sign-ups that start on this page are attributed only when the visitor arrived with a `?ref=`.
- "Work in the repos you edit, add a close sibling with `--add-dir`, and let the agent search the rest through the index" is a suggestion, not a tested workflow and not a Claude Code recommendation. No "many teams" claim is made.
- "Each repository must already be cloned on the machine of every engineer who needs it" and "relative paths in a committed setting assume the same layout" are inferences from the docs ("Relative paths resolve against the directory you start Claude from"), not quoted statements.
- Workspace-root details ("submodule pins fall behind", "the checkout grows") are general engineering experience, not sourced; no numbers are claimed.
- Starting Claude Code at a parent folder that is not itself a repository: the docs I read describe a repository root and a monorepo; I applied the quoted CLAUDE.md loading rule to a parent folder by inference.
- Notion, Linear, Jira and Confluence: described only as the product docs present them (pasted API token). The first draft said "pasted read token"; that is false for Jira and Confluence, whose plain Atlassian token carries the full access of its account (`jira.md:17-19`). `kb/marketing/messaging.md` ("Objections", Linear/Notion/Jira/Confluence row) says "a pasted read token" too and should be corrected. They are tested only against recorded HTTP, never against the real services (`kb/marketing/audience.md`). The page makes no claim that they work in production.
- Shoko with MCP clients other than Claude Code: not mentioned on the page; only Claude Code has been run against production.
- The Claude Code documentation changes often (it showed version-gated features up to v2.1.326 and later). The quotes were read on 2026-11-27 and can drift.
- GitLab and Bitbucket "no connector" rests on the absence of a source page; GitHub Enterprise Server rests on the hard-coded `api.github.com` base. GitHub Enterprise Cloud with data residency (`*.ghe.com`) is not named on the page; by the same code it is not supported either.
- Word count was done by script on the fenced block (whitespace-separated tokens), not by the site's renderer.
