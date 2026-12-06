# Reference organization: documentation volumes, churn and agent search load

Measured 2026-12-05 for #370 (billing model). Source data and tools: [reference-org/](reference-org/).

The **reference org** is a real engineering organization (about 75 repositories), anonymized here. Four of its repositories hold its documentation:

- `architecture`: architecture decisions and designs;
- `product`: product documents, plus a one-time archive import;
- `handbook`: the engineering handbook;
- `openspec`: an OpenSpec workspace (specs, active changes, archived changes).

Folder names specific to its domain are replaced in the data (for example `domain-a`, `project-a`). Agent usage is one developer's Claude Code transcripts over 34 days. Sessions there span several repositories, with code repositories checked out inside the OpenSpec workspace.

Legend: **[M]** measured here, **[A]** assumed, **[I]** inference from the numbers.

## Current state: the numbers

### Volumes [M]

Measured with Shoko's indexing rules (`packages/connectors/src/ignore.ts`, `MAX_FILE_BYTES`): text only, under 1 MB, vendored and generated files skipped.

| Repository | Group | Documents | Text | Median document |
|---|---|---|---|---|
| architecture | living | 137 | 1.97 MB | 7.5 KB |
| product | living | 1,526 | 12.80 MB | 2.4 KB |
| product | archive (imported once, 2026-10-22 and 10-27, never edited) | 42,441 | 47.63 MB | 1.0 KB |
| handbook | living | 89 | 0.75 MB | 4.4 KB |
| openspec | active changes | 329 | 3.92 MB | 8.0 KB |
| openspec | archived changes | 236 | 2.06 MB | 6.3 KB |
| openspec | specs | 54 | 0.45 MB | 6.4 KB |
| openspec | agent skills, other | 16 | 0.08 MB | |
| **All** | | **44,828** | **69.7 MB** | |

- Living documents are about 22 MB, growing about 9 MB a month across the four repositories.
- At that pace, a GB of documentation takes about ten years, or decades without the archive.

### Churn per 30 days [M]

Period: 2026-11-01 to 12-05. Each commit on the default branch is diffed against its first parent.

