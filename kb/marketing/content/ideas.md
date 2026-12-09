# Ideas

The queue the Friday run plans from. One row per idea, newest first. At most 40 rows: on Friday delete rows past their expiry, rows used (their slot is ✅ in [schedule.md](schedule.md) or a row in `posts.md`) and the weakest rows over 40. An idea is a pointer: its facts are checked when it is drafted ([sources.md](sources.md), "Rules").

Expiry: news 3 days after its date, papers 14 days, evergreen none.

| added | category | idea | source | expires | status |
|---|---|---|---|---|---|
| 2026-12-08 | Shoko news | Shoko is listed on the Official MCP Registry (`com.stillshoko/shoko`, since 2026-12-07) and on Glama, so MCP clients that read the registry can find it | `kb/launch/listings.md` "Check 2026-12-07"; `STATE.md` 2026-12-08 | 2026-12-21 | planned 2026-12-10 |
| 2026-12-08 | Field notes | Fencing tool results against prompt injection: what it stops, what it does not (plan topic 5) | `plan.md` "First topics"; `brand.md` "We write" | none | planned 2026-12-09 |
| 2026-12-08 | Take | Tool descriptions are prompts: review them like code | `categories/takes.md` example; MCP spec on tool descriptions (check) | none | planned 2026-12-12 |
| 2026-12-08 | Field notes | MCP errors an agent can recover from: the error says what to do next (retry, narrow the query, ask the user) | MCP spec on tool errors (check) | none | open |
| 2026-12-08 | Field notes | Rate limits for agents: return the wait time so the agent waits instead of retrying in a loop | Our MCP server's rate-limit response (check in `apps/`) | none | open |
| 2026-12-08 | Thought leadership | Context for agents is a retrieval problem before it is a context-window problem | Post 5 (grep vs semantic); `messaging.md` | none | open |
| 2026-12-08 | Build log | The author of a change never approves it: why our agents split writing, reviewing and approving | `kb/decisions.md` D28; `CLAUDE.md` "Merging is deploying" | none | open |
| 2026-12-08 | Build log | Every change to how our agents work carries a measure, and the result is recorded | `kb/retro/ledger.md` (count the rows with a result) | none | open |
| 2026-12-08 | Question | How do you give an AI agent access to more than one repository today? | `audience.md` segment 1 | none | open |
