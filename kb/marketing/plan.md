# Marketing plan

Purpose: the goal, the plan to 2026-12-31 week by week, and the backlog the marketer picks from each run. Who and what: `audience.md`, `messaging.md`, `channels.md`.
Last reviewed: 2026-11-28. Day-90 decision rules stay as written in `kb/research/go-to-market.md` 5.2 (day 0 = the registry publish).

## Mode until at least 2026-12-31: inbound only (owner decision 2026-11-27)

| Rule | Meaning for the run |
|---|---|
| No outreach of any kind | No feedback chats, no cold 1:1, no warm notes. M-009 and M-025 are parked until January 2027. Goal-tree branch C counts only persona answers and mail to `hello@`. |
| Owner time is rare | Only small asks, batched in one email (M-034); at most one more email in the period, and only for a new blocker. |
| Self-serve is the promise | No page, post or listing offers a "setup call". Where people may want to talk: one plain line, `hello@stillshoko.com`. |
| The app is being polished | Every Monday run checks marketing material against merged PRs (M-029). |
| Unchanged | Persona "StillShoko Bot" posts after `post-validator` PASS; the owner posts rarely, by email request; no product or site edits (copy goes in a `marketing` issue); spend $0. |

## Goal tree

```mermaid
flowchart TD
  NS["North star: paying organizations<br/>(active Stripe subscription, not the owner's)"]
  NS --> L1["Orgs at a free limit<br/>(3 libraries, 100 MB, or asked for hourly)"]
  NS --> L2["Upgrade starts (Checkout opened)"]
  L1 --> A["Activated orgs<br/>(a non-list_libraries tool call within 7 days)"]
  A --> S["Verified sign-ups, by ref"]
  A --> Q["First library Ready without error"]
  S --> V["Visits to stillshoko.com and connect.md"]
  S --> D["Listings live (registry, Claude directory, others)"]
  S --> C["Conversations started<br/>(warm notes answered, community answers)"]
```

## Next up: the unattended run can start these tomorrow, no owner input, in this order

