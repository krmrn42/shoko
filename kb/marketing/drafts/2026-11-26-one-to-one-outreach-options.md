# One-to-one outreach: options for the owner

- Channel: one-to-one outreach
- Audience: segment 1 in `audience.md` (lead of a small team on Claude Code with 4+ GitHub repositories)
- Goal: first conversations that test A1 to A6, then first activated and paying organizations, without public posting by the owner
- Required approval: owner decision
- Status: Parked until January 2027 (owner decision 2026-11-27: "I won't do the outreach now"; inbound only until at least 2026-12-31). Not rejected; revisit in the January plan. The body below is kept unchanged as the record.
- Facts changed since (truth check 2026-12-02): dev.to publishing is stopped pending N-22 (play 2's optional article); the 2026-11-30 start date in "Recommendation" has passed unused; play 4 still waits on a classic `public_repo` token (N-17). Not superseded otherwise; message wording follows the owner's 2026-11-30 "AI agent" rule (#91).
- Owner correction 2026-11-27: there is no "setup call" (play 2 below). Shoko is self-serve; a talk someone asks for is a sales conversation, and requests go to `hello@stillshoko.com` as a plain contact line.

## The bar, in the owner's words

"No cold outreach for now, unless … a perfect segment and a perfect message." "It works when the problem matches 100%." "Talking professionally 1-1 is totally acceptable." Public forums: no. Warm notes: only to software engineers the owner knows. The agent sends nothing in the owner's name; Shoko Bot DMs no one who did not ask.

Test used for every play below: the recipient has shown **in public and recently** the exact problem Shoko solves today (agent blind to sibling GitHub repos, or a vendor MCP server failing at cross-repo search), on a path Shoko has proven (GitHub + Claude Code), and can be reached without breaking a platform rule.

## What the search found (read 2026-11-26)

Verified facts. Thread URLs show the **kind** of signal; no person is named or listed here.

| # | Fact | Source |
|---|---|---|
| F1 | Claude Code feature request for multi-repo workspaces; closed | https://github.com/anthropics/claude-code/issues/35362 (opened 2026-03-17) |
| F2 | Open request: honour each child repo's settings when Claude Code runs in a parent folder of several repos | https://github.com/anthropics/claude-code/issues/104599 (opened 2026-10-23, updated 2026-11-24) |
| F3 | Open: `@` file autocomplete ignores folders added with `--add-dir` | https://github.com/anthropics/claude-code/issues/75755 (updated 2026-11-24) |
| F4 | `gh search issues --repo anthropics/claude-code "multi-repo" --created ">=2026-10-27"`: 32 hits; by title about 4 concern work across several repos, the rest are noise | gh CLI, 2026-11-26 |
| F5 | GitHub MCP server: "Limit Code Search by Owner/Repo" (closed); "No built in safeguard against getting rate limited" (open). Only 1 `search_code` issue opened since 2026-08-27 | https://github.com/github/github-mcp-server/issues/733, https://github.com/github/github-mcp-server/issues/2037 |
| F6 | Atlassian Rovo MCP: 429s on Confluence far below the expected rate (open) | https://github.com/atlassian/atlassian-mcp-server/issues/171 (updated 2026-09-28) |
| F7 | Copilot users ask for cross-repo context in a polyrepo (2 threads, March 2026, quiet since) | https://github.com/orgs/community/discussions/190627 |
| F8 | Blog post: a team keeps a hand-maintained workspace-root repo, repo manifest and layered `CLAUDE.md` so Claude Code knows the other repos | https://dev.to/javatarz/structuring-claude-code-for-multi-repo-workspaces-4147 (2026-03-26) |
| F9 | Other multi-repo posts are by people who built their own tool (2026-07-12) or work solo | https://dev.to/firespark/agent-works-one-repo-at-a-time-work-doesnt-3588 |
| F10 | dev.to API, tag `claudecode`, articles 2026-10-29 to 2026-11-27 (up to 600): no title about working across several repos | `https://dev.to/api/articles?tag=claudecode` |
| F11 | `gh search code "atlassian" "github" --filename .mcp.json`: 20+ hits; the first five are plugin bundles and example configs, not team configs | gh CLI, 2026-11-26 |
| F12 | GitHub AUP 7: "You may not use information from the Service … for spamming purposes, including for the purposes of sending unsolicited emails to users." AUP 10: no "excessive bulk content in issues" | https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies |
| F13 | CAN-SPAM: "The law makes no exception for business-to-business email." True headers, honest subject, say it is an ad, postal address, opt-out honoured within 10 business days | https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business |
| F14 | LinkedIn User Agreement 8.2: do not "Use bots or other unauthorized automated methods to access the Services … send or redirect messages" | https://www.linkedin.com/legal/user-agreement |

Inferences (not verified):

- I1. Exact-match public signals exist but are rare: about 1 to 3 a week across all sources, most from solo developers whose repos are already cloned (`--add-dir` solves it for them).
- I2. Germany requires prior consent for B2B commercial email (UWG 7(2)); other EU states differ (secondary sources only, e.g. e-recht24.de; not legal advice).
- I3. People who file a vendor issue want the vendor to fix it; a product pitch in reply reads as spam.
- I4. Reply and conversion rates below are guesses with no baseline.

## Plays, ranked

### 1. Feedback chats with engineers the owner knows (the owner's own ground)

| Field | Content |
|---|---|
| Trigger and how to find it | The owner knows the person, they are a software engineer, and their team works in 4+ GitHub.com repos with Claude Code or Cursor. The owner checks from memory; the agent gets no names. |
| Why the match is exact | Not public; the owner knows the setup. A1 and A4 are tested on real teams, not guessed. |
| Channel, who sends | The owner, in whatever channel they already use with that person; then a 15-minute screen share. |
| Message (owner, 51 words) | "Hi <name>, I built Shoko: one MCP link that lets your AI agent grep and search all of a team's GitHub repos, read-only. I'd value your honest critique, not a sale. If your team works across several repos, could I show it to you for 15 minutes this week or next?" |
| Agent vs owner | Agent: script, note template, coding notes into evidence. Owner: picks people, sends, runs the chat. Owner time: about 1 h a week (2 chats + notes). |
| Volume | 2 a week for 4 weeks: 8 chats. |
| Compliance | Personal note to an acquaintance; no list, no bulk, no automation. A follow-up only if they asked for one. |
| Metric, sample, stop | Judge at 8 chats: how many would add 2+ repos (A1); how many sign up and connect a repo within 7 days. Stop if fewer than 2 of 8 would add 2+ repos: the problem is not felt in this network. |
| Embarrassment risk | A friend feels sold to. Avoided: ask for critique, never for money; no chasing; they can ask to delete their org at any time. |

15-minute script:

| Minute | Show or ask |
|---|---|
| 0 to 2 | "Tell me how your agent works today when a change touches two repos." Listen. |
| 2 to 8 | Show: paste the connect line in Claude Code; `list_libraries`; `grep` a symbol defined in repo B from a session in repo A; a `search` for a concept; the groups and API key screen. Use only repos the owner is happy to show (question Q2). |
| 8 to 14 | The 5 questions below. |
| 14 to 15 | "Would you try it on two non-sensitive repos?" Accept a no. |

| Q | Question | Tests |
|---|---|---|
| 1 | "The last time your agent needed code from another repo, what did you do?" | A1: the pain is real and frequent |
| 2 | "Which repos would you add on day one, and how many?" | A1, A2: 4+ crosses the free plan |
| 3 | "Would you connect private repos to a one-person vendor with no SOC 2? What would you need first?" | A4 |
| 4 | "Where do you look when you want a new MCP server?" | A3 |
| 5 | "Do you run an unattended agent (CI, Slack bot) that reads repos or docs? Whose token does it use?" | A6 |

Notes into evidence: the agent emails the owner a template with one row per chat: date, Q1 to Q5 as a code (`yes` / `no` / `other`), repo count as a number, at most one short quote with no name, company, repo or product names. The owner pastes rows back; the agent stores only counts and quotes in `metrics.md` ("A1: 5 of 8 hold"). No names, companies or contact details in the repo.

### 2. Make them come to us: a public recipe with an opt-in setup call (agent alone)

| Field | Content |
|---|---|
| Trigger and how to find it | None: no outbound message. People searching "Claude Code multiple repos" (the F1 to F3 and F8 problem) find a useful page. |
| Why the match is exact | Only people with the problem read a page about it, and only those who want help ask for a call. |
| Channel, who sends | The README of the public repo `stillshoko/mcp` (M-004) and one problem page (M-013): "Claude Code across many repos: three ways". Honest trade-offs: `--add-dir` (local, free), a workspace-root repo with a manifest (the F8 pattern), a hosted index (Shoko). Optional: Shoko Bot writes the same how-to on dev.to without promoting Shoko (dev.to's AI rule, `persona.md`). Call requests reach the owner, who answers 1:1 only those who asked. |
| Message (brand voice, call-to-action; withdrawn, there is no setup call) | "Four or more repos and an AI agent? Ask for a 15-minute setup call. We connect your repos with you, read-only, and you tell us what broke. <address>" |
| Agent vs owner | Agent: writes README, page copy (as a `marketing` issue), dev.to article; watches traffic. Owner: creates the repo (N-10), merges the page, answers requests. Owner time: 30 min once, then up to 1 h a week if calls come. |
| Volume | Unknown (inference: 0 to 2 requests a month at first). |
| Compliance | Inbound, so no anti-spam rule applies. dev.to: AI text disclosed, no promotion. Page claims from `messaging.md` "Proof" only. |
| Metric, sample, stop | Call requests and sign-ups with `ref=gh-readme` or `ref=devto`. Judge after 8 weeks or 500 README views (GitHub traffic). Stop the call offer at 0 requests; keep the page. |
| Embarrassment risk | Low. A page comparing ways honestly is reference material, not an ad. |

### 3. Cold 1:1 to authors of a recent write-up of a hand-built multi-repo workaround

| Field | Content |
|---|---|
| Trigger and how to find it | A post (blog, dev.to, Medium) of 45 days or less where the author describes **their team** keeping Claude Code aware of 4+ GitHub.com repos **by hand**: clones, workspace-root repo, manifest, `CLAUDE.md` lists. Kind: F8. Excluded: authors selling or maintaining their own tool, solo setups, GitLab or Bitbucket (F9). Agent's weekly sweep: dev.to API tag `claudecode` and `ai`, title filter `repo|polyrepo|microservice`; web search `"Claude Code" "multiple repositories" OR polyrepo` limited to the past month. |
| Why the match is exact | They wrote down the problem and the maintenance cost of their workaround; Shoko replaces the manifest with a hosted index on the proven path. |
| Channel, who sends | The owner, by hand: a LinkedIn message, or the contact address the author publishes for professional contact. Never an address taken from GitHub (F12). Never automated (F14). |
| Message (owner, 57 words) | "Hi <name>, I read your post "<title>". The repo manifest you maintain by hand is the problem I work on. I built Shoko, a hosted read-only index, so an AI agent can grep and search every GitHub repo through one MCP link. Would you try it on two non-sensitive repos and tell me where it falls short?" |
| Agent vs owner | Agent: sweep, 5-point check, at most 2 candidates a week to the owner by email (URL and pass/fail only; nothing stored in the repo). Owner: reads the post, writes one line about it, sends. Owner time: about 30 min a week. |
| Volume | 0 to 2 a week (F10, I1). |
| Compliance | One message, no follow-up. Email: accurate sender, honest subject, postal address, an opt-out line, honoured in 10 business days (F13). EU: LinkedIn only; no email to Germany or Austria (I2). |
| Metric, sample, stop | Positive replies (agree to try or to talk). Judge at 10 sent. Stop below 2 of 10, or at once on one "spam" reply. |
| Embarrassment risk | Pitching a tool builder, or a hobby setup. Avoided by the 5-point check and the owner reading every post first. |

### 4. Fallback: Shoko Bot answers the exact question in the public thread

| Field | Content |
|---|---|
| Trigger and how to find it | Open GitHub issue or discussion of the F2, F3, F5 kind, found by the `gh search issues` queries in F4 and F5, updated within 14 days. |
| Why the match is exact | The asker states the problem; but on vendor trackers they ask the vendor (I3). |
| Channel, who sends | Shoko Bot's GitHub machine account (`persona.md`), after `post-validator` PASS. The owner never posts. |
| Message (brand voice) | Knowledge only on vendor trackers (anthropics, github, atlassian, makenotion): the workaround that works today. A disclosed mention only in community repos where it is the direct answer, starting "Disclosure: this is Shoko's account." |
| Agent vs owner | Agent alone after N-05. Owner time: 0. |
| Volume | 1 to 2 a week, under `persona.md` caps. |
| Compliance | GitHub AUP 10 on bulk content in issues (F12); 9 in 10 posts without a mention. |
| Metric, sample, stop | Thumbs-up or a reply from the asker; sign-ups with `ref=gh`. Judge at 10 answers. Stop in a repo on any maintainer warning. |
| Embarrassment risk | A product plug in Anthropic's or GitHub's tracker. Avoided: no mention there at all. |

### Considered and rejected

| Idea | Why not |
|---|---|
| Find ICP on LinkedIn, short problem-first note | What the owner says lands in 3 to 5 inboxes a day; no public signal of the exact problem. |
| Contact owners of public `.mcp.json` files wiring several vendor servers | F11: mostly templates and plugins, not teams; GitHub-sourced contact for outreach breaks AUP 7 (F12). |
| Email authors of vendor-tracker issues | Same AUP 7; the only compliant reply is public (play 4). |
| Rovo MCP 429 reporters (F6) | Exact pain, but Shoko's Atlassian connector is untested on the real service (A5). Revisit after #32 and #33. |
| Shoko Bot DMs | `persona.md`: never DMs anyone who did not ask. |

## Recommendation

Start with **play 1**: 8 chats, 2 a week, from 2026-11-30 to 2026-12-24. In parallel, the agent prepares **play 2** (no owner time beyond creating the repo and merging the page).

- Continue if at least 4 of 8 would add 2+ repos and at least 2 connect a repo within 7 days. Then the problem is real; play 3 may start, at 2 a week for 5 weeks.
- **No cold play clears the owner's bar yet.** The exact signal exists (F2, F3, F8) but appears about 1 to 3 times a week, mostly from solo developers. Before play 3, these must be true: play 1 shows A1 holds; the message has been tested on known engineers; the owner accepts sending under their own name on LinkedIn.

## Owner questions

1. Do you know at least 8 software engineers whose team works in 4+ GitHub repos with Claude Code or Cursor?
2. Which repos may be shown on screen in a chat (Shoko's own, or a demo org)?
3. Play 2: which address receives setup-call requests (a Shoko-domain address, N-06), and will you take those calls?
4. Play 3, later: LinkedIn only, or also email from a separate mailbox? Agree to skip email to the EU?
5. Do you want the weekly candidate email for play 3 now, or only after play 1 is judged?
