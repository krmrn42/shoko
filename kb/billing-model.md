# Billing model

**Current state (2026-12-05).**

- **Decided by the owner, not yet built** (#370, [owner decision](https://github.com/krmrn42/shoko/issues/370#issuecomment-7451801894); [D33](decisions.md)): a flat price per team, with three tiers.
- **Production still runs the per-GB model** of D5, D6 and D18, until the build replaces it.
- **The numbers behind it** are in [research/reference-org.md](research/reference-org.md).
- **Open questions are listed at the end of this page.** Their answers become D33 details.

Legend: **[M]** measured, **[A]** assumed, **[I]** inferred from the numbers, **[R]** recommended, waiting for the owner.

## The model

| | Free | Team | Enterprise |
|---|---|---|---|
| Price | $0 | $20 a team a month, paid in advance | Contact us; custom |
| Documents | Up to Y, across all of the team's sources | Unlimited | Custom |
| Storage | | Up to 5 GB | Custom |
| Size of one document | 1 MB of text (D6, `MAX_FILE_BYTES`) | Same | Same |
| Overage | None. Adding stops at the limit | None. Adding stops at the limit | Custom |

- **A company can have several teams.** Each team is on Free or Team and is billed on its own. A whole company can instead be on Enterprise, with its own limits; those are not designed yet.
- **What a limit stops.** Only *adding* stops. Search, reads, deletions and edits that do not grow the content keep working. This is how the free cap works today (D18, "Cancel").
- **Alerts.** Owners and admins are told at 80%, 90%, 95% and 99% of each limit, and when it is reached.
  - Each alert goes out once per crossing, by email and as a dashboard notice.
  - Each alert names the limit, what stops, and the two ways out: remove content, or upgrade.
  - Email is sent by the worker's tick, as for the spending-limit email (D32).
- **Units stay decimal:** 1 GB is 10⁹ bytes (D5 details). Storage is the extracted text Shoko keeps, which is the number shown today.

## Why this unit

Measured on a real engineering organization, the reference org ([research](research/reference-org.md)) [M]:

- **Documentation is small.** Its whole documentation is 70 MB, and it grows by about 9 MB a month. At $5 per GB-month, every documentation team pays only the $5 minimum, whatever it does.
- **Usage grows with people, not with GB.** A developer's agents make about 176 search and read operations a day on the default branch. Teams join with their own sources and their own developers.
- **Per team holds its margin as the org grows** [I]. The org grows to 5 GB with 5 teams over 24 months (`research/reference-org/tools/growth.py`):

  | Pricing | Margin |
  |---|---|
  | $20 per team | 56–81% |
  | Today's model | −26% to −88% |

## What a team costs us

`research/reference-org/tools/team_at_cap.py` models one $20 team with 8 developers at the measured operation rate ([output](research/reference-org/data/team-at-cap.txt)). Each cell is our monthly cost, then the margin. [I]

| Stored | 0.022 GB re-indexed a month (measured) | 0.25 GB | 0.5 GB | 1 GB | 2 GB |
|---|---|---|---|---|---|
| 0.07 GB (the reference org) | $1.91, 90% | $4.58, 77% | $7.50, 62% | $13.35, 33% | $25.05, −25% |
| 1 GB | $2.93, 85% | $5.60, 72% | $8.52, 57% | $14.37, 28% | $26.07, −30% |
| 5 GB (the cap) | $7.54, 62% | $10.21, 49% | $13.13, 34% | $18.98, 5% | $30.68, −53% |

- **Re-indexing drives the cost, not storage.** A full 5 GB team that changes as little as documentation does keeps 62%.
- **A 5 GB team re-indexing a third of its content each month loses money.** That is the reference org's turnover, about 1.6 GB a month at the cap. Nothing in the decided limits bounds re-indexing, so a guardrail is needed (open question 2). This is the same hole as #350.
- **Importing 5 GB costs $58.50 once.** It is repaid in 5 months at documentation-like churn, and in 9 months at 0.5 GB a month.
- **Agent operations are cheap at measured use and open-ended at the rate limit.**
  - Measured use, 8 developers: $0.56 to $1.26 a month.
  - Upper bound, 587 operations a day per developer: $1.88 to $4.20.
  - Today's per-organization rate limit, 5 calls a second sustained (`DEFAULT_ORG_RATE_LIMIT`): 13 M operations a month, $173 to $387.
  - The cost per operation is assumed, not measured. `watch` can measure it in production as Cloud Run instance-seconds per MCP request.

## Guardrails not on the pricing page

These apply to every tier, and the terms call them fair use. They exist so that a flat price cannot be made to cost us more than it earns.

| Guardrail | Today | Proposed |
|---|---|---|
| Size of one document | 1 MB of text; binary and vendored files skipped | Unchanged |
| Free embedding a day | 150 MB per person, 200 MB globally, with a reserve (D6) | Unchanged |
| Query embeddings | #354 / PR #359: a budget per organization a day | Unchanged, per team |
| Re-indexing a month | None on paid (#350) | **[R]** 0.5 GB a team after the first import, with the same alerts. At the limit, that month's changes to existing documents wait for the next month. Worst case at the cap: 34% margin. That is 23 times the reference org's whole monthly churn |
| Operations | 1 call a second per agent (60 burst), 5 a second per organization | **[R]** Slow down past a monthly number, don't stop. Set the number once the cost per operation is measured; 1 M a team a month would be 7 times the upper bound |

## Why a company adds a second team

- **Isolation between teams.** One team's agents don't read another team's sources. One team's admins manage their own sources and keys without a central admin.
- **Its own budget.** Each team is its own invoice and its own owner.
- **More room.** The 5 GB cap applies per team.

**A caveat [I].** Groups already isolate libraries *inside* one organization (D17): members read only what their groups grant. So a documentation-only company could run every team in one $20 team with groups.

- **What still pushes it to separate teams:**
  - owners and admins read every library of their team (D17);
  - one bill;
  - one 5 GB cap. For documentation alone, the cap is reached only with Jira, Confluence or code, not with Markdown.
- **What it costs us if they don't** [I]: the reference org, all 40 developers in one $20 team, costs us about $4 a month, which is about 79% margin. The cost is revenue, not margin.
- **[R]** Don't restrict groups now. Measure how many paying companies run more than one team before deciding.

## Other reasons a company pays more

Each is a candidate for Team or Enterprise, not decided:

| Reason | What the customer runs into | Evidence |
|---|---|---|
| Throughput for agent fleets | 429s once CI agents, automation or parallel subagents grow | One developer's agents made about 1,500 file operations a day across all repositories [M] |
| Branches and open pull requests | Agents working on a change can't search the branch it lives on | 33% of documentation operations ran on worktrees [M] |
| More sources | Jira, Confluence, Notion, Linear, Drive, code | Code drew about 600 searches and reads a day, 3.4 times documentation's default branch [M] |
| Audit of what agents read | Security asks which agent read what | Agents are short-lived: 168 checkout locations a month [M] |
| Insight for document owners | Searches with no result, documents never read | 87% of the bytes got about 5 operations a day [M] |
| Several teams under one company | One invoice, shared admins, SSO, SCIM | Enterprise |

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Free: team created
    Free --> Team: Checkout, $20 paid in advance
    Team --> PastDue: renewal payment fails
    PastDue --> Team: payment succeeds
    PastDue --> EndedUnpaid: Stripe ends it after its retries
    Team --> Free: cancelled, at the end of the paid month
    EndedUnpaid --> Free: libraries over the free allowance hidden at day 14, deleted at day 30
```

- **Upgrade.** Checkout charges $20 at once, and the limits rise immediately. Monthly renewals are charged in advance, with no proration and no usage line.
- **Payment failure** (D18, unchanged): 7 days of grace with syncing, then syncing stops and search keeps working.
- **Ending for non-payment** (D18 and N7, unchanged except for the allowance):
  - the owner is emailed;
  - at day 14, libraries over the free allowance stop being searchable;
  - at day 30, they are deleted.
  - "Over the free allowance" becomes "beyond Y documents, oldest libraries first".
- **Cancel.** The team returns to Free at the end of the paid month. Today nothing is deleted and everything stays searchable. Up to 5 GB kept for free costs us up to $5 a month per cancelled team (open question 4).
- **Downgrade below a limit.** Adding stops; nothing is deleted while the team is in good standing.

## What goes away from today's billing

Once the build ships, flat prices paid in advance make these unnecessary:

- the usage meter (weighted GB-days, `shoko_weighted_gb_days_v2`);
- the spending limit and its period projection (#201, PR #345);
- the credit tiers by paid invoices ($50, $500, maximum) and the invoices that count (#356);
- Stripe billing thresholds;
- the sync-frequency multiplier, and the billable floor for frequent syncs.

The $5 minimum becomes the $20 Team price. A price paid in advance has no arrears to secure, and that is what N7's credit control existed for.

## Use cases

| Case | Answer under this model |
|---|---|
| Solo developer tries Shoko | Free, up to Y documents; alerts as it fills |
| A team connects its documentation | Free while it fits, then Team at $20 |
| A second team joins | A second team: $20, or Free while it fits |
| One team imports a large archive | Counts toward 5 GB; alerts at 80%, then adding stops at the cap |
| A source rewrites itself constantly (generated documents) | Re-indexing guardrail (open question 2) |
| An agent fleet loops on search | Rate limits now; a monthly operations guardrail later (open question 2) |
| A company wants 50 GB, SSO, audit or invoicing | Enterprise, by contact |
| The card fails | Grace, then hide, then delete over the free allowance (D18) |
| The owner cancels | Free at the end of the month (open question 4) |
| The owner deletes the team | Subscription cancelled first, with no final usage invoice (D18, N8, simplified) |
| Refund or dispute | No credit tiers to corrupt. A dispute ends the subscription as non-payment (D18) |
| ACH confirms days later | #43 still applies: the plan must follow the invoice, not only the status |

## Tickets

| Ticket | What changes |
|---|---|
| #350 (P0) | The re-indexing guardrail (open question 2) is the lasting fix. Under a flat price, unbounded re-embedding is pure cost |
| #354, PR #359 | Still needed: query embeddings are a cost under any price. Per team |
| #201, PR #345 | The spending limit is removed with the meter. Keep production safe until then; no new work on the spending limit beyond that |
| #356 | Obsolete once the credit tiers are gone. Until then, it protects the live model |
| #355 | Replaced by the limit alerts. Wording under the N7 hold ends with the hold |
| #278 | The dashboard home shows the team's documents against Y, storage against 5 GB, re-indexing against its guardrail, and the plan. No bill projection |
| #43 | Unchanged: a subscription paid in advance still must not stay on when the payment fails later |
| #50 | The meter goes away. The check becomes "a paying team's $20 invoice and limits in production" |
| #175 | Unchanged: our own costs and budget alerts, not the customer's |
| #165 | Simpler: deletion cancels a flat subscription, with no usage to report |

## Open questions for the owner

Each has a recommendation **[R]**. Answers go to #370 as `## Owner decision` and into D33.

1. **The value of Y.**
   - **[R]** 1,000 documents.
   - The reference org's handbook, architecture and specs together are about 280 documents; all its living documents are about 2,400 [M]. A solo developer fits; a real team outgrows it.
   - Worst case: 1,000 documents at the 1 MB cap is 1 GB, indexed for $11.70. The daily free embedding budgets (D6) stay, and spread it over at least 7 days.
2. **Fair use for re-indexing and operations.** Neither is in the decided limits, and either can make a flat team cost more than $20.
   - **[R]** 0.5 GB re-indexed a team per month after the first import, with the same alerts.
   - **[R]** Slow operations down, don't stop them, past a monthly number set once `watch` has measured the cost per operation.
3. **Free teams per company.** A person could create many free teams of Y documents each.
   - **[R]** Keep today's rule: the free allowance is per person, pooled across every free team that person creates (D6).
   - Lift the "3 organizations per person" limit for paid teams only.
4. **Content of a cancelled team over the free allowance.**
   - Today: kept and searchable forever, up to $5 a month per team at the cap.
   - **[R]** Searchable for 30 days, then the same hide-and-delete schedule as non-payment, after an email.
5. **Sync frequency per tier.**
   - **[R]** Free syncs daily, as today. Team includes every 5 minutes.
   - Measured, 5-minute sync re-indexes 32.1 MB a month against 22.4 MB at daily [M]. Charging for freshness earns little and is one more thing to explain.

## Build, to file once the questions are answered

- **Model.** "Team" is today's organization: the tenant boundary, with its own libraries, agents, groups and Stripe subscription. Grouping teams under one company is Enterprise work, later.
- **Slices:**
  1. Stripe: one $20 licensed price; remove the meter, the thresholds and the credit tiers.
  2. Limits: documents (Free, Y) and storage (Team, 5 GB) in `@shoko/billing` and the sync engine; the re-indexing guardrail.
  3. Alerts at 80, 90, 95 and 99%, and at the limit, by the worker's tick.
  4. Dashboard: usage and plan per team (#278).
  5. Pricing page, terms and help text (`shoko-docs`).
  6. Migrating paying organizations, if any, from the metered price.