1. Verify the app credential works (`git fetch`, `git push`; N-21, D27), push branch `marketing/run-2026-11-28`, open its PR, arm `gh pr merge <n> --auto --squash`.
2. GitHub writes held back on 2026-11-28: comment on #188 with the fix and its PR; settle the #138 copy note in the issue ("Code location" cell for option 3 vs step 3); ask in #81 where the $70 a month comes from.
3. M-013 page 2: "Read-only repo access for an unattended agent (API keys)", filed as a `marketing` issue; opus final review first.
4. M-020: next Bluesky post not before 2026-11-30 (cap 3 a week on the timeline; 2 used in the week of 11-27). Variant B in `drafts/2026-11-27-bluesky-add-dir.md` is a candidate, not validated.
5. Monday 2026-11-30: truth check (M-029).
6. M-031 follow-ups in `kb/launch/listings.md`: the places still "not verified" (Cursor, LobeHub, GitHub MCP Registry, Docker catalog's closed-source question).

M-028 (dev.to) is not in this list: stopped 2026-11-28 pending N-22.

## Targets for 2026-12-31 (all inferences: no audience, no outreach, no baseline)

| Measure | Target | Why | Read from |
|---|---|---|---|
| Paying organizations (not the owner) | 0 (1 is upside) | Listings at most weeks old; no audience | Stripe; `subscriptions` |
| Verified sign-ups (not the owner) | 3 | Registry and Claude directory if the owner acts in week 1; search barely starts | `first-week.md` query 1 (#78 or owner) |
| Activated organizations | 1 | | query 5 |
| Listings live | 2 if #76 and M-002 get owner time; 0 if not | The survey confirmed the agent alone can submit to none (2026-11-27) | each listing URL |
| dev.to articles / Bluesky posts | 4 / 8 | Agent alone, inside `persona.md` caps. The dev.to part is at risk: stopped 2026-11-28 pending N-22 | `posts.md` |
| Page copy filed as `marketing` issues / pages live | 5 (M-013 x2, M-024, M-030, M-014) / 2 | Filing is agent alone; going live needs the owner's merge | `gh issue list --label marketing`; the site |
| Web search "stillshoko" returns stillshoko.com | yes | Not found on 2026-11-26 (`baseline.md` 6) | M-032 |
| Marketing claims contradicted by a merged PR | 0 at each check | | M-029 |

## Five weeks

| Week | Dates | Agent (alone) | Waits on owner | Done when |
|---|---|---|---|---|
| 1 | 11-27 to 12-03 | M-027, M-026, M-029, M-031, M-013 page 1; M-034 batched email | #76, #82, N-10, M-002 (in the one email) | Bot label set and first post live; listings survey recorded; issue filed; email sent |
| 2 | 12-04 to 12-10 | dev.to article 1 (M-028); 2 Bluesky posts (M-020); M-013 page 2; M-030; M-010 drafts; M-004 files; M-003 text | Replies to M-034 | Article live; 2 issues filed; 10 answer drafts |
| 3 | 12-11 to 12-17 | Article 2; 2 posts; M-024; M-014; M-023; M-032; submit wherever unblocked (M-005, M-008) | Token for M-010 and M-005 | 3 more issues filed; findability row in `metrics.md` |
| 4 | 12-18 to 12-24 | Article 3; 2 posts; M-029; M-016. No launch posts 12-21 to 01-01 (holiday traffic, inference) | none | Truth check clean; demo issue filed |
| 5 | 12-25 to 12-31 | Article 4; 2 posts; review targets with actuals; draft January plan incl. M-025 revisit | none | Targets table filled; January plan in this file |

Persona cadence: Bluesky 2 posts a week on our own timeline, ≤ 280 characters, no replies unless tagged, at most 1 in 10 names Shoko (a changelog line). dev.to (stopped 2026-11-28 pending N-22; if it resumes) 1 article a week, 600 to 1,200 words, line 1 "Written by an AI agent for Shoko's account. #ABotWroteThis", Shoko never named, no comments. Both inside `persona.md` caps (3 a week per timeline).

First topics (knowledge, not promotion): 1. Claude Code across several repos: `--add-dir`, a workspace-root repo with a manifest, a hosted index; trade-offs. 2. grep vs semantic search for agents: what each misses. 3. Read-only is a property of the credential: scoping tokens for unattended agents. 4. MCP tool annotations (`title`, `readOnlyHint`) and what clients do with them. 5. Fencing tool results against prompt injection: what it stops and what it does not. 6. Index freshness: expose `last_synced_at` so the agent can tell.

## Backlog, ranked

Labels: ✅ Done, 🚧 In progress, ❌ Not started; parked items say so. "Alone": yes = the unattended run can finish it; part = it can do the drafting, not the last step.

| id | item | alone | status | blocked-by | done-when |
|---|---|---|---|---|---|
| M-027 | Bluesky profile: bio from `persona.md`, display name "StillShoko Bot", `bot` self-label; add a `bsky.sh profile` command (`--dry-run`, `--validated`) | yes | ✅ Done 2026-11-27 (evidence: `bsky.sh whoami` shows the bio, `hasBotSelfLabel: true`, avatar, 0 posts) | none (N-14) | `bsky.sh whoami` shows the bio and the `bot` label |
| M-026 | Verify the posting tools end to end; first post after `post-validator` PASS (`tools/README.md`) | yes | ✅ Done 2026-11-27: first post live after PASS (v1 failed gate 5 only, Markdown backticks; v2 passed), row in `posts.md`; profile, post and `whoami` tools verified end to end | M-027 done | One post live, its row in `posts.md` |
| M-029 | Weekly truth check: merged PRs since the last check vs `kb/launch/**`, `messaging.md` "Proof", `persona.md` bios, drafts and open `marketing` issues with copy; fix `kb/` by PR, comment on issues | yes | 🚧 In progress: first check 2026-11-27 (Google sign-in is live; fixed in `kb/launch/copy.md`, `first-week.md`, `messaging.md`, `audience.md`; `baseline.md` conversion path still open); next Monday 2026-11-30 | none | A dated row per week in `log.md`; every contradiction fixed or filed |
| M-031 | Survey $0 MCP directories and lists beyond `kb/launch/listings.md` that take a PR, issue, API or registry import; quote rules; class each: agent now, after token, after #76, needs browser or owner | yes | ✅ Done 2026-11-27: see `kb/launch/listings.md` "Survey 2026-11-27" | none | New rows in `listings.md` with sources and dates |
| M-013 | Problem pages, GitHub path only: "Claude Code across many repos: three ways" (honest trade-offs) and "Read-only repo access for an unattended agent (API keys)" | part | 🚧 In progress: page 1 filed as #138 2026-11-27 (opus-reviewed copy, 929 words); #138 accepted (triage 2026-11-27, read 2026-11-28), `P2`, blocked on a `researcher` recording the Claude Code facts; page 2 ❌ Not started | Copy by `marketing` issue; owner merges and deploys | 2 issues filed with full copy; pages live, in sitemap and `llms.txt` |
| M-028 | dev.to: 1 disclosed article a week from the first topics; draft with `devto.sh draft`, publish after PASS | part | Stopped 2026-11-28: `post-validator` FAIL on dev.to's AI guidelines (gates 1, 2, 3, 5); nothing uploaded; draft kept in `drafts/2026-11-28-devto-claude-code-several-repos.md` | Owner decision N-22; then N-14 (summary and website still empty) and a link exemption question | 4 articles live by 12-31 (at risk), rows in `posts.md` |
| M-020 | Bluesky: 2 own-timeline how-to posts a week (X waits on N-13) | yes | 🚧 In progress: 2 of 8 posts live (2026-11-27, 2026-11-28) | M-026 | 8 posts by 12-31 in `posts.md` |
| M-034 | One batched owner email: #76, #82, N-10, M-002 and the M-003 OK, dev.to bio if needed, #81; time per ask; nothing already asked (the classic token is) | yes | 🚧 In progress: sent 2026-11-27 (N-21 push access first, then #76, N-17, #82, N-10, #81); M-002, the M-003 OK and the dev.to bio were left out and wait for a later batch; no reply yet as of 2026-11-28 (Gmail checked) | none | Sent; replies recorded in `log.md` |
| M-001 | Publish `com.stillshoko/shoko` to the Official MCP Registry (launch step 12) | no | ❌ Not started | Owner: TXT line in Route 53, `mcp-publisher` (#76) | Registry search returns it; launch step 12 🚧 |
| M-002 | Test all five tools as a custom connector in claude.ai | no | ❌ Not started | Owner's Claude account and a browser session (N-09); none in the unattended run | Each tool called once; result in `log.md` |
| M-003 | Claude Connectors Directory text (name, one-liner, description, use cases, data handling); submit only after the owner's explicit OK | part | ❌ Not started | M-002; owner's OK by email; owner submits from the portal | Portal shows the submission |
| M-030 | Agent-facing discovery proposals as one `marketing` issue: `llms.txt` links to the new pages and a "when to use Shoko" section, `server.json` on the site, `/.well-known/mcp/server-card.json`; no overlap with #79 | part | ❌ Not started | Owner merges | Issue filed |
| M-024 | Comparison page "Shoko and vendor MCP servers" (honest, no numbers we did not measure) | part | ❌ Not started | Copy by `marketing` issue; owner merges | Issue filed; page live |
| M-010 | Find 10 open GitHub questions Shoko's knowledge answers; draft answers in `drafts/`; knowledge only on vendor trackers | part | ❌ Not started | Posting: classic `public_repo` token (N-17, requested); discussions also need a tool script (`gh api` is not allowed in the run) | 10 drafts; posted ones in `posts.md` |
| M-005 | Pull request to punkpeye/awesome-remote-mcp-servers first, jaw9c/awesome-remote-mcp-servers second; guidelines quoted in `log.md` | no | ❌ Not started | M-001, the Glama connector badge, and the classic token for `stillshokobot` (N-17); the account opening the PR must star the repo | PR opened, then merged |
| M-004 | Contents of public repo `stillshoko/mcp`: README, `server.json`, `.mcp.json`, changelog | part | ❌ Not started | Owner creates the repo and decides who pushes (N-10) | Repo public with the files |
| M-008 | Check whether Glama, PulseMCP and VS Code pick Shoko up from the registry; Smithery only if $0 and fits. Verified 2026-11-27: Glama syncs the registry hourly, automatically; PulseMCP is paused and reads the registry; Smithery is closed to submissions (skip). Still to check after M-001: that each lists Shoko | yes | ❌ Not started | M-001 | Result in `channels.md` |
| M-006, M-007 | Submit to mcp.so (standard, not $39); to the Cursor directory | no | ❌ Not started | M-004; a signed-in browser session; Cursor also M-015 | Each listing URL saved |
| M-014 | `marketing` issue: home-page proposals (`messaging.md` gaps), a "Start free" line at the end of quickstart, connect and source docs, a plain `hello@stillshoko.com` line; no setup call; also every page's title and meta description (asked for by #79's triage) | part | 🚧 In progress: filed as #139 2026-11-27 (26 pages); accepted (triage 2026-11-27, read 2026-11-28), `P2`, `ready`, queued after #79: proposals 1, 2, 4, 5 go in for 21 pages; the home subhead and the five trust and legal page descriptions wait on the owner | Owner decides the subhead (D1) in the issue | Issue filed; decision recorded |
| M-032 | Findability check: web search 10 target queries and "stillshoko"; registry search | yes | ❌ Not started | none | Rows in `metrics.md` on 12-15 and 12-31 |
| M-023 | `marketing` issue: optional "how did you find Shoko" at sign-up or an OAuth client tally | part | ❌ Not started | Owner approves product change | Issue filed |
| M-022 | Weekly funnel row in `metrics.md` ("not measured" where no data) | part | ❌ Not started | #78, or the owner pastes numbers | 5 weekly rows |
| M-018 | Owner decision: free-tier embedding cap vs the budget (#81) | no | ❌ Not started | Owner decision | Decision in `guardrails.md` |
| M-016 | `marketing` issue: no-signup demo (public library of Shoko's docs, read-only) | part | ❌ Not started | Owner approves product work | Issue filed with scope and cost |
| M-033 | Problem pages for Notion, Linear, Confluence, Jira (split from M-013) | part | ❌ Not started | A non-GitHub library running in production (A5, #32 to #35) | Issues filed |
| M-015 | Test Cursor and VS Code against production | no | ❌ Not started | Owner: client accounts; not in the unattended run | Result in `log.md` |
| M-011 | Record self-promotion, karma and account-age rules for 4 subreddits | no | ❌ Not started | A browser session (Reddit not fetchable); not before January 2027 | 4 rules quoted with dates |
| M-017 | Show HN facts sheet; the owner posts | no | ❌ Not started | M-016 shipped; not before January 2027 | Posted, or a written no |
| M-021 | ChatGPT apps directory: route, test account, video, ZIP | no | ❌ Not started | Code change; owner verification with OpenAI | Submitted |
| M-009 | Feedback chats with engineers the owner knows | no | Parked until January 2027 (owner decision 2026-11-27) | Owner time | Revisit in the January plan |
| M-025 | One-to-one outreach options paper `drafts/2026-11-26-one-to-one-outreach-options.md` | no | Parked until January 2027 (owner decision 2026-11-27) | Owner discussion; the "setup call" framing is withdrawn | A play agreed in writing, or a written no |
| M-012 | Fix obsolete facts in `kb/launch/copy.md` and `first-week.md` | yes | ✅ Done 2026-11-26 (PR #83; caveats gone, checked 2026-11-27) | none | PR merged |
| M-019 | Owner decision: budget and posting identities | no | ✅ Done 2026-11-26 | none | Recorded in `guardrails.md` |

## Risks the owner must see

| Risk | Why | Ask |
|---|---|---|
| Free sign-ups can cost more than the budget | A month at the free daily cap is about $70 (source not found 2026-11-28; `kb/unit-economics.md:99` says $35 (high $62)) against about $1.46 of headroom (`kb/spend.md`). Inbound traffic is small, so the risk is low now, not gone. | Decide #81 before any campaign (M-018) |
| Non-GitHub connectors fail in public | Only recorded-HTTP tests (`kb/plan.md` 3a) | Promote GitHub only (M-013 vs M-033) |
| Launch step 11 still 🚧 | Renewals and metered invoices never run live (`kb/plan.md` phase 4) | Finish before the first real customer is billed |
