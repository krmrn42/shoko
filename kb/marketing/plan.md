# Marketing plan

Purpose: the goal, the plan to 2026-12-31 week by week, and the backlog the marketer picks from each run. Who and what: `audience.md`, `messaging.md`, `channels.md`.
Last reviewed: 2026-12-08 (#362, #364, #367 accepted and built or `ready`; Glama Healthy). Before: 2026-12-07 (registry live, M-001 ✅; D33 E1 applied). Before: 2026-12-06 (D33 decided: pricing by team; switch plan in `drafts/2026-12-06-d33-switch-plan.md`). Day-90 decision rules stay as written in `kb/research/go-to-market.md` 5.2 (day 0 = the registry publish).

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

0. (Added 2026-12-11.) #532 first: does a new workflow run have steps? If yes, re-run the failed checks of PR #530 and of the 2026-12-11 PRs (`gh run rerun <id> --failed`), so auto-merge can land them. PR #531 was superseded by the 2026-12-11 memory PR (it carries the 2026-12-10 memory too) and closed. Then triage of #542 (registry description), #543 (article 2) and #544 (Everyone-grant text on the security and access pages); when #543 is triaged, add `copy.md` rows for its S1 to S13, as PR #530 did for #502.
1. Confirm PR #530 and the 2026-12-10 memory PR merged; Gmail: the owner's answers to the 2026-12-10 email (GitHub profile, N-17; star, N-24; none by 2026-12-11); triage of #528 (✅ 2026-12-10: owner decision A/B, lead recommends A) and #529 (✅ accepted, `ready`); PR #475 (PASS 2026-12-09, waits on merge-gate) and PR #476 (#364, no review); any PR for #502, #367 or #318 (read the copy against `copy.md` before it merges); PR #523 (if merged, recheck #502's S5 and S12 rows); PR #498 (owner's content strategy: when it merges, its `content/README.md` adds a content step to the run). D33 watch (M-036): a `## Live` on #377 (E2; PR #390 open), #379/PR #477 and #381 (E3) starts that event's rows in the switch plan (none 2026-12-10; owner allowed the live Stripe setup on #379 on 2026-12-10).
2. Bluesky post 8 (M-020, E-02), the last before E-02's stop rule, from 2026-12-14 (rolling 7-day cap: 12-07, 12-09, 12-11; post 7 ✅ live 2026-12-11, OAuth token audience). The six starter topics are all used: pick a new one (candidate from 2026-12-11: pagination cursors on MCP list calls, opus found 4 defects in the first draft; fix them before reuse). If PR #498 has merged, its `content/schedule.md` decides. Same chain: sonnet draft, opus review, `post-validator`, `bsky.sh --dry-run`, post. After post 8, read E-02 (followers, engagement) and decide by its stop rule.
3. ✅ Done 2026-12-08: the "not ours" findings. `github.md:21` filed as #482 (GitHub's docs quoted verbatim). `billing.md:20` not filed: `docs/sync-and-limits.md:60` and `troubleshooting.md:72` state the per-person daily limit, and #381 rewrites `billing.md` for D33. `subprocessors.md:17` is #459 / PR #473 (owner's path).
4. M-023 (`marketing` issue: "how did you find Shoko"): it should land with D33's sign-up changes; or M-014 follow-ups, whichever is unblocked. ✅ Done 2026-12-11: the registry description is #542 (GitHub only, for 0.1.2; sonnet audit, marketer re-read `server.json:5`, `kb/plan.md:74`, PR #540).
5. M-008 second check and M-032 second row on 2026-12-14/15 (same 12 queries, `metrics.md` "Findability"; registry and Glama should now appear).

Owner replies, 2026-12-09: N-22 is (c), N-23 sent, N-17 token in place (`needs.md`). They open two items for the runs after this list:

6. M-028: article 1 filed as #502, accepted P2; its research record merged (#512); S1 to S15 rows in PR #530 (2026-12-10). The `post-validator` runs on its PR. ✅ Article 2 filed 2026-12-11 as #543 ("MCP readOnlyHint, and what makes a server read-only"; opus pick over topics 4 and 6, sonnet draft, opus review fixed 18 defects, a second opus round 4 more, incl. S6 against D25). Target of 2 filed by 12-31 met. Next: its triage; `copy.md` rows S1 to S13; article 3 only after #502 or #543 has a PR (the queue is the bottleneck, not filing).
7. M-005 and M-010: `gh-bot.sh` merged (#501); `whoami` works from `kb/marketing/tools/gh-bot.sh` (relative path). punkpeye's rules read and quoted 2026-12-10 (`kb/launch/listings.md` "Check 2026-12-10"); the entry is drafted there (Search & Data Extraction, between Shapers and Simplescraper; 🔐; "Read-only search over your repos and docs for AI agents, through one MCP link."). Blocked on three things: #529 live (site links to Glama), the profile (N-17), the star (N-24). Then: `post-validator`, star, fork, put-file, open-pr. jaw9c: not submitted. M-010 needs only N-17.
8. Funnel numbers: ✅ filed 2026-12-10 as #528 (weekly counts from the `counts` job, D34; null below 5 organizations per step). Next: read its triage; when live, M-022 rows from `watch`'s numbers.
9. mcptry lists Shoko (73/100, unclaimed; `listings.md`). A claim (+5) needs the owner's DNS or a file on the site; a repository link (+3) needs N-10. Not asked; low value until traffic exists.

## Targets for 2026-12-31 (all inferences: no audience, no outreach, no baseline)

| Measure | Target | Why | Read from |
|---|---|---|---|
| Paying organizations (not the owner) | 0 (1 is upside) | Listings at most weeks old; no audience | Stripe; `subscriptions` |
| Verified sign-ups (not the owner) | 3 | Registry and Claude directory if the owner acts in week 1; search barely starts | `first-week.md` query 1 (#78 or owner) |
| Activated organizations | 1 | | query 5 |
| Listings live | 2 if #76 and M-002 get owner time; 0 if not. 2026-12-07: 2 (Official MCP Registry, Glama by import) | The survey confirmed the agent alone can submit to none (2026-11-27) | each listing URL |
| Site articles filed / Bluesky posts | 2 / 8 (was 4 dev.to articles) | Filing is agent alone; going live needs the owner's merge. dev.to dropped 2026-12-09 (N-22 (c)) | `gh issue list --label marketing`; `posts.md` |
| Page copy filed as `marketing` issues / pages live | 5 (M-013 x2, M-024, M-030, M-014) / 2; all 5 filed by 2026-12-05 (#138, #139, #318, #364, #367), plus #362 (changelog); page 1 live 2026-12-06 (https://stillshoko.com/claude-code-multiple-repos) | Filing is agent alone; going live needs the owner's merge | `gh issue list --label marketing`; the site |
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
| M-029 | Weekly truth check: merged PRs since the last check vs `kb/launch/**`, `messaging.md` "Proof", `persona.md` bios, drafts and open `marketing` issues with copy; fix `kb/` by PR, comment on issues | yes | 🚧 In progress: checks 2026-11-27, 2026-12-02 and 2026-12-07 (2026-12-07: PRs #247 to #443, about 25 read closely; 5 kb files fixed in PR #445; comments on #362, #367, #318); next Monday 2026-12-14 | none | A dated row per week in `log.md`; every contradiction fixed or filed |
| M-031 | Survey $0 MCP directories and lists beyond `kb/launch/listings.md` that take a PR, issue, API or registry import; quote rules; class each: agent now, after token, after #76, needs browser or owner | yes | ✅ Done 2026-11-27: see `kb/launch/listings.md` "Survey 2026-11-27". Follow-up 2026-12-05 ("Re-check 2026-12-05", PR #368): API Tracker imports from the registry (verified); GitHub's MCP Registry takes registry entries plus one email to GitHub (owner step after #76); nothing the agent can submit alone | none | New rows in `listings.md` with sources and dates |
| M-013 | Problem pages, GitHub path only: "Claude Code across many repos: three ways" (honest trade-offs) and "Read-only repo access for an unattended agent (API keys)" | part | 🚧 In progress: page 1 (#138) ✅ live 2026-12-06 08:03 UTC (PR #358; `## Live` on #138); merged on the owner's approval without a new validator run; the marketer's audit 2026-12-06 found every Shoko claim on it true today; its price and sync lines change with D33 (M-036). Page 2 (#318) accepted, P2, `ready` after #334's record; copy fixes posted 2026-12-03 (issuecomment-7386653449) | Copy by `marketing` issue; owner merges and deploys | 2 issues filed with full copy; pages live, in sitemap and `llms.txt` |
| M-028 | Teaching articles on stillshoko.com as guide pages (was: dev.to), from the first topics not already covered by a live or filed page; one `marketing` issue with full copy each | part | 🚧 In progress: article 1 filed 2026-12-09 as #502 (grep vs semantic search; 15 Shoko claims with paths, 8 third-party facts); accepted P2, research #512 merged, claims rows PR #530 (2026-12-10). Article 2 filed 2026-12-11 as #543 (read-only MCP servers and `readOnlyHint`; 13 Shoko claims, 12 third-party facts; no triage yet). dev.to dropped 2026-12-09 by the owner's choice (c) on N-22, after the 2026-11-28 `post-validator` FAIL on dev.to's AI guidelines; nothing was ever uploaded. The 2026-11-28 draft repeats the live `/claude-code-multiple-repos` page and is not re-filed | Owner merges each page | 1 article issue filed by 12-17; pages live need the owner's merge |
| M-020 | Bluesky: 2 own-timeline how-to posts a week (X waits on N-13); experiment E-02 with a stop rule at post 8 | yes | 🚧 In progress: 7 of 8 posts live (2026-11-27, 2026-11-28, 2026-12-02, 2026-12-04, 2026-12-07, 2026-12-09, 2026-12-11); 0 followers 2026-12-11 | M-026 | 8 posts by 12-31 in `posts.md` |
| M-034 | One batched owner email: #76, #82, N-10, M-002 and the M-003 OK, dev.to bio if needed, #81; time per ask; nothing already asked (the classic token is) | yes | 🚧 In progress: sent 2026-11-27 (N-21 push access first, then #76, N-17, #82, N-10, #81); M-002, the M-003 OK and the dev.to bio were left out and wait for a later batch; no reply yet as of 2026-11-28 (Gmail checked); still no email reply 2026-12-02, but the owner answered #80, #81 and #82 in the issues on 2026-12-01 | none | Sent; replies recorded in `log.md` |
| M-001 | Publish `com.stillshoko/shoko` to the Official MCP Registry (launch step 12) | no | ✅ Done by the owner (registry `publishedAt` 2026-12-07T03:37:49Z, #76); checked 2026-12-07: count 1, 0.1.0, `active` | Owner: TXT line in Route 53, `mcp-publisher` (#76) | Registry search returns it; launch step 12 🚧 |
| M-002 | Test all five tools as a custom connector in claude.ai | no | ❌ Not started | Owner's Claude account and a browser session (N-09); none in the unattended run | Each tool called once; result in `log.md` |
| M-003 | Claude Connectors Directory text (name, one-liner, description, use cases, data handling); submit only after the owner's explicit OK | part | ❌ Not started | M-002; owner's OK by email; owner submits from the portal | Portal shows the submission |
| M-030 | Agent-facing discovery proposals as one `marketing` issue: `llms.txt` links to the new pages and a "when to use Shoko" section, `server.json` on the site, `/.well-known/mcp/server-card.json`; no overlap with #79 | part | ✅ Done 2026-12-04: filed as #364, only the `llms.txt` "When to use Shoko" block (H3). Dropped after research and opus review: new links (all covered by #358, #362, #79), `server.json` on the site (no known reader; `connect.md` gives more), the server card (SEP-2127 Final, but its extension repository says "not an accepted or official MCP extension"; revisit when it is accepted). Accepted 2026-12-08, built as PR #476 | Owner merges | Issue filed |
| M-024 | Comparison page "Shoko and vendor MCP servers" (honest, no numbers we did not measure) | part | 🚧 In progress: filed 2026-12-05 as #367 (sonnet draft, opus review fixed 28 defects, 6 false; 23 Shoko claims with paths, 16 vendor facts for a `researcher` record first). Accepted 2026-12-08; vendor record merged (#457, `kb/research/vendor-mcp-servers.md`); `ready`, no PR | Triage; vendor facts recorded in `kb/research/`; owner merges | Issue filed; page live |
| M-010 | Find 10 open GitHub questions Shoko's knowledge answers; draft answers in `drafts/`; knowledge only on vendor trackers | part | ❌ Not started (tool merged #501; posting waits on the profile, N-17; drafting can start) | Posting: classic `public_repo` token ✅ in `.env.marketing` 2026-12-09 (N-17); the tool `gh-bot.sh` is PR #501 (opened 2026-12-09, owner's approval) | 10 drafts; posted ones in `posts.md` |
| M-005 | Pull request to punkpeye/awesome-remote-mcp-servers first, jaw9c/awesome-remote-mcp-servers second; guidelines quoted in `log.md` | no | 🚧 In progress 2026-12-10: rules quoted and entry drafted (`kb/launch/listings.md` "Check 2026-12-10"); blocked on #529 live, N-17 profile, N-24 star; jaw9c not submitted (no merge since 2026-11-09). Earlier blockers below are cleared | M-001 ✅ and Glama listing ✅ (2026-12-07; the badge itself not yet checked); the classic token for `stillshokobot` ✅ 2026-12-09 (N-17); the tool `gh-bot.sh`, PR #501 (Next up 7, owner's approval); the account opening the PR must star the repo | PR opened, then merged |
| M-004 | Contents of public repo `stillshoko/mcp`: README, `server.json`, `.mcp.json`, changelog | part | ❌ Not started | Owner creates the repo and decides who pushes (N-10) | Repo public with the files |
| M-008 | Check whether Glama, PulseMCP and VS Code pick Shoko up from the registry; Smithery only if $0 and fits. Verified 2026-11-27: Glama syncs the registry hourly, automatically; PulseMCP is paused and reads the registry; Smithery is closed to submissions (skip). Still to check after M-001: that each lists Shoko. Found 2026-12-05: API Tracker imports from the registry; GitHub's MCP Registry needs one email to GitHub after the publish (owner, or `support@`; `kb/launch/listings.md` "Re-check 2026-12-05") | yes | 🚧 In progress: first check 2026-12-07 (PR #445): Glama ✅ listed (https://glama.ai/mcp/connectors/com.stillshoko/shoko; Unhealthy until the owner claimed it and set a test key, #449; Healthy 2026-12-08 with 5 tools, TDQS A 4.3), PulseMCP not yet, API Tracker / GitHub / VS Code cannot tell; GitHub email asked of the owner (N-23, `post-validator` PASS), sent by the owner (Gmail, checked 2026-12-09). Next check 2026-12-14, including github.com/mcp | none | Result in `channels.md` |
| M-006, M-007 | Submit to mcp.so (standard, not $39); to the Cursor directory | no | ❌ Not started | M-004; a signed-in browser session; Cursor also M-015 | Each listing URL saved |
| M-014 | `marketing` issue: home-page proposals (`messaging.md` gaps), a "Start free" line at the end of quickstart, connect and source docs, a plain `hello@stillshoko.com` line; no setup call; also every page's title and meta description (asked for by #79's triage) | part | 🚧 In progress: filed as #139 2026-11-27 (26 pages); accepted (triage 2026-11-27, read 2026-11-28), `P2`, `ready`, queued after #79: proposals 1, 2, 4, 5 go in for 21 pages; the home subhead and the five trust and legal page descriptions wait on the owner | Owner decides the subhead (D1) in the issue | Issue filed; decision recorded |
| M-035 | `marketing` issue: proposed changelog entries for live billing (since 2026-11-23), the new look (#261) and the consent rules (#155, #267); the old entry "Paid plans cannot be purchased yet" (`changelog.ts:32`, dated 2026-11-22) stays as history | part | ✅ Done 2026-12-03: filed as #362 (5 entries; paid-plans entry held while Checkout is closed). Accepted 2026-12-08, built as PR #475; claims rows for its entries added by PR #481 (2026-12-08) after a gate-3 FAIL; waits on re-validation | none | Issue filed |
| M-032 | Findability check: web search 12 target queries and "stillshoko"; registry search | yes | 🚧 In progress: first row 2026-12-06 (`metrics.md` "Findability"): 0 of 12 found, registry 0, `site:` 0; "Shoko" is dominated by the anime media server. Next 2026-12-15 | none | Rows in `metrics.md` on 12-06, 12-15 and 12-31 |
| M-036 | D33 switch: every marketing line moves to pricing by team on the day each step is live, not before. Plan: `drafts/2026-12-06-d33-switch-plan.md` (E1 Checkout closed, E2 free sync every 5 minutes, E3 switch day) | part | 🚧 In progress: plan written 2026-12-06 (sonnet inventory, opus positioning); marketing's words posted on #381 (issuecomment-7461510988), asking it to add the live guide, `connect.md:137`, `llms.txt`. E1 ✅ applied 2026-12-07 on `release`'s record #411: row 31 in `copy.md`, `messaging.md`, `listings.md` (PR #445); row 10 #362 entry withdrawn (issuecomment-7490298805); upgrades zero by construction in `metrics.md`. E2, E3 ❌ not live | Each event's `## Live` (#350/#406, #377/#390, #379 and #381); site words through #381 and `marketing` issues | Every row of the plan applied or closed; no D5 line left in `kb/marketing/**` or `kb/launch/**` after E3 |
| M-023 | `marketing` issue: optional "how did you find Shoko" at sign-up or an OAuth client tally | part | ❌ Not started | Owner approves product change | Issue filed |
| M-022 | Weekly funnel row in `metrics.md` ("not measured" where no data) | part | ❌ Not started (#528 filed 2026-12-10: database counts through the `counts` job, independent of PostHog) | #78 (PostHog milestone events; was blocked on #259, which closed 2026-12-02) and #262 (owner switches PostHog on after a 30-day notice): numbers from #262's date | 5 weekly rows |
| M-018 | Owner decision: free-tier embedding cap vs the budget (#81) | no | ✅ Done 2026-12-01: owner chose (a), keep 200 MB a day; registered users' embedding is usage cost outside D23's cap; "campaigns may drive traffic" (#81, closed) | none | Decision in `guardrails.md` |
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
| Free sign-ups can cost more than the budget | ✅ Decided 2026-12-01 (#81): the free budget stays at 200 MB a day; D23's $20 cap is the zero-user run rate, and registered users' embedding is usage cost outside it. A month at the cap is about $70 (estimate: 6 GB at about $11.70 per GB) | None; any paid campaign still needs its own budget email |
| Non-GitHub connectors fail in public | Only recorded-HTTP tests (`kb/plan.md` 3a) | Promote GitHub only (M-013 vs M-033) |
| Launch step 11 still 🚧 | Renewals and metered invoices never run live (`kb/plan.md` phase 4) | Finish before the first real customer is billed |
