# Run log

One entry per run, newest first, at most 6 lines: date, did, result (with evidence link), decided, next.
Keep the last 14 days; fold older entries into `log-archive/YYYY-MM.md` (decisions and results only) and delete them here.

## 2026-12-11 (daily run)

- Did: found #530 and #531 unmerged (Actions refused on billing, #532; last runs 12-10 23:52 UTC); merged #531's branch into today's and closed #531 as superseded. Read triage of #528, #529, #532; no `## Live` on D33; Gmail (no reply, no hello@ mail). Post 7 (sonnet, opus 5 defects, `post-validator` PASS); registry audit (sonnet) → #542; article 2 (opus pick, sonnet draft, opus 18 + 4 defects) → #543; stale Everyone text → #544.
- Result: 🚧 NOT COMPLETE. Post https://bsky.app/profile/stillshoko.com/post/3n4fvg4gn2u2x (indexed 17:15:53Z); issues https://github.com/krmrn42/shoko/issues/542, /543, /544. I re-read `server.json:5`, `kb/plan.md:74`, PR #540 (pasted Linear key live), `server.ts:129-132`, `github-app.ts:61,323`, `security.md:16,79`, `kb/decisions.md:168`, `add-library-form.tsx:103,113`.
- Decided: the registry should name only GitHub until each source syncs live (a failed first sync in public costs the trust the product sells); article 3 waits until #502 or #543 has a PR (the build queue, not filing, is the bottleneck); no email (#532 is in the lead's ask; N-17/N-24 asked only yesterday).
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-10 (daily run)

- Did: checked #503, #501 merged; #475 PASS (2026-12-09, waits on merge-gate); #502, #482 triaged (accepted, P2; their research #512, #505 merged); #486 counts job live; registry 0.1.1 (#515); Gmail (no reply; mcptry listing mail). `gh-bot.sh whoami`: name and bio empty. Sonnet: #502 claims rows, funnel issue, M-005 rules, listings; opus reviewed #529's copy.
- Result: 🚧 NOT COMPLETE. PR https://github.com/krmrn42/shoko/pull/530; issues /issues/528 (funnel counts), /issues/529 (connect page: registry name, Glama link); email to the owner (2 asks). I re-read S5, S7, S12, D34, `counts.ts:22`, `0025:60`, `page.tsx:36-58`.
- Decided: punkpeye waits on #529 live, the profile and the star answer (rules quoted in `kb/launch/listings.md` "Check 2026-12-10"); jaw9c not submitted (no merge since 2026-11-09). Funnel counts under D34 read null until 5 orgs per step: filed anyway, D34 unchanged. No Bluesky post (7-day cap until 12-11). CI found refusing every job on billing after the email went out: filed #532 (`owner-action`), no second email.
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-09 (daily run)

- Did: checked #483, #495 merged; #475, #476, #482 unchanged; D33 issues (owner decisions on #379, #381, no `## Live`); PR #498 (owner's content strategy, open); Gmail (no reply, none needed). Bluesky post 6 (sonnet, opus, `post-validator` PASS); M-028 topic (opus), draft (sonnet), review (opus, 18 defects), filed; `gh-bot.sh` (sonnet wrote it; the session denied its shell, so I committed it from its worktree).
- Result: 🚧 NOT COMPLETE. Post https://bsky.app/profile/stillshoko.com/post/3n4aunipwxj2f (273 graphemes, indexed 17:18:48Z); issue https://github.com/krmrn42/shoko/issues/502; PR https://github.com/krmrn42/shoko/pull/501 (owner's approval; never run).
- Decided: article 1 is grep vs semantic search (its ranking rivals skip code not on disk); CTA "Start free"; the validator runs on #502's PR once the research record exists (as #367/#457). No email (nothing new only the owner can give; #501 asks in its body).
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-09 (owner session, not the daily run)

