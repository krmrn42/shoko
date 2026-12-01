#!/usr/bin/env python3
"""Backlog hygiene report for krmrn42/shoko (shoko-backlog, "Hygiene").

Reads the open issues and pull requests through `gh` and prints a Markdown report:
what waits on the owner, then every open issue that breaks a backlog rule. Read-only:
it changes nothing on GitHub. The Backlog hygiene workflow posts the report.

Usage: scripts/backlog-hygiene.py [--repo OWNER/NAME] [--owner LOGIN] [--now ISO-8601]
Needs `gh` signed in (GH_TOKEN in CI). Exit 0 with a report, non-zero only when gh fails.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone

PRIORITIES = ["P0", "P1", "P2", "P3"]
STATES = {"ready", "in-progress", "blocked", "needs-info", "owner-action"}
NEEDS_INFO_DAYS = 14
P3_DAYS = 90
UNTRIAGED_HOURS = 24
REF = re.compile(r"#(\d+)\b")
# "Blocked on #1, #2", "`blocked` on #3 to #5", "Depends on: #6": the rest of the line names the blockers.
BLOCKED_ON = re.compile(r"(?:[Bb]locked`? (?:on|by)|[Dd]epends on)\b([^\n]*)")
RANGE = re.compile(r"#(\d+) to #(\d+)\b")
FILED_BY = re.compile(r"Filed by:\s*`?([^,`]+)")
# Agents stopped filing P3 on this day (D29); older ones are judged by the 90-day rule.
# The issue this report is posted on (backlog-hygiene.yml): filed by the workflow as P3 on purpose.
REPORT_ISSUE_TITLE = "Backlog hygiene"
NO_AGENT_P3_SINCE = datetime(2026, 11, 29, tzinfo=timezone.utc)


def gh_json(args: list[str]):
    out = subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout
    return json.loads(out) if out.strip() else []


def when(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def labels(issue) -> set[str]:
    return {l["name"] for l in issue["labels"]}


def priority(issue) -> str:
    return next((p for p in PRIORITIES if p in labels(issue)), "untriaged")


def line(issue, note: str = "") -> str:
    tail = f": {note}" if note else ""
    return f"- #{issue['number']} {issue['title']} ({priority(issue)}){tail}"


def blockers(issue) -> set[int]:
    """Issue numbers named after "Blocked on" or "Depends on" in the newest comment (else the body) naming any."""
    texts = [c["body"] for c in reversed(issue.get("comments") or [])] + [issue.get("body") or ""]
    for text in texts:
        found = BLOCKED_ON.findall(text)
        if found:
            nums = {int(n) for part in found for n in REF.findall(part)}
            for part in found:
                for a, b in RANGE.findall(part):
                    if 0 < int(b) - int(a) <= 50:
                        nums |= set(range(int(a), int(b) + 1))
            if nums:
                return nums - {issue["number"]}
    return set()


def answered(issue) -> bool:
    """The newest `## Owner decision` or `## Question for the owner` comment is a decision."""
    heads = [c["body"].lstrip() for c in issue.get("comments") or [] if c.get("body")]
    heads = [h for h in heads if h.startswith(("## Owner decision", "## Question for the owner"))]
    return bool(heads) and heads[-1].startswith("## Owner decision")


def filed_by_agent(issue) -> bool:
    first = (issue.get("body") or "").lstrip().split("\n", 1)[0]
    m = FILED_BY.match(first)
    return bool(m) and not m.group(1).lower().startswith("owner")


def report(repo: str, owner: str, now: datetime) -> str:
    issues = gh_json(["issue", "list", "--repo", repo, "--state", "open", "--limit", "500",
                      "--json", "number,title,labels,createdAt,updatedAt,body,comments"])
    prs = gh_json(["pr", "list", "--repo", repo, "--state", "open", "--limit", "200",
                   "--json", "number,title,body,headRefName,isDraft,reviewRequests,url"])
    state_cache: dict[int, str] = {}

    def state_of(n: int) -> str:
        if n not in state_cache:
            try:
                state_cache[n] = gh_json(["api", f"repos/{repo}/issues/{n}", "--jq", "{s: .state}"])["s"]
            except subprocess.CalledProcessError:
                state_cache[n] = "missing"
        return state_cache[n]

    by_priority = lambda i: (PRIORITIES + ["untriaged"]).index(priority(i))
    out = [f"Backlog hygiene, {now:%Y-%m-%d %H:%M} UTC. {len(issues)} open issues, {len(prs)} open pull requests."]

    # What waits on the owner.
    asks = sorted((i for i in issues if labels(i) & {"owner-action", "question"}), key=by_priority)
    questions = [i for i in asks if "question" in labels(i)]
    others = [i for i in asks if "question" not in labels(i)]
    to_review = [p for p in prs if not p["isDraft"]
                 and any(r.get("login") == owner for r in p.get("reviewRequests") or [])]
    out.append(f"\n## Waiting on you: {len(questions)} questions, {len(others)} other actions, {len(to_review)} pull requests")
    if questions:
        out.append("\n### Questions\n" + "\n".join(
            line(i, "held" if "owner-action" in labels(i) else "work goes on") for i in questions))
    if others:
        out.append("\n### Other owner actions\n" + "\n".join(line(i) for i in others))
    if to_review:
        out.append("\n### Pull requests asking for your review\n"
                   + "\n".join(f"- #{p['number']} {p['title']}" for p in to_review))

    # Rule breaks. Each check names the rule in shoko-backlog it enforces.
    open_numbers = {i["number"] for i in issues}
    pr_text = [f"{p['title']}\n{p['body'] or ''}\n{p['headRefName']}" for p in prs]
    checks: list[tuple[str, list[str]]] = []

    unblocked, unnamed = [], []
    for i in issues:
        if "blocked" not in labels(i):
            continue
        b = blockers(i)
        if not b:
            unnamed.append(line(i, "no \"Blocked on #n\" or \"Depends on #n\" found"))
        elif all(n not in open_numbers and state_of(n) == "closed" for n in b):
            unblocked.append(line(i, "every blocker is closed: " + ", ".join(f"#{n}" for n in sorted(b))))
    checks.append(("`blocked`, but what it waits on is closed: make it `ready` or triage it again", unblocked))
    checks.append(("`blocked` without naming the blocker", unnamed))

    stale = [line(i) for i in issues if "in-progress" in labels(i)
             and not any(re.search(rf"#{i['number']}\b", t) for t in pr_text)]
    checks.append(("`in-progress` with no open pull request naming it: drop the label, unless an agent is running", stale))

    # Only a question is settled by a decision. An `owner-action` with no question may still wait on
    # a step the owner takes after deciding (a console, a payment), so a decision alone is no break.
    decided = [line(i) for i in issues if "question" in labels(i) and answered(i)]
    checks.append(("`question` answered by an `## Owner decision` comment: act on it, then drop `question` (and `owner-action` if nothing else waits on the owner) or close", decided))

    quiet = [line(i, f"last update {when(i['updatedAt']):%Y-%m-%d}") for i in issues if "needs-info" in labels(i)
             and now - when(i["updatedAt"]) > timedelta(days=NEEDS_INFO_DAYS)]
    checks.append((f"`needs-info` unanswered for {NEEDS_INFO_DAYS} days: close with a note", quiet))

    untriaged = [line(i, f"filed {when(i['createdAt']):%Y-%m-%d}") for i in issues if priority(i) == "untriaged"
                 and now - when(i["createdAt"]) > timedelta(hours=UNTRIAGED_HOURS)]
    checks.append((f"No priority after {UNTRIAGED_HOURS} hours: triage", untriaged))

    many = [line(i, ", ".join(sorted(labels(i) & STATES))) for i in issues if len(labels(i) & STATES) > 1]
    checks.append(("More than one state label", many))

    agent_p3 = [line(i, (i.get("body") or "").split("\n", 1)[0]) for i in issues if priority(i) == "P3"
                and when(i["createdAt"]) >= NO_AGENT_P3_SINCE and filed_by_agent(i)
                and i["title"] != REPORT_ISSUE_TITLE]
    checks.append(("`P3` filed by an agent, which files only `P2` and above: close it, or raise it with a reason", agent_p3))

    old = [line(i, f"filed {when(i['createdAt']):%Y-%m-%d}") for i in issues if priority(i) == "P3"
           and now - when(i["createdAt"]) > timedelta(days=P3_DAYS)]
    checks.append((f"`P3` older than {P3_DAYS} days: judge again or close", old))

    retro = [f"- #{p['number']} {p['title']}" for p in prs if p["title"].startswith("Retro: how we work")]
    checks.append(("More than one open `Retro: how we work` pull request", retro if len(retro) > 1 else []))

    breaks = [(title, items) for title, items in checks if items]
    total = sum(len(items) for _, items in breaks)
    out.append(f"\n## Rule breaks: {total}" + ("" if total else "\n\nNone."))
    for title, items in breaks:
        out.append(f"\n### {title}\n" + "\n".join(items))
    return "\n".join(out) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--repo", default="krmrn42/shoko")
    ap.add_argument("--owner", default="krmrn42")
    ap.add_argument("--now", help="ISO-8601 time to judge ages against (default: now)")
    a = ap.parse_args()
    now = when(a.now) if a.now else datetime.now(timezone.utc)
    try:
        sys.stdout.write(report(a.repo, a.owner, now))
    except subprocess.CalledProcessError as e:
        sys.stderr.write(f"backlog-hygiene: gh failed: {' '.join(e.cmd[:3])}: {e.stderr.strip()}\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
