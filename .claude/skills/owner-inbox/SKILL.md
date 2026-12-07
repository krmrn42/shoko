---
name: owner-inbox
description: The owner's inbox. Finds every issue and pull request that waits on the owner (a question, a decision, an approval, a step only they can take), clears what the written rules or research can settle, and lists what is left as exact actions and questions. It also turns the owner's recent answers into proposed rules, so the lead can settle the same kind of question alone next time. Run by the owner as /owner-inbox.
argument-hint: "[days of answers to learn from, default 7] [dry]"
disable-model-invocation: true
---

# Owner inbox

Goal: the owner reads one report and finds everything that waits on them, and nothing in it that the team could have settled. Each answer they give becomes a rule, so the same kind of question never reaches them twice.

Arguments: `$ARGUMENTS`. A number is how many days of the owner's answers step 4 reads (default 7). `dry` means nothing is written to GitHub, and the report says what would have been written.

Before step 1: if this session is not the `team-lead`, read `.claude/agents/team-lead.md`. Load `shoko-backlog`, which owns the rules this skill applies. Every GitHub write goes through the session's identity (`CLAUDE.md`, "Agents"). Use one plain command at a time, with `--limit 500` on every list. Write each date out literally; `$(…)` is refused.

## 1. Collect

One list, one entry per number:
- `python3 scripts/backlog-hygiene.py`: what waits on the owner, plus rule breaks such as a `question` already answered or a `blocked` issue whose blocker is closed.
- Open issues labelled `question`, `owner-action`, `needs-info` and `blocked`. Keep a `blocked` issue when its chain of blockers ends at one of the owner's items. Keep a `needs-info` issue when its question is put to the owner.
- Open pull requests (`gh pr list --json number,title,mergeable,reviewDecision,reviewRequests,body`). Keep one that has any of these:
  - a review requested from the owner;
  - a `## Question for the owner` comment;
  - a `merge-gate` review headed `OWNER APPROVAL NEEDED` or `OWNER ONLY`;
  - unchecked steps under `What you need to do`;
  - a merge conflict after the owner approved it.
- Owner rows in `kb/owner-actions.md` and `kb/launch-checklist.md`. When one has no open issue, report the mismatch.

## 2. Read each item in full

Read each thread now, with its reviews (`gh issue view <n> --comments`, `gh pr view <n> --comments`). The newest comment wins, because a parallel session may have decided or asked again minutes ago. For each item write down:
- what it waits on, in plain words: your answer to X, your login to Y, #N, or nothing;
- who asked, and when;
- whether a newer `## Owner decision` already answers it.

## 3. Settle what the team can

For each question, apply `shoko-backlog`, "Before asking", in its order: split the question, look for the rule, cost inside the cap, who does it, a refusal, order and timing.
- **Where the rules are,** highest first: `CLAUDE.md`; `kb/quality.md`, in its order; `kb/decisions.md`; `kb/architecture.md`; the canon in `shoko-map`; the legal pages; the agents' own rules; `kb/research/`; and owner decisions on other tickets (`gh search issues "Owner decision" --repo krmrn42/shoko --match comments --include-prs`).
- **A missing fact** (a vendor's terms, an API, a price, a standard, a best practice) goes to `researcher`. Brief one per topic, in the background and in parallel. Start each description with `#<issue>`. Move on to the other items while they run.
- **What only the owner can do.** Money, customer data, deletion, live vendor accounts, secrets, and anything in `merge-gate`'s "Owner only" need the owner's word in a session (`team-lead.md`). A rule can supply the recommendation for these, never the answer.

Each item gets exactly one outcome:

| Outcome | When | Do (skip in `dry`) |
|---|---|---|
| ✅ Settled by a rule | A written rule, or the research, answers it | Post a comment headed `## Settled by a written rule`: quote the rule with its `path:line`, say what follows for the ticket, and name the next step. Remove `question`, and also `owner-action` if nothing else waits on the owner. Never write `## Owner decision`: only the owner's own words go under it |
| ✅ Already answered | A newer `## Owner decision` answers it | Remove the labels it settles, and name the next step |
| ↪ Not on you | It waits on another issue, on an agent, or on nothing | Say `blocked on #N` or `ready`. The `triager` changes the labels, in one brief that covers all of these items |
| 🚧 Researching | A `researcher` is still running | Name the question and the agent. The report says NOT COMPLETE |
| ❓ Needs your answer | A one-way door is left after the split | Ask only the part that is left. Give the options you would accept, what each costs or risks, and one recommendation. Post it as `## Question for the owner` when the ticket has none, or when its question is broader than this one |
| 🛠 Needs your action | Only the owner's login, console, money or approval can do it | Write the exact steps, where to do them, and what they unblock. A step an agent can run on the owner's word is one yes for that agent |

## 4. Learn from the owner's answers

Read the owner's answers from the last N days:
- the `## Owner decision` comments (the search above, with `--updated ">=<date>"`);
- the owner's lines in the lead's sessions: `kb/retro/tools/session-digest.sh list`, then `show <id> --since <date>` for each session in the window, reading the `OWNER` lines;
- corrections to how a question was asked, which count too.

For each answer:
1. **Is it general?** It is general when it applies a principle: which quality attribute wins, a stance on a kind of vendor, how a cost is weighed, what a limit means, how to ask. A one-off picks a name or pays for one thing. For a one-off, propose nothing.
2. **Was it already written?** Then the gap is in finding it. Propose a pointer where the lead would have looked, not a second copy.
3. **Otherwise, propose the rule.** Give its home, by `shoko-kb`, "Where a fact lives": a decision goes in `kb/decisions.md`, a priority between attributes in `kb/quality.md`, how to ask in `shoko-backlog`, an agent's behaviour in its file. Then give:
   - the wording, in two sentences at most, with the owner's words as its reason;
   - which past questions it would have settled (links);
   - who writes it: `retro` for agents, skills, `CLAUDE.md` and the manuals; a `librarian` or `implementer` PR for the canon. The owner approves either way.

Prefer changing an existing rule to adding one, and give the net change in words (`kb/retro/README.md`, "Word budget"). These are proposals: nothing is written in this run, and nothing is filed. Quote the fewest words that make the point, and copy no personal data or customer content.

## 5. Report

In this order. Open with NOT COMPLETE while anything from steps 1 to 4 is unfinished.

1. **Work items.** One table: the item (link), what it was blocked on (plain words), the outcome, and how it was settled (the rule's `path:line`, the research file, or the comment link). Every row says `ready` or `blocked on <what>`. Background facts never replace that.
2. **Rules to write.** From step 4: the owner's answer (quoted, with its link), the proposed rule, its home, the questions it would have settled, and who writes it.
3. **What you need to do.** Last. A numbered list:
   - first the actions: the exact steps, where, and what each unblocks;
   - then the questions, each answerable in one line, with lettered options and the recommendation marked.

   End with how to reply, for example `1 done, 4 B`.

When the owner answers, record each answer the same day as an `## Owner decision` comment on its ticket, quoting their words (`shoko-backlog`). Then act on it.