| Sync | Whole documents (Shoko today) | Changed chunks only (#350 option C) |
|---|---|---|
| Daily | 22.4 MB | 16.0 MB |
| Hourly | 28.9 MB | 19.2 MB |
| Every 5 minutes | 32.1 MB | 20.4 MB |

- **Re-indexed per month:** about 32% of what is stored, and about 100% of the living documents. Most of it is new documents rather than edits.
- **By day:** 30 of 35 days had changes. The median day was 0.5 MB, the 90th percentile 2.0 MB, and the largest 3.3 MB.
- **Moves:** in `openspec`, 1.3 MB of a month's indexing (about 17%) was files that only moved, when a change was archived. Shoko keys documents by path, and the embedded text holds the path, so a move is re-embedded in full.
- **Changed-chunk savings:** 28%. New documents cannot be deduplicated.

### Agent operations, one developer [M]

Data: `data/agent-usage-one-developer.csv`, from `tools/claude_search_usage.py`.

| Scope | Searches a day | Reads a day | Lists a day | Retrieved a day |
|---|---|---|---|---|
| **Documentation, default branch** | **100.8** | **73.7** | **1.3** | **0.75 MB** |
| Documentation, worktrees (unmerged branches) | 47.2 | 41.0 | 0.6 | 0.31 MB |
| Documentation, unresolved (first folder no longer on disk) | 170.2 | 148.0 | 4.8 | 1.22 MB |
| Code repositories (20 named) | 392.5 | 205.6 | 1.6 | 2.11 MB |
| Other places | 52.4 | 124.4 | 2.6 | 1.27 MB |

Breakdown of the OpenSpec workspace (searches / reads a day):

- active changes: 32.0 / 20.0;
- specs: 4.9 / 6.1;
- archive: 2.0 / 0.7;
- whole-checkout calls: 40.9 / 34.6.

Other findings:

- **What is stored and what is searched barely overlap.** `product` is 87% of the stored bytes and gets about 5 operations a day.
- **About a third of documentation operations, and about two thirds of code operations, run on worktrees.** An index of the default branch cannot serve those. [I]
- **Checkouts are short-lived.** In a month, code repositories had 168 checkout locations, of which 20 are still on disk; `openspec` had 35, of which 9 remain.
- **Retrieved per operation:** about 4.2 KB.

## What the model runs say [I]

Unit costs come from `kb/unit-economics.md`, central case:

| Unit | Cost | Basis |
|---|---|---|
| Storage | $1.00 per GB-month | |
| Indexing | $11.70 per GB | |
| Operations | about $0.014 per 1,000 | small library; rising with library size, because turbopuffer bills the namespace scanned. About 75% of it is Cloud Run CPU time per call **[A], not measured** |
| Stripe | $0.30 + 3.6% per invoice | |

**Today's documentation, one developer** (`tools/simulate.py`): Shoko's cost is about $1–2 a month, and the bill is the $5 minimum.

| Margin over 24 months | Observed | 2× indexed + 2× stored | Plus 2× operations |
|---|---|---|---|
| 1 developer, 176 operations a day | 79% | 55% | 54% |
| 10 developers, 176 a day each | 66% | 41% | 26% |
| 10 developers, 587 a day each (upper bound: worktrees and unresolved counted) | 32% | 6% | −45% |

**Growing to 5 GB with 5 teams** (`tools/growth.py`). Assumptions:

- a team joins every 4.8 months, with 8 developers [A];
- each new team imports 1.07 GB and grows 9 MB a month;
- each team searches its own namespace (isolated).

| Margin over 24 months | Churn 32%, 176 operations | Churn 8%, 176 | Churn 32%, 587 | Churn 32%, 587, one shared namespace |
|---|---|---|---|---|
| Today: $5/GB-month, $5 minimum | −26% | 26% | −60% | −88% |
| Flat $20 per organization | 15% | 49% | −7% | −25% |
| $10 per team | 42% | 65% | 27% | 15% |
| $20 per team | 69% | 81% | 62% | 56% |
| $30 per team | 78% | 86% | 73% | 69% |

- **At 5 GB, indexing is 46–68% of cost:** each team's import, then 32% churn on everything stored.
- **Isolated namespaces cut operation cost by about a third (total cost by 15%),** because each query scans one team's index instead of the whole organization's.

**One $20 team up to the 1 GB cap** (`tools/team_at_cap.py`, output in `data/team-at-cap.txt`; 5 libraries syncing every 5 minutes): re-indexing, not storage, drives the cost. A full 1 GB team keeps 81% if it changes as little as this org does in absolute terms (32 MB a month), about 56% at this org's turnover rate (46% of what it stores a month at 5-minute sync), and 24% with 1 GB re-indexed a month; past that it loses money. Agent operations cost about $1 to $2 a month for 8 developers, and up to about $200 at today's sustained organization rate limit.

## Method and limits

- **Volumes and churn:** `tools/repo_churn.py <checkouts>` replays the first-parent history.
  - Each commit is diffed against the sha of its first parent. Plain `git diff-tree` prints nothing for a merge, and `-m` prints a diff against every parent; both were wrong in earlier runs.
  - Per sync window, a changed document counts once, at its size at the end of the window.
  - Chunks are approximated with a paragraph chunker close to `packages/search/src/chunking.ts`.
  - Check: the cumulative stored size equals the size at HEAD, 69.67 MB.
- **Agent operations:** `tools/claude_search_usage.py` reads every transcript under `~/.claude/projects`, subagents included.
  - A call belongs to a repository when a path it touched, resolved against the call's working directory, has the repository's name as a path segment.
  - Bash paths come only from the operands of file-reading programs and `cd`, with options defined per program.
  - The output holds counts only. Folder names are printed only when they exist on disk.
  - Two limits: it is one developer, and the 323 unresolved operations a day are probably nested repositories not in the list.
- **Not measured:**
  - the real cost per operation (Cloud Run instance-seconds per MCP request in production);
  - churn of non-documentation sources (Jira, Confluence, code) at GB scale;
  - more than one developer's usage.
