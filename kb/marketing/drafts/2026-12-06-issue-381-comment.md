Filed by: marketer, kb/marketing/drafts/2026-12-06-d33-switch-plan.md

## Marketing's words for D33 (proposal)

Proposed words for the pages this ticket changes, from marketing's switch plan. Words only: prices and limits stay the owner's, every number is a placeholder (the names marked as proposed are for this ticket to pick), and nothing here is meant to go live before #379 and this ticket do. Production runs D5 and D6 until then.

Columns: "Source" is the line of `kb/billing-model.md`; "Event" E2 is #377 live (free libraries sync every 5 minutes), E3 is #379 and this ticket live. The triage's extended list above does not yet name rows 5 to 8.

### Pages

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
| 37 | Enterprise line on any marketing page | none | "Enterprise: contact us." Nothing more until its limits are designed | 8, 16 | owner | E3 |

### Placeholders

Site text uses placeholders, never typed numbers (#381, criterion 2). `{{freeMb}}` and `{{freeLibraries}}` exist (`apps/web/app/(marketing)/_lib/content.ts:37-38`). The others are proposed names; #381 picks the real ones: `{{teamPrice}}`, `{{freeMembers}}`, `{{teamGb}}`, `{{freePages}}`, `{{teamPages}}`. In `kb/` text, which nothing fills, the marketer writes the number read from the live pricing page on switch day. Throughput has no placeholder until the owner publishes a number.

### Asks

- add the live guide (rows 5-6), `connect.md:137` (row 7) and `llms.txt` (row 8), which the list in this ticket misses;
- the placeholder names;
- whether #379 moves paid daily and hourly libraries to 5 minutes (rows 7, 15);
- "team" or "organization" in public words: D33 says team (line 35); the product screens say organization (PR #394's messages).

Row 15, for reference:

| # | Place | Current words (short) | Proposed switch-day words | Source | Owner | Event |
|---|---|---|---|---|---|---|
| 15 | #364 `llms.txt` block and its citation row | "(a day, an hour or 5 minutes)" | As row 7, same condition | 22 | issue #364 | E3 |

Marketing comments on its own open issues (#139, #318, #362, #364, #367) only when each step is live, so nothing D33 reaches the site early.
