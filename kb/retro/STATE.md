# Retro state

Last run: 2026-12-03 (UTC), the twenty-fifth: #286 (P2: sizes, spacing and widths come from closed scales). PR #287, built in the owner's session ebbd9b13, merged by the owner's login as `7ed4978` 00:14:14 with no review; Deploy 47001587467 (attempt 1, green) live 00:17:35; `release` 00:23:27 to 00:34:52, records PR #322; `## Live` 00:35:05. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done. 🚧 Changes PR #321 now carries R-033, R-034 and R-035 (auto-merge armed); this run's push dismissed the gate's approval of 00:39:33, so it needs `merge-gate` again, then the owner. Memory PR: the one carrying this file.

## Watermark

- Lead `1facb25f` to `2026-12-03T00:36:51` (its end). Read in full for #286: ebbd9b13 (no launcher) from `2026-12-02T03:39:51` to its end, `05:34:06`, and its #287 `journey-tester`. Session `1596e40d` (no launcher, 00:15 to 00:37) read: marketing PRs' CI after GitHub's outage, nothing on #286.
- This run was not isolated; it worked in `.claude/worktrees/retro`.

## Covered: #286

- Timeline: filed by ebbd9b13 12-02 03:44:47 (P2, `in-progress`, never triaged or `ready`; step 2 of #257); PR 04:07:29 after an owner question (03:58:45 to 04:07:22); `journey-tester` 04:07:47 to 04:29:06 (pass, 2 findings); fix `a18c30e` 04:30:07; CI green 04:38:52; session's last words 04:39:03 ("`merge-gate`: ... the `team-lead` brings it in"). Nothing until the owner's merge 12-03 00:14:14 (4 min 27 s after #315); Deploy 00:14:17 to 00:18:03; the lead learned of it from `release` 00:22:50, briefed `release` 00:23:23; `## Live` 00:35:05.
- Lead time from creation (never `ready`): 20 h 50 min 18 s; of it 19 h 35 min 22 s from green CI to the merge, with no gate. Round trips 1 (one `journey-tester` round with findings, 0 refusals); commits after it 1. Owner touches: 1 answer, 1 merge past the ruleset. Failed deploys 0 of 1. Escaped defects 0.
- Cost: ebbd9b13 whole, as the README says, 261,840 output tokens (session 172,000, subagents 89,840), shared with #257's research and #261; its #286 hour 80,910 plus the `journey-tester`'s 40,759. Lead's `#286` `release` 47,006. This run apart.
- Brief's facts: 1 to 5 true (reviews empty; ruleset 28249288 asks 1 approval and code-owner review; Deploy 47001587467; record #322; the lead's last open-PR list 12-02 01:23:06). Added: the lead saw #261 at 00:22:42 and asked the owner instead of bringing the gate; ebbd9b13 left the gate to the lead; the PR's CI was 30 commits behind `main`, and Deploy ran it 5 min 27 s before `main`'s CI went green (00:23:02).
- Right, kept: (1) 54 min from filing to a PR with green CI, a `journey-tester` pass and its finding fixed and measured; (2) the scale test written before the migration and proven by planting two violations (03:47:53); (3) #261's negated-keyword mistake turned into "Part of #257" and a `closingIssuesReferences` check (04:07:27); (4) `release` flagged the unverified merge, the lead checked it on GitHub and briefed `release` 33 s later; (5) `## Live` 21 min after the merge, with every unseen screen under ❌.
- Wrong, by cost: (1) a shipping PR waited 19 h 35 min with no gate, then merged ungated past the ruleset, overtaking #315's verification; #261 the same in the same session after the lead asked instead of acting: R-035. (2) The #286 `release` was started with `isolation` (5 refusals), the R-034 case. (3) The smoke-test account's shape left screens unverified in 4 of the last 6 `## Live` (#145, #113, #295, #286), the member's view in 2: watched, no defect escaped yet.

## Decided this run

- R-035: `team-lead.md`: an open shipping PR from the owner's session is in the lead's flow; it brings what the PR lacks, without asking. In #321.
- Progress: R-001, R-002 (#287 apart), R-009 (2 of 5 after #303: 0), R-021 (not a measurement; (e) reported), R-023 (5 of 5: 1, result 12-22), R-024, R-026, R-028 (1 of 3: yes), R-029.

## Due next

- R-001, R-002 2026-12-04; R-008, R-012, R-018 2026-12-04 or 3 lead sessions (1facb25f the first); R-010, R-015, R-019 2026-12-11; R-004, R-007, R-011, R-014, R-017 2026-12-18; R-020 to R-032 2026-12-22 after merge or close; R-033 to R-035 2026-12-24 after #321; R-009 after 3 more runs; R-016 to 2027-01-04.

## Watched, not changed

- Owner-login merges with no approval: #173, #213, #219, #235, #237, #243, #261, #287 (overtook a verification; base 30 commits behind). Owner waits: #196, #113 6 h 35 min; #295 3 h 42 min.
- Once each: in-app copy missing from the words lists (#295); a criterion contradicting a kb record (#145). Twice: smoke-account sessions left open (#279, #113); a two-way door asked of the owner (#196, #261; R-035 covers #261's kind). Three older defects `release` saw on #287's walk, P3 and so not filed (`shoko-backlog`, "Filing"): costly only if found again.

## Could not examine

- Production, and #315's rollback revision (taken from #320). Why the owner merged #287 when he did. The owner's time outside sessions. Whether `merge-gate` would have refused #287.