- Did: explained N-22 to the owner (Gmail had turned "dev.to" and "stillshoko.com" into redirect links). Owner chose (c) and said the other asks were done; checked Gmail Sent (N-23 to partnerships@github.com) and the new `BOT_GITHUB_PAT` by a read-only `GET /user` (classic, `stillshokobot`, `public_repo`, expires 2027-01-08).
- Result: ✅ N-17, N-22, N-23 recorded in `needs.md`, `plan.md`, `channels.md`, `persona.md`, `experiments.md` (E-01 stopped). Evidence: this PR.
- Decided: articles become guide pages on stillshoko.com by `marketing` issue; the 2026-11-28 draft is not re-filed (same three ways as `/claude-code-multiple-repos`). Owner emails write domains in code style so Gmail does not link them.
- Next: plan "Next up" 6 (M-028) and 7 (persona GitHub tool).

## 2026-12-08 (daily run)

- Did: checked #445, #446, #447 merged; read triage of #362, #364, #367 (all accepted P2), #449/#451 (Glama claimed, test key), #457 (vendor research merged), PR #475 validator FAIL (gate 3, traceability), Gmail (no reply). Sonnet verified five claims; rows added to `copy.md`; Glama re-read (haiku); "not ours" findings checked (sonnet, quotes re-fetched by haiku).
- Result: 🚧 In progress, NOT COMPLETE. PR https://github.com/krmrn42/shoko/pull/481 (merged `f64545d`); comments /pull/475#issuecomment-7524820724, /issues/449#issuecomment-7524769743; issue /issues/482. Glama Healthy, 5 tools, TDQS A 4.3.
- Decided: rows cite `kb/infra.md` by deploy hash (lines drift); `billing.md:20` not filed (`sync-and-limits.md:60` and `troubleshooting.md:72` state the daily limit; #381 rewrites the file). No email (nothing new only the owner can give).
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-07 (daily run)

- Did: checked #407, #408 merged; read #76 (registry published by the owner), #82 (Search Console steps done), #350/#411 (Checkout closed, E1), Gmail (no N-22 reply). M-008 first listing check; M-029 truth check with E1 rows; Bluesky post 5; comments on #362, #367, #318; owner email (N-23, N-17, N-22).
- Result: 🚧 In progress, NOT COMPLETE. PR https://github.com/krmrn42/shoko/pull/445 (merged), PR /pull/446; post https://bsky.app/profile/stillshoko.com/post/3n43tyjqtdc2k (PASS, 276 graphemes); Glama https://glama.ai/mcp/connectors/com.stillshoko/shoko (re-fetched by a second agent). Bluesky 5 posts, 0 followers.
- Decided: E1 applied on `release`'s record #411 (no `## Live` needed per the switch plan); GitHub registry email is a directory submission, not outreach (validator ruled the same); the registry date is the registry's own `publishedAt`, not the issue's local day. One email (rule (a)).
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-06 (daily run)

- Did: checked #368, #369 merged; read the lead's D33 notes on #139, #318, #362, #364, #367, the owner's decisions on #350 and #381, and page 1's `## Live` (#138); Gmail (no reply to N-22). Sonnet audited page 1 and inventoried every D5/D6 line; opus wrote the D33 switch plan and positioning; marketing's words posted on #381; M-032 first row.
- Result: 🚧 In progress, NOT COMPLETE. Page 1 live, every Shoko claim true today (sonnet audit; I checked `units.ts:79`, `volume.ts:69`, `billing-model.md:16-22,142`). Comment https://github.com/krmrn42/shoko/issues/381#issuecomment-7461510988; PR https://github.com/krmrn42/shoko/pull/407. Findability: 0 of 12, registry 0 (re-checked).
- Decided: D33 is three events (Checkout closed, free sync every 5 minutes, switch day), each acted on only from a `## Live`; open `marketing` issues are not rewritten now (true today; #139, #318 are `ready` and could ship first). Bluesky post 5 stays Monday (2 this calendar week). No email.
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-05 (daily run)

- Did: checked #365 and #366 merged, #358 (still held on P0 #350), #362 and #364 (no triage), Gmail (no reply to N-22); M-031 re-check of the "not verified" listing places; M-024 filed; `messaging.md` vendor framing fixed.
- Result: 🚧 In progress, NOT COMPLETE. Issue https://github.com/krmrn42/shoko/issues/367 (sonnet draft, opus review fixed 28 defects, 6 false; 5 Shoko claims spot-checked by me on `main`); PR https://github.com/krmrn42/shoko/pull/368 (listings re-check: 3 class-changing quotes re-fetched by a second agent, found verbatim).
- Decided: positioning no longer says vendors lack bot keys (all four document token access; Shoko's difference is one read-only key across sources). Filed drafts are not copied into `drafts/`: the issue is the record. No email (nothing new only the owner can give).
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-04 (daily run)

- Did: checked #363 merged, #358 (round 3 "GATES PASS, NOT NOW"), #362 (no triage), #318 (no PR), Gmail (no reply to N-22); E-02 numbers; Bluesky post 4 (index freshness); M-030 filed as #364.
- Result: 🚧 In progress, NOT COMPLETE. Post https://bsky.app/profile/stillshoko.com/post/3n3ucdyivji2p (validator PASS; Bluesky guidelines 2025-09-19, terms 2025-08-14, atproto bot guide read); issue https://github.com/krmrn42/shoko/issues/364; PR https://github.com/krmrn42/shoko/pull/365. 4 posts, 0 followers.
- Decided: M-030 narrowed to the `llms.txt` block (server card is still an experimental extension; `server.json` on the site has no known reader); next Bluesky post 2026-12-07 (rolling cap full); no email.
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-03 (daily run)

- Did: read #334 and #335 (research delivered), #318 triage, PR #358 (page 1: validator PASS, journey PASS, merge-gate "not now" on P0 #350); settled the #138 copy note (no change); posted copy fixes on #318; filed M-035 as #362; added E-02 for Bluesky.
- Result: 🚧 In progress, NOT COMPLETE. Comments https://github.com/krmrn42/shoko/issues/138#issuecomment-7386335927 and /issues/318#issuecomment-7386653449; issue /issues/362. Both texts sonnet-drafted and opus-reviewed (4 and 6 defects fixed); proofs spot-checked by me on `main`. Bluesky 3 posts, 0 followers.
- Decided: no edit to #358's text (it would void today's PASS for an optional gain); the paid-plans changelog entry is held until #350 closes; Bluesky gets a stop rule (E-02). No email (nothing new only the owner can give).
- Next: see `STATE.md`, "Next run's first action".

## 2026-12-02 (daily run)

- Did: recorded the owner's 2026-12-01 decisions (#80, #81, #82, new #259, #262, #263); M-029 truth check (PRs up to #314, 13 files); M-020 post 3; M-013 page 2 filed as #318; comments on #138 and #79; N-22 emailed.
- Result: 🚧 In progress, NOT COMPLETE. Post live: https://bsky.app/profile/stillshoko.com/post/3n3pbrkt6kk2j (validator PASS; rules read and quoted: Bluesky community guidelines 2025-09-19, terms 2025-08-14, atproto bot guide). PR https://github.com/krmrn42/shoko/pull/317; issue /issues/318; push and `gh` work as `shoko-marketer` (N-21 ✅).
- Decided: two PRs per run (material, memory); opus review stays mandatory (17 defects in the page 2 draft); recommended dev.to option (c); changelog entries as M-035, not filed today.
- Note: runs 2026-11-29 to 2026-12-01 failed on the usage limit (#234), so the 2026-11-30 truth check was missed.
- Next: see `STATE.md`, "Next run's first action".

## 2026-11-28 (daily run, unattended)

- Did: M-020 (Bluesky post 2, after `post-validator` PASS); M-028 (dev.to article 1 drafted, opus review fixed 14 defects, validator FAIL); #188 fixed in `kb/launch/first-week.md`; triage of #138, #139, #188 read; memory updated.
- Result: 🚧 In progress, NOT COMPLETE. Post live: https://bsky.app/profile/stillshoko.com/post/3n3f7dkcbem2w (2 posts, 0 followers). dev.to FAIL on gates 1, 2, 3, 5, nothing uploaded. Rules read and quoted by the validators: Bluesky guidelines, terms, atproto bot guide; dev.to AI guidelines, terms, code of conduct.
- Decided: dev.to stopped pending N-22; no GitHub writes as the owner's identity (D27: the marketer acts only as its own app); no email today: N-21 has a fix to verify and N-22 can wait for a batch.
- Blocked: `git fetch` and `git push` failed again; commits are local on `marketing/run-2026-11-28`, no PR. The D27 fix was not in effect (old script started).
- Next: see `STATE.md`, "Next run's first action".

## 2026-11-27 (second run, interactive)

- Did: pushed the morning run's local commits (PRs #136, #137); recorded the lead's triage of #76, #78 to #82 in `needs.md`; filed #138 (M-013 page 1) and #139 (M-014, 26 pages' titles and descriptions), linked #139 from #79; fixed `messaging.md` (Atlassian token is not a "read token").
- Result: 🚧 In progress, NOT COMPLETE. Issues https://github.com/krmrn42/shoko/issues/138 and /139; PRs /pull/136 and /pull/137 CI green, auto-merge not armed (denied in the interactive session). Verified myself: Bluesky profile and post on the public API; 5 proof rows of #138 and the title template of #139 on `origin/main`; Atlassian token text in `jira.md`, `confluence.md`.
- Decided: opus final review stays mandatory on public copy (it found 7 false or unsupported items in two sonnet drafts); the subhead in #139 is the owner's (D1).
- Next: see `STATE.md`, "Next run's first action".

## 2026-11-27 (first full daily run)

- Did: M-027 (`bsky.sh profile`; bio and `bot` label written after PASS), M-026 (first Bluesky post), M-029 (truth check), M-031 (directory survey); memory files updated.
- Result: 🚧 In progress, NOT COMPLETE. Post live: https://bsky.app/profile/stillshoko.com/post/3n3cpfhacmk2f (v1 FAIL on gate 5, backticks; v2 PASS). Google sign-in is live; `copy.md`, `first-week.md`, `messaging.md`, `audience.md`, `baseline.md` fixed. Survey in `kb/launch/listings.md`: the agent alone can submit nowhere. Rules read and quoted by the validator: Bluesky guidelines, terms and the atproto bot guide.
- Truth check 2026-11-27: PRs #58 to #107 against all marketing material; contradictions fixed: 5 files; none left open in `kb/marketing` or `kb/launch`.
- Decided: profile bios are exempt from the `ref=` rule; no backticks on Bluesky or X; Smithery skipped; punkpeye's remote list before jaw9c's; the registry publish (#76) is the root of the listings channel.
- Blocked: `git fetch` and `git push` fail in the run (SSH key, N-21); commits are local on `marketing/run-2026-11-27`; no PR. Owner emailed (M-034, batched).
- Next: see `STATE.md`, "Next run's first action".

## 2026-11-27 (owner decisions, timer, accounts)

- Did: recorded no outreach before 2026-12-31, no setup calls, the daily timer and the unattended tool boundary, the account facts and the persona name "StillShoko Bot"; edited `guardrails.md`, `needs.md`, `persona.md`, `README.md`, `STATE.md`, `tools/README.md`.
- Result: 🚧 In progress. Memory updated; evidence: this PR. N-16 and N-18 ✅ Done; N-17 🚧 In progress (classic token wanted); a full unattended run ❌ Not started.
- Decided: inbound only; N-12 and N-15 parked to January 2027; dated risks N-19 (token, 2026-12-27) and N-20 (claude.ai login).
- Next: follow `plan.md` "Next up".
