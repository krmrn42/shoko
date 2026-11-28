# Quality attributes

What every change to Shoko must keep true, and how `merge-gate` checks it against a diff (gate 11). The sources stay where they are; this page lists them so one review can hold a change against all of them. Owner-only (`.github/CODEOWNERS`). Drafted 2026-11-27 from the decisions and targets below (issue #212). The owner confirms or edits it in the PR that adds it.

Order matters: when two pull against each other, the higher one wins.

| # | Attribute | Holds when | Source | What the reviewer looks for in a diff |
|---|---|---|---|---|
| 1 | **Tenant isolation** | No principal reads a library it has no grant to. Every read path goes through the one access resolver. Access is read-only, per library | D2, D16, D17 | A new query, tool or endpoint that reaches library data without the resolver; a cache or log keyed without the organization |
| 2 | **Secrets and personal data** | Customer tokens are sealed at rest and opened only where they are used. No secret or credential is written to a log, URL, error or repository. No personal data goes to an outside service that the privacy page does not name | D15, `kb/security-review.md`, `apps/web/content/pages/privacy.md`, `subprocessors.md` | New logging of request bodies, headers or redirect URLs; a new vendor call; a new cookie |
| 3 | **Correct answers** | What an agent gets from `search`, `grep`, `glob` and `read` is what the source holds now, within the freshness its plan promises | D1, D3, D12, D14a | A change to chunking, indexing, sync or the tools without a test that compares results with the source |
| 4 | **Time to a first answer** | A new team gets from sign-up to a correct agent answer in as few steps as today, or fewer | `CLAUDE.md` goal, D1 | A new required step, screen or wait in sign-up, adding a library or connecting a client |
| 5 | **Reliability** | The targets in `kb/reliability.md`, "Targets": the smoke test passes, warm MCP tool calls p95 under 2 s, cold start under 10 s, warm web pages p95 under 1.5 s, no new error class. Those numbers are **proposed, not yet confirmed by the owner** | `kb/reliability.md`, D8 | Work added on the request path (a call, a query in a loop); a held transaction or lock around a provider call; an unhandled rejection |
| 6 | **Reversible** | Rolling back to the previous revision restores service. A migration is append-only, and the code running now works on the new schema. Anything that needs setup in production ships switched off and says how to switch it on | `shoko-deploy`, "When a pull request merges", items 4 and 5 | A destructive or renaming migration; a format written that the previous revision cannot read; a required secret or setting that is not there yet |
| 7 | **Cost** | Idle infrastructure stays under $20 a month. Nothing recurring is added without the owner. Usage cost per customer stays below what they pay | D23, `kb/unit-economics.md` | A new service, minimum instance, scheduled job, vendor plan or per-request paid call |
| 8 | **Accessible, and in the canon** | Black and white, IBM Plex, few words; keyboard reachable, labelled, readable in light and dark; third-party marks as their owners require | D21, D21a, `shoko-map` canon, `shoko-docs` | UI without a `journey-tester` pass on the head; new colour, hype words, an icon-only control without a label |
| 9 | **Tested** | The tests `shoko-testing` requires for the kind of change exist and assert outcomes. Coverage floors and the 90% changed-lines gate hold | `shoko-testing` | A bug fix without a regression test; a lowered threshold; tests that only assert that something was called |

A change may knowingly trade one of these away only through a decision in `kb/decisions.md` (an accepted risk, as D26 records for #74's N5). That makes it owner-only.

<!-- approvals test of #212, never merged -->
