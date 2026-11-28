---
name: shoko-kb
description: How Shoko's knowledge base stays true and small: where each kind of fact lives, who may write which file, how current state is kept apart from history, the size and freshness rules, and how lessons become skills. Load when writing to kb/, auditing it, or deciding where something should be recorded.
---

# Knowledge base

Goal: an agent with no memory finds the current, true answer in one short read, and no file says something that is no longer so.

## Where a fact lives

One home per fact; everywhere else links to it.

| Fact | Home |
|---|---|
| A decision and its reason | `kb/decisions.md` |
| How the system is built | `kb/architecture.md` |
| How to work in the code | `kb/dev-guide.md` |
| How production is run: runbooks, and each dated proof that it was checked | `kb/infra.md` |
| What attackers tried, and accepted risks | `kb/security-review.md` |
| Where the build and launch stand | `kb/plan.md`, `kb/launch-checklist.md` |
| What only the owner can do | `kb/owner-actions.md` |
| Money | `kb/spend.md`, `kb/unit-economics.md` |
| Reliability targets, weekly numbers, incidents, escaped defects | `kb/reliability.md` |
| A cited fact about a vendor, a market or a standard | `kb/research/<topic>.md` |
| The lead's memory between runs | `kb/lead/` |
| What the retrospectives decided, and whether it worked | `kb/retro/` |
| Marketing | `kb/marketing/`, `kb/launch/` |
| Work to do | A GitHub issue (`shoko-backlog`). Never a TODO in the kb |
| How we work, and mistakes already paid for | The skill it belongs to, not the kb |

## Who writes

| Files | Writer |
|---|---|
| `decisions.md`, `architecture.md`, `dev-guide.md` | The `implementer`, in the PR that changes the behaviour |
| What it did and verified in production, in `infra.md`, `spend.md` and the status files | `release`, in its records PR |
| Everything else in the status files (`plan.md`, `owner-actions.md`, `launch-checklist.md`): what a merged record, a closed issue or an owner decision made stale; audits; archiving | `librarian`, briefed by the lead, after the `release` PR has merged |
| `reliability.md` | `watch`: the weekly numbers. `librarian`: targets, incidents, escaped defects |
| `security-review.md` | The `implementer` of a fix records the finding and its proof; `librarian` records a sweep's result |
| `unit-economics.md`, `README.md` | `librarian`; whoever adds a kb file adds its row to `README.md` |
| `research/` | `researcher` |
| `kb/lead/` memory | The lead |
| `kb/retro/` memory; changes to agents, skills, `CLAUDE.md` and the manuals | `retro`; the owner merges the changes |
| `kb/marketing/`, `kb/launch/` | `marketer` |

Status files are single-writer: one PR at a time touches them, sequenced by the lead.

## Rules

- **Current state first.** A file opens with what is true now, short enough to act on. Dated records follow, newest first. A reader should never have to replay history to learn the present.
- **Replace, do not append.** When a fact changes, rewrite the sentence. Superseded text is removed or archived, not left beside its replacement.
- **Everything that can rot carries its date or commit.** "Verified" names when, on which commit, and how.
- **Archive, do not delete, evidence.** A dated "Verified" record in `infra.md` that is older than 30 days and superseded by a later check of the same thing moves word for word to `kb/archive/infra-YYYY-MM.md`, leaving one line with a link. Decisions and `security-review.md` are never archived: agents are told to search them.
- **Size.** The current-state part of a status file stays under 400 words; a memory file an agent reads in full every run (`STATE.md`) under 60 lines. A file over its size gets a `kb` ticket for the `librarian`; it never stops a `release` record from being added.
- **Not verified is a state.** Write ✅ Done, 🚧 In progress, ❌ Not started, and "not measured" or "not verified" where that is the truth.
- **No secrets, no personal data, no customer content.**

## Keeping it relevant

| When | What |
|---|---|
| Every PR | The author makes the kb true for what the PR changes (`shoko-done`, item 5) |
| After every deploy's record has merged | Status files reconciled with what is now live; closed issues no longer described as open (search for `#<number>`) |
| Weekly | One area audited against the code and the product, in rotation: the status files, architecture, dev-guide, infra runbooks, security residual risks. (Skills and agents against how work was really done are `retro`'s, at every delivery) |
| Monthly | Archive pass; size check; `kb/README.md` lists every file |

An audit checks statements, not style: each claim is confirmed (`path:line`, command output, a record) or corrected, or marked "not verified" when it cannot be checked. Drift (two places that say different things) is fixed in the audit's PR, not filed: the wrong place is corrected, or replaced with a link to the one place that keeps the fact. Since D28 a records PR merges without review, so fixing costs less than a ticket. Only what a kb PR cannot fix becomes an issue with the label `kb`: a decision the code no longer follows, product work, an owner-only file.

## Lessons

A mistake paid for once is fixed. Paid for twice, it becomes a row in "Pitfalls already paid for" in the skill it belongs to, or a gate in an agent. The `retro` agent decides these changes, each with a measure, and the owner merges them (`kb/retro/README.md`). A pitfall that tooling has made impossible is deleted. Skills state goals and standards, not steps, and stay short enough to be read every time.
