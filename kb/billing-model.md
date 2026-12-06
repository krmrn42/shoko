# Billing model

**Current state (2026-12-05).**

- **Decided by the owner, not yet built** ([D33](decisions.md); #370, owner decisions [1](https://github.com/krmrn42/shoko/issues/370#issuecomment-7451801894), [2](https://github.com/krmrn42/shoko/issues/370#issuecomment-7453150775), [3](https://github.com/krmrn42/shoko/issues/370#issuecomment-7453289388), [4](https://github.com/krmrn42/shoko/issues/370#issuecomment-7453686133), [5](https://github.com/krmrn42/shoko/issues/370#issuecomment-7453851675)): a flat price per team, three tiers, limits by size of text, sync close to live on every tier.
- **Production still runs the per-GB model** of D5, D6 and D18 until the build replaces it.
- **The numbers behind it** are in [research/reference-org.md](research/reference-org.md).
- **One open question** is at the end of this page: the re-indexing allowance.

Legend: **[M]** measured, **[A]** assumed, **[I]** inferred from the numbers, **[R]** recommended, waiting for the owner.

## The model

| | Free | Team | Enterprise |
|---|---|---|---|
| Price | $0 | $20 a team a month, paid in advance | Contact us; custom |
| Text stored | 100 MB, about 33,000 pages | 1 GB, about 330,000 pages | Custom |
| Members | Up to 2 | No limit | Custom |
| Agent throughput | N operations a day per team | A higher N | Custom |
| Libraries | 3 (D6) | No limit | Custom |
| Re-indexing a month | **[R]** Up to the text cap | **[R]** Up to the text cap | Custom |
| Sync | Every 5 minutes; live once webhooks exist | Same | Same |
| Size of one document | 1 MB of text (D6, `MAX_FILE_BYTES`) | Same | Same |
| Overage | None | None | Custom |

- **The unit is text stored**, the extracted text Shoko keeps (the number the dashboard shows today), not the size of a repository: the reference org's repositories weigh gigabytes on GitHub, and their text is 70 MB [M].
- **Pages first, GB second.** "1 GB" reads small; the plan table leads with pages. A page is taken as 3 KB of text [A].
- **Throughput numbers come from real usage.** "Free throughput is limited at N operations a day per team" is the statement; N is a setting, chosen once users' usage and our cost per operation (#373) are measured.
- **Units stay decimal:** 1 GB is 10⁹ bytes (D5 details).
- **Sync is close to live on every tier**, because freshness is the product: "with daily sync we won't convert customers". A sync that finds no change costs about $0.09 to $0.20 per library a month at every 5 minutes, whatever its size (`unit-economics.md`, "with deltas").

## Teams and organizations

- **A team** is today's organization: the tenant boundary, with its own libraries, agents, groups, members and plan. One team's agents never read another team's libraries.
- **Without a paid team, an account has one team.**
- **One paid team unlocks the organization:** a company that pays for at least one team can create more teams under one organization. Each new team is $20, or Free within a limit on free teams: each paid team unlocks one free team.
- **Why free teams are not a loophole.** Splitting content into free teams costs the customer isolation: one agent reads one team's libraries, so an agent that needs a set of documents needs them in one team, or someone juggles tokens. Each free team also has its own 2-member and throughput limits.
- **Starting values can tighten.** The number of free teams a paid team unlocks is a setting, lowered for new sign-ups if we see drift.
- **[R]** Inside an organization each free team has its own 100 MB. D6's pool per person (100 MB and 3 libraries across the free organizations one person created) applies only outside a paying organization.
- **[R]** When the last paid team ends, the free teams it unlocked stay searchable and adding to them waits until a team pays again.

## Limits are clear, and warn before they bite

The capability the build needs first: every limit has a number on the plan table, a meter on the dashboard (#278), alerts, and a stated behaviour when it is reached. The exact mechanism of each can change later.

| Limit | When it is reached |
|---|---|
| Text stored | New and growing documents wait in the sync queue until the team upgrades or removes content. Deletions and changes that do not grow still apply (D6 details, "At a cap a sync does not stop") |
| Re-indexing a month | Changed documents wait in the queue until the period resets or the limit is raised; their indexed version stays searchable |
| Agent throughput | Search slows down; it never stops. The agent's tool result says it was slowed and why |
| Members (Free) | A third member cannot join; the invitation screen offers the upgrade |
| Free teams | Creating one more offers a paid team |

- **Alerts** at 80%, 90%, 95% and 99% of each limit, and when it is reached: once per crossing, by email to owners and admins and as a dashboard notice, sent by the worker's tick as the spending-limit email is today (D32).
- **Each alert names** the limit, what waits or slows, and the ways out: remove content, wait for the period, or upgrade.

## Why this unit

Measured on a real engineering organization, the reference org ([research](research/reference-org.md)) [M]:

- **Documentation is small.** Its whole documentation is 70 MB, of which 22 MB is living documents, and it grows by about 9 MB a month. At $5 per GB-month every documentation team pays only the minimum.
- **Usage grows with people.** A developer's agents make about 176 search and read operations a day on the default branch, up to 587 counting branches. Teams join with their own sources and developers.
- **Per team holds its margin as a company grows** [I]: five teams joining over 24 months, to 5 GB in total (`research/reference-org/tools/growth.py`): $20 per team 56–81%, today's model −26% to −88%.
- **Why not document counts.** The same 70 MB is 44,828 documents: 42,441 archive files of about 1 KB, and 137 architecture documents averaging 14 KB [M]. A count would charge for the cheap archive and for issue trackers' many small items, and it would still need a size cap.
- **Why not GB re-indexed.** It is our largest cost but customers cannot predict it, and it charges for edits, which is the freshness they pay for. It stays a guardrail, sized from the text cap.

## What a team costs us

`research/reference-org/tools/team_at_cap.py`: 8 developers at the measured operation rate, 5 libraries syncing every 5 minutes ([output](research/reference-org/data/team-at-cap.txt)). Monthly cost, then the margin on $20 [I]:

| Stored | 0.032 GB re-indexed a month (the reference org at 5-minute sync) | 0.25 GB | 0.5 GB | 1 GB (the allowance, used up) | 2 GB |
|---|---|---|---|---|---|
| 0.07 GB (the reference org) | $2.78, 86% | $5.33, 73% | $8.25, 59% | $14.10, 29% | $25.80, −29% |
| 1 GB (the cap) | $3.80, 81% | $6.35, 68% | $9.27, 54% | $15.12, 24% | $26.82, −34% |

- **Re-indexing drives the cost, not storage.** At the reference org's turnover (46% of what is stored a month at 5-minute sync) a full 1 GB team costs about $8.80, 56%.
- **The allowance sets the floor.** With re-indexing capped at the text cap, the worst full team keeps 24%. Without it, a team that rewrites its content costs without bound (#350).
- **Importing 1 GB costs $11.70 once**, repaid in one to two and a half months.
- **A Free team** at 100 MB, 2 developers at 587 operations a day, 3 libraries: about $1.56 a month at the reference org's turnover (46 MB re-indexed), $2.19 with its allowance used up, and $1.17 once for the import.
- **Agent operations are cheap at measured use and open-ended at the rate limit.** 8 developers: $0.56 to $2.17 a month. Today's sustained organization rate limit (5 calls a second, `DEFAULT_ORG_RATE_LIMIT`): 13 M operations, about $200 a month. The cost per operation is assumed here. It changes as tools change, so it is tracked continuously, per tool, and `watch` reports it weekly (#373).

## Guardrails not on the plan table

Every tier; the terms call them fair use.

| Guardrail | Today | Under D33 |
|---|---|---|
| Size of one document | 1 MB of text; binary and vendored files skipped | Unchanged |
| Free embedding a day | 150 MB per person, 200 MB globally, with a reserve (D6) | Unchanged |
| Query embeddings | #354 / PR #359: a budget per organization a day | Unchanged, per team |
| Free library creations | 10 a person a day (D6) | Unchanged |

## Why a company adds a team, and pays more

- **Isolation.** One team's agents don't read another team's sources; its admins manage their own sources and keys.
- **Throughput.** Each team has its own throughput line, so more developers and agent fleets mean more teams or a bigger plan.
- **Members.** More than 2 people on a team means a paid team.
- **Room.** 1 GB per team.
- **A caveat [I].** Groups already isolate libraries inside one team (D17): members read only what their groups grant. A company can stay in one paid team with groups until its throughput or its 1 GB says otherwise; owners and admins still read every library of their team. **[R]** Don't restrict groups; measure how many paying companies run more than one team.

Other reasons a company pays more, candidates for Team or Enterprise, not decided:

| Reason | What the customer runs into | Evidence [M] |
|---|---|---|
| Branches and open pull requests | Agents working on a change can't search the branch it lives on | 33% of documentation operations ran on worktrees |
| More sources | Jira, Confluence, Notion, Linear, Drive, code | Code drew about 600 searches and reads a day, 3.4 times documentation's default branch |
| Audit of what agents read | Security asks which agent read what | Agents are short-lived: 168 checkout locations a month |
| Insight for document owners | Searches with no result, documents never read | 87% of the bytes got about 5 operations a day |
| Company controls | One invoice, shared admins, SSO, SCIM | Enterprise |

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Free: team created
    Free --> Team: Checkout, $20 paid in advance
    Team --> PastDue: renewal payment fails
    PastDue --> Team: payment succeeds
    PastDue --> EndedUnpaid: Stripe ends it after its retries
    Team --> Free: cancelled, at the end of the paid month
    EndedUnpaid --> Free: libraries over 100 MB hidden at day 14, deleted at day 30
```

- **Upgrade.** Checkout charges $20 at once and the limits rise immediately; what waited in the queue proceeds. Renewals are charged in advance, with no proration and no usage line.
- **Payment failure** (D18, unchanged): 7 days of grace with syncing, then syncing stops and search keeps working.
- **Ending for non-payment** (D18 and N7, unchanged except for the allowance): the owner is emailed; at day 14, libraries over 100 MB (oldest kept first) stop being searchable; at day 30 they are deleted.
- **Cancel.** The team returns to Free at the end of the paid month. Its content over 100 MB stays searchable for 30 days, then follows the non-payment schedule (hidden, then deleted), after an email. Today, before the build, nothing is deleted and everything stays searchable.
- **Downgrade below a limit.** Adding waits; nothing is deleted while the team is in good standing.
- **A paid team ends in an organization with free teams.** **[R]** The free teams it unlocked stay searchable; adding to them waits until a team pays again.

## What goes away from today's billing

Once the build ships, flat prices paid in advance make these unnecessary:

- the usage meter (weighted GB-days, `shoko_weighted_gb_days_v2`);
- the spending limit and its period projection (#201, PR #345);
- the credit tiers by paid invoices ($50, $500, maximum) and the invoices that count (#356);
- Stripe billing thresholds;
- the sync-frequency multiplier, the billable floors for frequent syncs, and daily-only sync on Free.

The $5 minimum becomes the $20 Team price. A price paid in advance has no arrears to secure, and that is what N7's credit control existed for.

## Use cases

| Case | Answer under this model |
|---|---|
| Solo developer tries Shoko | Free: 100 MB, 2 members, synced every 5 minutes |
| A third person joins the team | Team at $20 |
| A team's agents outgrow the free throughput | Search slows and says why; Team at $20 |
| A second team joins | Its own team: $20, or Free if a paid team unlocked one |
| One team imports a large archive | Counts toward 1 GB; alerts from 80%; new documents wait at the cap |
| A source rewrites itself constantly | Re-indexing allowance: changes wait for the next period |
| An agent fleet loops on search | Throughput line: search slows down |
| A company wants 50 GB, SSO, audit or invoicing | Enterprise, by contact |
| The card fails | Grace, then hide, then delete over 100 MB (D18) |
| The owner cancels | Free at the end of the month; content over 100 MB searchable for 30 days, then hidden and deleted after an email |
| The owner deletes the team | Subscription cancelled first, with no final usage invoice (D18, N8, simplified) |
| Refund or dispute | No credit tiers to corrupt. A dispute ends the subscription as non-payment (D18) |
| ACH confirms days later | #43 still applies: the plan must follow the invoice, not only the status |

## Tickets

| Ticket | What changes |
|---|---|
| #350 (P0) | The re-indexing allowance is the lasting fix: changes past it wait for the next period. The interim choice for the live metered model is still open on the ticket |
| #354, PR #359 | Still needed: query embeddings are a cost under any price. Per team |
| #201, PR #345 | The spending limit goes away with the meter. Keep production safe until then; no new spending-limit work beyond that |
| #356 | Obsolete once the credit tiers are gone. Until then it protects the live model |
| #355 | Replaced by the limit alerts. Wording under the N7 hold ends with the hold |
| #278 | The dashboard home shows each limit against its use: text stored against 100 MB or 1 GB, re-indexing this period, members, throughput, and the plan. No bill projection |
| #43 | Unchanged: a subscription paid in advance still must not stay on when a later payment fails |
| #50 | The meter goes away. The check becomes "a paying team's $20 invoice and its limits in production" |
| #175 | Unchanged: our own costs and budget alerts, not the customer's |
| #165 | Simpler: deletion cancels a flat subscription, with no usage to report |
| #373 | New: our cost per operation, tracked per tool and reported weekly; the input to the throughput numbers |
| #139, #318, #367, #362 (marketing) | Their pricing lines (per GB, sync by plan, spending limit) stay true until the build ships; the pricing page and every page that quotes plans change with it |

## Open question for the owner

**The re-indexing allowance.** The behaviour at the limit is decided (changes wait in the queue for the period or a higher limit); whether this limit exists, and its size, are not.

- **What it is.** Text stored caps what a team *has*. It does not cap how often that text *changes*, and every change is re-embedded and re-written, our largest cost ($11.70 per GB). The allowance is how much changed text a team's syncs may re-index in a month.
- **Why it is needed.** A source that rewrites itself (generated files, a timestamp in every file, bulk moves) can re-index its whole size at every 5-minute sync: up to 8,640 times a month. At 1 GB that is about $100,000 a month, against $20 (#350).
- **Who would meet it.** Almost nobody: the reference org re-indexes about 32 MB a month at 5-minute sync, 3% of a 1 GB allowance [M].
- **[R]** Keep it off the plan table, as fair use, equal to the text cap (100 MB a month on Free, 1 GB on Team, after the first import), with the same alerts. The worst full team then keeps 24% margin.
- **It shrinks if changed-chunk indexing ships** (#350 option C): a rewritten file whose paragraphs did not change would then cost nothing.

## Build, to file once the questions are answered

1. **Teams and organizations:** an organization above teams, unlocked by a paid team; free teams unlocked per paid team; 2 members on a free team.
2. **Stripe:** one $20 licensed price per team; remove the meter, the thresholds and the credit tiers.
3. **Cost per operation tracked per tool** (#373), so the throughput numbers can be set from data.
4. **Limits** in `@shoko/billing` and the sync engine: text stored (100 MB, 1 GB), the re-indexing allowance, the queue where waiting changes sit, and throughput per team in `@shoko/mcp-tools` (slow down, not stop).
5. **Sync every 5 minutes on every tier:** remove daily-only Free, the frequency multiplier and the billable floors; check the free queue (`sync-jobs-free`, one at a time) keeps up.
6. **Alerts** at 80, 90, 95 and 99%, and at the limit, by the worker's tick.
7. **Dashboard:** each limit against its use, per team (#278).
8. **Pricing page, terms and help text** (`shoko-docs`).
9. **Migrating paying organizations**, if any, from the metered price.
