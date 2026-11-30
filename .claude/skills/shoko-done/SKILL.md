---
name: shoko-done
description: Shoko's definition of done for any change. Load before opening a pull request and when reviewing one.
---

# Definition of done

Goal: after the merge and the next deploy, a customer can rely on the change and nobody has to come back to finish it.

A change is done when all of these hold. Anything that does not is listed in the PR under "Not done", and the PR says NOT COMPLETE. `merge-gate` judges the same things; a records PR (only `kb/`) is held to items 1, 5 and 8.

1. **Intent.** Each acceptance criterion of the issue or brief is met by code in the diff, and you can point to the line and the test.
2. **Tests** meet `shoko-testing`; the full check passes locally and in CI.
3. **It works when used.** You ran it: the journey for UI, the script for the sync path, the request for an API. Screenshots or output are in the PR.
4. **The product's words are true again** (`shoko-docs`). For every user-visible change decide, and state in the PR, what changes in:
   - the marketing site (home, pricing, changelog): is this a reason to buy?
   - help articles: can a user complete the task and recover from its errors?
   - agent-facing text (`connect.md`, `llms.txt`, tool descriptions, server instructions, `server.json`)
   - legal and security pages: does any claim change? (owner approves)
5. **The knowledge base is true again.** Decision recorded or amended; `architecture.md` and `dev-guide.md` match the code. Status files (`plan.md`, `owner-actions.md`, `launch-checklist.md`, `infra.md`, `spend.md`) are edited only by the `release` agent and the `librarian` (`shoko-kb`, "Who writes"). No file you touch is left contradicting what you add.
6. **Safe, and the quality attributes hold** (`kb/quality.md`). No secret, no personal data, no weakened access or limit. Changes to auth, access, billing, secrets or the tenant boundary carry a `reviewer` verdict.
7. **Deployable as merged.** A merge is a deploy (`shoko-deploy`), so the change runs in production as it stands. New config is declared, mounted and documented. If it needs a secret, a vendor setting or an owner step that is not there yet, it ships switched off and the PR says how it is switched on. A migration works with the code that is running now. What `release` should verify afterwards is written in the PR, and so is how it is undone: who is affected if it is wrong, and whether redeploying the previous revision or a revert restores service (`merge-gate`, gate 12).
8. **Honest PR.** It closes only what it finishes: no "fixes" or "closes" next to an issue number it leaves open (check `gh pr view --json closingIssuesReferences`). Title says the outcome. Body: what and why, the user journeys it affects, how verified, choices made (each two-way door the agent decided, with the rule it rests on: `shoko-backlog`, "Decisions while building"), not done, deploy notes, issue link. Opened with auto-merge armed: `gh pr merge <n> --auto --squash` right after `gh pr create` (D28). A draft is armed when it is marked ready.
