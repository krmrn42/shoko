# D33 switch plan (marketing)

- Channel: internal plan; its words reach the site through #381 and `marketing` issues, and `kb/` through the marketer's PRs.
- Audience: the marketer, the lead, the implementer of #381.
- Goal: on the day D33 is live, every marketing line says the new plans, and not a day before.
- Required approval: none for this file. Site words: the issue that changes them (owner for owner-only paths, `.github/CODEOWNERS`). Prices and limits: the owner's; this plan proposes words, never numbers.
- Status: 🚧 In progress. NOT COMPLETE: nothing here has been applied. Read against `main` at `59509be` and the open issues and PRs on 2026-12-06.

Purpose: what marketing changes when the D33 plans (`kb/billing-model.md`; `kb/decisions.md` D33) go live, in what order, and what it does before then.

## Trigger

D33 does not arrive in one step. Three events change marketing lines, each read from a `## Live` comment on the named issue or a `release` record, never from a merge alone. A reverted change (issue reopened) reverts the words.

| Event | What goes live | Read it from | Lines it makes false |
|---|---|---|---|
| E1. Checkout closed | `PAID_PLANS_ON_SALE = false` (draft PR #406; owner decision on #350, 2026-12-06: "Close Checkout until the fix is live") | `## Live` on #350 naming #406's commit, or `release`'s record | "Paid plans can be bought" (`kb/launch/copy.md:7`, `:108`; `kb/launch/listings.md:16`) |
| E2. Free syncs every 5 minutes | #377 (PR #390, open) | `## Live` on #377 | Every "daily on free" line (rows marked E2 below). The paid rates by frequency stay true |
| E3. Switch day | #379 (Team at {{teamPrice}}, meter and spending limit removed) **and** #381 (pricing page, terms, help) | `## Live` on both #379 and #381; then read `https://stillshoko.com/pricing.md` and copy each number from it | Every per-GB, minimum, spending-limit, sync-by-plan and "No seats" line |

Two lines wait past E3: the member limit and the throughput limit ship switched off (#375 / PR #394: `FREE_MEMBER_LIMIT_ON = false`; #376 / PR #389: "N unset"), and #381's criterion 5 switches them on only after the owners' email. Marketing names "a third member" as a reason to pay only once the `## Live` or `release` record says the member switch is on. Throughput: until a number is published, the owner's words on #381 apply ("fair use, a number will be published before it applies"); no copy quotes N.

## Placeholders

Site text uses placeholders, never typed numbers (#381, criterion 2). `{{freeMb}}` and `{{freeLibraries}}` exist (`apps/web/app/(marketing)/_lib/content.ts:37-38`). The others are proposed names; #381 picks the real ones: `{{teamPrice}}`, `{{freeMembers}}`, `{{teamGb}}`, `{{freePages}}`, `{{teamPages}}`. In `kb/` text, which nothing fills, the marketer writes the number read from the live pricing page on switch day. Throughput has no placeholder until the owner publishes a number.

Removing `frequencies` or the rate constants without editing every page that uses `{{rateDaily}}`, `{{rateHourly}}`, `{{rateLive}}` or `{{minimum}}` leaves the placeholder visible on the page (`content.ts:27`, "Unknown names are left visible"). The live guide uses all four.

## The table

Source column: `kb/billing-model.md` line. Owner: **#381** = the build's pricing-page ticket (marketing's words proposed in a comment); **issue** = a comment on that open `marketing` issue; **kb PR** = the marketer; **owner** = owner-only path or an owner decision.

| # | Place | Current words (short) | Proposed switch-day words | Source | Owner | Event |
|---|---|---|---|---|---|---|
| 1 | `/pricing` hero, `pricing/page.tsx:61-64` | "Per GB. Nothing else." / "…by how often it syncs. No seats. Searches are not metered." | "One price per team." / "Free for up to {{freeMembers}} people. Team is ${{teamPrice}} a month, paid in advance, with no usage bill. Every plan syncs every 5 minutes." | 14-22, 125 | #381 | E3 |
| 2 | `/pricing` description, `pricing/page.tsx:13` | "Per GB of extracted text per month: $5 daily… No seats." | "Free: {{freeMb}} MB of text and up to {{freeMembers}} members. Team: ${{teamPrice}} a team a month for {{teamGb}} GB, about {{teamPages}} pages. Every plan syncs every 5 minutes." | 14-18, 22, 28 | #381 | E3 |
| 3 | `/pricing` FAQ "Are there seat fees?", `:48-49` | "No. Add as many people and agents as you like. Searches are not metered." | Q "Is it priced per person?" A "No, per team. Free has up to {{freeMembers}} members; Team has no member limit. Searches are not billed. Fair use: a daily limit per team will be published before it applies." | 16, 18-19; #381 owner decision (B) | #381 | E3 |
| 4 | Home Pricing section, `page.tsx:142-145` | "Per GB of text, by how often it syncs… No seats. Searches are not metered." | "Free for up to {{freeMembers}} people: {{freeMb}} MB of text and {{freeLibraries}} libraries. Team: ${{teamPrice}} a team a month, {{teamGb}} GB, any number of people and libraries. Every plan syncs every 5 minutes." | 14-22 | #381 | E3 |
| 5 | Live guide, `content/guides/claude-code-multiple-repos.md:17` (cost cell) and `:52` | "Free to {{freeMb}} MB and {{freeLibraries}} libraries, then ${{rateDaily}}…, ${{minimum}} minimum"; ":52 Paid: … per GB… no seats" | `:17` "Free to {{freeMb}} MB, {{freeMembers}} members and {{freeLibraries}} libraries, then ${{teamPrice}} a team a month". `:52` "Free: {{freeMb}} MB, up to {{freeMembers}} members and {{freeLibraries}} libraries, no card. Team: ${{teamPrice}} a team a month, paid in advance, {{teamGb}} GB of text." | 14-20 | #381 (not in its list today: ask to add) | E3 |
| 6 | Live guide `:18`, `:47` (sync) | "Daily on free; hourly or every 5 minutes on paid" | E2: PR #390 already rewrites both lines ("Every 5 minutes on free; daily, hourly or every 5 minutes on paid"). E3: "Every 5 minutes on every plan" | 22 | PR #390, then #381 | E2, E3 |
| 7 | Agent page `content/pages/connect.md:137` | "lags the source by up to the sync interval (a day, an hour or 5 minutes)" | "lags the source by up to the sync interval, 5 minutes" (only if #379 moves paid daily and hourly libraries to 5 minutes; confirm on #379) | 22 | #381 (not in its list: ask) | E3 |
| 8 | `llms.txt`, `llms.txt/route.ts:42` | "Pricing: per GB of extracted text per month, by sync frequency" | "Pricing: Free and Team, a flat price per team, limits by size of text" | 5, 14-17 | #381 (not in its list: ask) | E3 |
| 9 | Changelog, `_lib/changelog.ts` | No entry | E2: "Free libraries sync every 5 minutes." E3: title "Plans per team"; "Shoko is now priced per team. Free: {{freeMb}} MB of text, up to {{freeMembers}} members, {{freeLibraries}} libraries. Team: ${{teamPrice}} a month, paid in advance, {{teamGb}} GB, no member or library limit. Every plan syncs every 5 minutes." | 14-22 | issue #362 | E2, E3 |
| 10 | #362 held entry "Paid plans can be bought" | Held until #350 closes | Withdraw: Checkout closes (E1) and the metered plan never reopens for sale under D33 | 6, 132-142 | issue #362 | E1 |
| 11 | #139 pricing title and the `/`, `/pricing`, `/docs/billing`, `/docs/sync-and-limits` descriptions | "100 MB free, then per GB, no seats"; "$5 daily…"; "daily, hourly or every 5 minutes" | Title "Pricing: Free, then ${{teamPrice}} a team a month · Shoko". Home "…Free for up to {{freeMembers}} people." Billing "How Shoko charges: a flat price per team, paid in advance, and what each plan holds." Sync "How often libraries sync (every 5 minutes), what is skipped, what happens at a limit, and how deletion works." | 14-24 | issue #139 | E3 |
| 12 | #139 closing line | "Start free: {{freeMb}} MB and {{freeLibraries}} libraries, daily sync, no card." | E2: "…, synced every 5 minutes, no card." E3: unchanged from E2 | 22 | issue #139 | E2 |
| 13 | #318 copy: index line, price line, S17, S23, criterion on placeholders | "syncs daily on the free plan…"; "Paid: ${{rateDaily}}… no seats" | E2: "A library syncs every 5 minutes on the free plan, and daily, hourly or every 5 minutes on paid plans." E3: "A library syncs every 5 minutes." / "Free: {{freeMb}} MB, up to {{freeMembers}} members and {{freeLibraries}} libraries, no card. Team: ${{teamPrice}} a team a month, {{teamGb}} GB." | 14-22 | issue #318 | E2, E3 |
| 14 | #367 copy: "What it searches" row, "What Shoko does not do", "Try it", S12, S21 | "synced daily, hourly or every 5 minutes"; "The free plan syncs daily…"; per-GB "Try it" | Row: "A copy of the text, synced every 5 minutes". Bullet E2: "The free plan syncs every 5 minutes; a paid plan daily, hourly or every 5 minutes." E3: "Every plan syncs every 5 minutes." "Try it": as row 13 | 14-22 | issue #367 | E2, E3 |
| 15 | #364 `llms.txt` block and its citation row | "(a day, an hour or 5 minutes)" | As row 7, same condition | 22 | issue #364 | E3 |
| 16 | `messaging.md:10` positioning | "charges per GB of text, not per seat" | "charges a flat price per team, not per seat" | 14-16 | kb PR | E3 |
| 17 | `messaging.md:26` price line | "100 MB and 3 libraries free. Then per GB… No seats. Searches not metered." | "Free: {{freeMb}} MB of text, about {{freePages}} pages, up to {{freeMembers}} members, {{freeLibraries}} libraries. Team: ${{teamPrice}} a team a month, paid in advance: {{teamGb}} GB, about {{teamPages}} pages, any number of members and libraries. Every plan syncs every 5 minutes. Searches are not billed; fair use." | 14-22, 28 | kb PR | E3 |
| 18 | `messaging.md:36` freshness | "daily on free, hourly or every 5 minutes on paid" | E2: "every 5 minutes on free; daily, hourly or every 5 minutes on paid". E3: "every 5 minutes on every plan" | 22 | kb PR | E2, E3 |
| 19 | `messaging.md:40` "Why pay if 100 MB is free?" | "…4th library, more than 100 MB, or hourly sync." | E2: drop "or hourly sync". E3: "Do not, if it fits. A team pays when a third person joins, when it needs a 4th library, or when its text or a month's changes pass {{freeMb}} MB." Add throughput only once a number is published | 18, 20-21, 52 | kb PR | E2, E3 |
| 20 | `messaging.md:48` Bedrock | "Same $5/GB storage price, but…" | "No GitHub, Jira, Notion or Linear connector, IAM setup, $1 per 1,000 retrievals (research 1.1); Shoko is a flat price per team" | 14 | kb PR | E3 |
| 21 | `messaging.md:49` Glean, Onyx, Dust | "…Shoko is for agents and has no seats." | "…Shoko is for agents and priced per team." | 16, 18 | kb PR | E3 |
| 22 | `messaging.md:72` hook | "Per GB of text, no seats. 100 MB free." | "Free for up to {{freeMembers}} people. ${{teamPrice}} a team after that." | 14-18 | kb PR | E3 |
| 23 | `messaging.md:83` gap row | "Add '$5 monthly minimum'…" | Delete the row: #381 writes the home plan line | 142 | kb PR | E3 |
| 24 | `audience.md:17` facts | "Free: 100 MB, 3 libraries, daily sync. Paid: $5/$8/$12…" | The plan table as read on the live pricing page, cited to it | 14-24 | kb PR | E2 (sync), E3 |
| 25 | `audience.md:20` triggers | "a 4th library, more than 100 MB of text, or hourly / 5-minute sync" | E2: drop the sync trigger. E3: "a third member, a 4th library, more than {{freeMb}} MB of text or of changes a month, a second team; throughput once a number is published" | 18-21, 36-37, 52-53 | kb PR | E2, E3 |
| 26 | `audience.md:31`, `:43` why they pay | "no seats… The 4th repository or hourly sync… $5 to $25"; "per-GB price passes through to a client. Bots often want hourly freshness (paid)" | `:31` "…one price for the team. The third engineer or the 4th repository crosses Free. Expected bill ${{teamPrice}} a month." `:43` "…a flat price per team passes through to a client, one team per client." | 14-20, 37 | kb PR | E3 |
| 27 | `audience.md:45`, `:75` | "3 organizations per person, D6"; "the 3-organization limit caps 'one org per client'" | "one team per account until one team pays; then more teams, each ${{teamPrice}} or free within a limit" | 36-37, 39 | kb PR | E3 (after #380) |
| 28 | `audience.md:64` A2 | "The free cap (3 libraries) is where they convert" | Add A2b: "The third member is where they convert", tested by refused invitations then upgrades | 52 | kb PR | E3, member switch on |
| 29 | `plan.md:21` goal tree L1 | "(3 libraries, 100 MB, or asked for hourly)" | E3: "(a third member refused, 3 libraries, {{freeMb}} MB, the updates limit)" | 47-53 | kb PR | E3 |
| 30 | `plan.md:115` risk | "Renewals and metered invoices never run live" | "A ${{teamPrice}} renewal paid in advance never run live" (#50's new check) | 173 | kb PR | E3 |
| 31 | `kb/launch/copy.md:7`, `:108`; `listings.md:16` | "Paid plans can be bought today, so every text… states the prices" | E1: "Paid plans cannot be bought until the paid-plan bound is live (#350, #406). State prices only as the pricing page shows them; never invite an upgrade." E3: "Team can be bought; state the plan table" (only if #379's `## Live` shows Checkout open) | 125 | kb PR | E1, E3 |
| 32 | `copy.md:29`, `:45`, `:71`, `:90` | "Free up to 100 MB. No seats."; per-GB lines; "You pay when you need a 4th library…" | `:29` "Free for up to {{freeMembers}} people." `:45`, `:71`, `:90`: the row 17 price line; `:90` ends with the row 19 answer | 14-22 | kb PR | E3 |
| 33 | `copy.md:65`, `:96`, `:106`, `:107`, `:120` | sync by plan; claims rows citing D5, D6 | E2 then E3 as row 18; claims rows cite D33 and the live pricing page | 22 | kb PR | E2, E3 |
| 34 | `drafts/2026-11-27-issue-problem-page-many-repos.md` | The draft of the live guide | Remove it (`drafts/README.md`: remove once published); the guide is live since 2026-12-06 | n/a | kb PR | now |
| 35 | `drafts/2026-11-27-issue-site-wording.md`, `2026-12-02-site-read-only-repo-access-unattended-agent.md` | Copies of #139 and #318 | Follow the issue; do not edit both | n/a | kb PR | with 11-13 |
| 36 | `drafts/2026-11-26-one-to-one-outreach-options.md:73` | "4+ crosses the free plan" | Stays true (Free keeps 3 libraries). At E3, if revived: "4+ repos, or a third person, crosses Free" | 18, 20 | kb PR (parked) | E3 |
| 37 | Enterprise line on any marketing page | none | "Enterprise: contact us." Nothing more until its limits are designed | 8, 16 | owner | E3 |

Left alone: `baseline.md` (a dated snapshot); `messaging.md:59` ("every 5 minutes", avoid "live"): stays true until webhooks exist (line 22); `kb/launch/first-week.md`'s free embedding lines (line 90, "Unchanged").

## Order of switch-day work (E3)

1. Confirm the trigger: `## Live` on #379 and #381; read `/pricing.md`; note each number and whether Checkout is open.
2. Check the live site pages #381 had to change (rows 1-8) against the live pricing page. Anything missed: a `marketing` issue the same day.
3. One kb PR: rows 16-33, numbers from the live page, and the two `## Under D33 (not live yet)` sections folded into the body and removed.
4. One comment on each open `marketing` issue (#139, #318, #364, #367, #362) with its rows. An issue already built gets a new `marketing` issue instead.
5. Persona: no price post. A changelog post only through `post-validator`, inside the 1-in-10 rule.
6. Monday truth check (M-029) includes the D33 PRs.
7. When the member switch goes on: rows 19, 25, 28 gain "a third member" in public text.

## Before switch day

- **Now: one comment on #381** (blocked on #379) with rows 1-9 and 37, and four asks:
  - add the live guide (rows 5-6), `connect.md:137` (row 7) and `llms.txt` (row 8), which its list misses;
  - the placeholder names;
  - whether #379 moves paid daily and hourly libraries to 5 minutes (rows 7, 15);
  - "team" or "organization" in public words: D33 says team (line 35); the product screens say organization (PR #394's messages).
  
  It proposes words only, in a private repository, so nothing D33 is published. If the lead prefers, the same text goes in as a `marketing` issue linked from #381.
- **Not now: the open `marketing` issues.** Their lines are true today (`billing-model.md:177`), and #139 and #318 are `ready`: rewriting them now would put D33 terms on the site if they are built first.
- **At E1:** kb PR for row 31; record in `metrics.md` that upgrades (goal-tree L2) are zero by construction while Checkout is closed; withdraw #362's held entry (row 10).
- **At E2:** kb PR for the E2 parts of rows 18, 19, 25, 33; one comment each on #139, #318, #367 with their E2 lines (rows 12-14), since they may be built before E3.
- **Watch:** PRs #389, #390, #394, #399, #405, #406 and tickets #374-#381 in each run; a `## Live` on any of them is the cue.
