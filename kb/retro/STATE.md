# Retro state

Last run: 2026-12-08 (UTC), the daily run, started by lead session a5774d42. It covered the deliveries and failed deploys since 2026-12-06 21:30:21. Rewrite this file every run; keep it under 40 lines.

Overall: **NOT COMPLETE.** ✅ The run is done: R-048 and R-049 are decided, and R-044 is changed. 🚧 Changes PR #427 (R-047, R-048, R-049, R-044) waits for `merge-gate` and the owner. 🚧 This memory PR.

## Watermark

- Deliveries are read to `2026-12-08T04:27:51`. Sessions read: 015f76b6 from 21:30:21 to its end (2026-12-07 06:12:45), plus ac4a4ef8 (2026-12-06 22:45 to 2026-12-07 21:57), c6d3cd68 from 21:30:21 (to 05:55), and e95ba4d2 (20:33 to 20:59), each read whole. This run's caller is a5774d42 (from 04:23 on 12-08), which was not read beyond its PR #456.

## Covered

- Delivered: #248 (PR #409), #404 (#405), #420 (#424), #425 (#426), #438 (#439), #451 (#455). #350's path: #417 closed unmerged; #201 and #50 superseded. Merged but open: #330 (#340), #326 part 2 (#433). Failed deploys: 47912134947 (`6ef04c2`, #448, `main` cannot deploy until #454) and 47866540032 (`d17fd50`, Health timeout, #444). Over 7 Deploy runs since the watermark, 2 of 7 attempts failed. 0 rows were added to `kb/reliability.md`; neither failure has one.
- Lead time, from `ready` to `## Live`: #248 5 d 6 h (built 12-06 16:38, waited 6 h 44 min for the owner's merge); #404 13 h 32 min; #420 6 h 53 min; #438 49 min; #451 10 min; #425 3 min from creation (short path, no `## Live`).
- Cost, subagent output tokens. #248: 764,858, of which the implementer 383,562 and 8 `reviewer` runs 320,753, plus 55,304 shared with #404. #404: 25,458. #330 (#340): 323,030. #326 part 2 (#433): 647,174, counted by issue or PR name (R-009). #448 so far: 335,941. #350's closed path: 252,232. Lead: 015f76b6 239,344 in all, ac4a4ef8 242,995.
- Right, kept: R-039's order made #448 fail before the migrations, with no customer harm. #340 stayed a draft until its bootstrap was done (R-037: 1 of 3, met). Before #433 merged, `release`'s read-only production checks found a bug that would have broken every deploy (a revision's image is a digest), which two `reviewer` rounds had missed. `release` acted on #416 within 2 h without waiting for its fix. A transient classifier error set #326 back to `ready` rather than leaving it `in-progress` with no agent.
- Wrong, by cost: (1) rules that `main` had changed did not reach the sessions applying them (R-048). (2) Four sessions did lead work at once (R-049). (3) PR #456 closed P1 #448 through a quoted "fixes"; I reopened it 4 min 18 s later (R-027; #291 issuecomment-7506116749). (4) #439, a `.github/` change, deployed and went red (R-025; #272 issuecomment-7506117065).
- Once, watched: the lead told the owner #409 had "two" follow-up steps when it had six (05:56). The owner's ruleset `PUT` read a stale root checkout and had to be run again (16:34). `/tmp` filled with Terraform test folders, fixed in #454. #444 is untriaged.
- Brief checks: the 20:56:03 comment on #448 is true as stated, and #454's reviewer rounds are as listed. "#454 not merged" is still true, but #448 had been closed by #456 since the brief was written.

## Decided this run

- R-048 (#427, `team-lead.md`, -15 words): checkout at `origin/main` before each brief, and the rules and skills read again after a summary or a merge. R-035's PR list loses `--author krmrn42`, which found nothing.
- R-049 (#427, `CLAUDE.md`, +11): a session no launcher started is not the lead, and delivery stays on the issue for the lead.
- R-044 changed (#427, +2): only a High or Medium in the previous round's fix calls for a property. The PR in all: 41 words fewer than `main`.

## Due next

- R-006, R-010, R-015 and R-019 on 2026-12-11. R-041 on 2026-12-17. R-004, R-007, R-011, R-014 and R-017 on 2026-12-18. R-047 on 2026-12-21. R-020 to R-032 on 2026-12-22. R-033 to R-035 on 2026-12-24. R-036 to R-038, R-040 and R-042 on 2026-12-31. R-043 to R-046 on 2027-01-06. R-048 and R-049 on 2027-01-07.
- R-009: decide whether to keep measuring. R-016 runs to 2027-01-04, R-039 (b) to 2027-01-31. #454's merge and Deploy go into R-004 and R-044.

## Could not examine

- This run's own output tokens. Session a5774d42 beyond PR #456. Input tokens of `release` jobs (R-018). Whether Glama's check passed (#449). The reason behind #444's slow first request.
