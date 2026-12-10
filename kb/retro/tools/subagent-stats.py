"""Numbers about one lead session's subagents that session-digest.sh does not give, for `retro`.

  python3 -I kb/retro/tools/subagent-stats.py scratch <session id> [--dir <project dir>]
      which subagents wrote a file at the top level of the session's scratchpad, and which
      top-level names more than one subagent wrote (R-012)
  python3 -I kb/retro/tools/subagent-stats.py tokens <session id> <agent id> <from> [<to>]
      output tokens, requests and tool errors of one subagent between two UTC timestamps
      (YYYY-MM-DDTHH:MM:SS, as the digest prints them): the share of a subagent the lead
      continued with SendMessage for another ticket (R-013)
  python3 -I kb/retro/tools/subagent-stats.py lead-work <session id> [--dir <project dir>]
      a session that briefs agents: skills it loaded before its first brief, briefs whose agent
      opened a PR that hold a closing keyword (even negated), and the git commit, git push or
      gh writes of the session and its subagents that ran outside `bash -c '... agent_github_env
      <role> && ...'` (or piped it), or were refused by the permission check, with the reason.
      Run it on a session no launcher started (`agent=-` in `session-digest.sh list`) (R-021)
  python3 -I kb/retro/tools/subagent-stats.py isolation <session id> [--dir <project dir>]
      per subagent the lead started: whether its Agent call asked for `isolation`, its tool
      errors, and its writes into the lead's own checkout (Write or Edit there; a git command
      there that commits, merges, resets, stashes or changes branch); totals per kind (R-029).
      Also its writes into the checkout it started in, when that is its caller's: started
      without `isolation`, or by another subagent into a directory not named after it (R-030).
      Text inside a heredoc is not read as a command
  python3 -I kb/retro/tools/subagent-stats.py skills <session id> [--dir <project dir>]
      each skill the session and its subagents loaded, against `main`'s copy of it 15 minutes
      before the load (`git fetch` first): loads that lack a line of that copy, so came from
      a checkout behind `main` (R-031)
  python3 -I kb/retro/tools/subagent-stats.py briefs <session id> [--dir <project dir>]
      each compaction of the session and each merge changing `team-lead.md` or `kb/lead/README.md`
      during it, with whether the lead read `team-lead.md` again before its next brief, and the
      subagents started with `isolation` until the next event (R-034); briefs to a `journey-tester`
      that forbid pushing, and `git push` calls the auto mode classifier refused (R-033)
  python3 -I kb/retro/tools/subagent-stats.py handbacks <session id> [--dir <project dir>]
      per subagent, reports it sent with no new message from its caller since its previous
      report: a Monitor or background task woke it after it had reported (R-052)

Reads ~/.claude/projects/<project dir>/<session id>.jsonl and <session id>/subagents/agent-*.jsonl. Prints counts,
agent ids, timestamps, brief descriptions and refusal reasons, never file contents.
"""
import glob
import json
import os
import re
import sys

DEFAULT_DIRS = [
    "-home-data-repos-github-com-krmrn42-shoko",
    "-home-data-repos-github-com-krmrn42-shoko--claude-worktrees-lead",
]


def usage():
    print(__doc__.strip())
    sys.exit(2)


def session_dir(sid, pdir):
    dirs = [pdir] if pdir else DEFAULT_DIRS
    for d in dirs:
        p = os.path.join(os.path.expanduser("~/.claude/projects"), d, sid)
        if os.path.isdir(os.path.join(p, "subagents")):
            return p
    sys.exit(f"no subagents for session {sid} in {', '.join(dirs)}")


def records(path):
    """The JSON lines of one transcript; a partial last line is skipped."""
    with open(path, errors="replace") as f:
        for line in f:
            try:
                yield json.loads(line)
            except ValueError:
                continue


def tool_uses(rec):
    c = rec.get("message", {}).get("content")
    if isinstance(c, list):
        for x in c:
            if isinstance(x, dict) and x.get("type") == "tool_use":
                yield x


def description(agent_file):
    try:
        with open(agent_file[: -len(".jsonl")] + ".meta.json") as f:
            return json.load(f).get("description", "")
    except (OSError, ValueError):
        return ""


def scratch(sid, pdir):
    base = session_dir(sid, pdir)
    sp = "/" + sid + "/scratchpad/"
    # a file name with an extension directly under the scratchpad
    name = r"([A-Za-z0-9._$-]+\.[A-Za-z0-9]+)(?=[\"'\s;|)&`]|$)"
    in_shell = re.compile(
        r"(?:>>?|tee(?: -a)?|-o|cp [^;|&]*|mv [^;|&]*)\s*\S*" + re.escape(sp) + name
    )
    in_tool = re.compile(re.escape(sp) + name + "$")
    users, top_writers, who = 0, 0, {}
    for f in sorted(glob.glob(os.path.join(base, "subagents", "agent-*.jsonl"))):
        aid = os.path.basename(f)[: -len(".jsonl")]
        used, top = False, set()
        for rec in records(f):
            for x in tool_uses(rec):
                inp = x.get("input", {})
                if x.get("name") in ("Write", "Edit", "NotebookEdit"):
                    p = inp.get("file_path", "")
                    if sp in p:
                        used = True
                        m = in_tool.search(p)
                        if m:
                            top.add(m.group(1))
                elif x.get("name") == "Bash":
                    cmd = inp.get("command", "")
                    used = used or sp in cmd
                    top.update(m.group(1) for m in in_shell.finditer(cmd))
        users += used
        if top:
            top_writers += 1
            for n in top:
                who.setdefault(n, []).append(f"{aid} ({description(f)[:40]})")
    shared = {n: a for n, a in who.items() if len(a) > 1}
    print(f"subagents that used the scratchpad: {users}; wrote a file at its top level: {top_writers}")
    print(f"top-level names written by more than one subagent: {len(shared)}")
    for n, a in sorted(shared.items()):
        print(f"  {n}: " + "; ".join(a))


def tokens(sid, aid, start, end, pdir):
    f = os.path.join(session_dir(sid, pdir), "subagents", aid + ".jsonl")
    if not os.path.isfile(f):
        sys.exit(f"no transcript {f}")
    seen, out, errors = set(), 0, 0
    for rec in records(f):
        ts = rec.get("timestamp", "")[:19]
        if not ts or ts < start or (end and ts > end):
            continue
        msg = rec.get("message", {})
        if rec.get("type") == "assistant":
            rid = rec.get("requestId") or msg.get("id")
            if rid not in seen:
                seen.add(rid)
                out += msg.get("usage", {}).get("output_tokens", 0)
        c = msg.get("content")
        if isinstance(c, list):
            errors += sum(
                1 for x in c if isinstance(x, dict) and x.get("type") == "tool_result" and x.get("is_error")
            )
    print(f"{aid} {start} .. {end or 'end'}: output_tokens={out} requests={len(seen)} errors={errors}")


CLOSING = re.compile(r"\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s+#\d+", re.I)


def tool_results(rec):
    c = rec.get("message", {}).get("content")
    if isinstance(c, list):
        for x in c:
            if isinstance(x, dict) and x.get("type") == "tool_result":
                r = x.get("content")
                if isinstance(r, list):
                    r = " ".join(y.get("text", "") for y in r if isinstance(y, dict))
                yield x.get("tool_use_id"), str(r)


def lead_work(sid, pdir):
    base = session_dir(sid, pdir)
    skills, first_brief, briefs, closing, seen, agent_of = [], None, 0, [], set(), {}
    for rec in records(base + ".jsonl"):
        for x in tool_uses(rec):
            if x.get("id") in seen:
                continue
            seen.add(x.get("id"))
            inp = x.get("input", {})
            if x.get("name") == "Skill" and first_brief is None:
                skills.append(inp.get("skill", ""))
            elif x.get("name") in ("Agent", "Task"):
                briefs += 1
                first_brief = first_brief or rec.get("timestamp", "")[:19]
                if CLOSING.search(inp.get("prompt", "")):
                    closing.append((x.get("id"), f"{rec.get('timestamp', '')[:19]} {inp.get('description', '')[:50]}"))
        for uid, r in tool_results(rec):
            m = re.search(r"agentId: (\w+)", r)
            if m:
                agent_of[uid] = "agent-" + m.group(1)
    print(f"skills loaded before the first brief ({first_brief}): {', '.join(skills) or 'none'}")
    # Only a brief whose agent opened a PR counts: the author quotes the brief in its PR body.
    def opened_pr(uid):
        f = os.path.join(base, "subagents", agent_of.get(uid, "-") + ".jsonl")
        return os.path.isfile(f) and any("gh pr create" in str(rec) for rec in records(f))
    closing = [c for uid, c in closing if opened_pr(uid)]
    print(f"briefs: {briefs}; whose agent opened a PR and that hold a closing keyword, even negated: {len(closing)}")
    for c in closing:
        print(f"  {c}")
    # In a session no launcher started, git and gh carry the owner's login unless the very
    # command sources env.sh under bash and calls agent_github_env unpiped (CLAUDE.md, "Agents").
    # So a write is counted by its command: outside that wrapper, or refused by the permission
    # check (with its reason). The output of a write that did run says nothing reliable.
    # Only where a command starts, so a grep for the words is not a write.
    write = re.compile(
        r"(?:^|[;&(\n]|(?<!\\)\||\$\(|\bthen\b|\bdo\b)\s*(?:\w+=\S*\s+)*"
        r"(?:git (?:-C \S+ )?(?:push|commit)\b|gh (?:pr|issue) (?:create|comment|merge|close|edit|reopen|review)\b"
        r"|gh (?:variable|secret|label) (?:set|create|delete)\b|gh api\b[^\n]*(?:-X|--method) ?(?:POST|PATCH|PUT|DELETE))"
    )
    wrapped = re.compile(r"bash -c\b.*agent_github_env \w+", re.S)
    piped = re.compile(r"agent_github_env \w+(?:\s+\d?>>?&?[\w/.-]*)*\s*\|(?!\|)")
    # Text written through a heredoc (a PR body, a comment) is not a command.
    heredoc = re.compile(r"<<-?\s*['\"]?(\w+)['\"]?[^\n]*\n.*?\n\s*\1\s*(?=\n|$)", re.S)
    outside, refused, done = 0, {}, set()
    files = [base + ".jsonl"] + sorted(glob.glob(os.path.join(base, "subagents", "agent-*.jsonl")))
    for f in files:
        who = "session" if f.endswith(sid + ".jsonl") else os.path.basename(f)[: -len(".jsonl")]
        uses = {}
        for rec in records(f):
            ts = rec.get("timestamp", "")[:19]
            for x in tool_uses(rec):
                if x.get("name") == "Bash":
                    uses[x.get("id")] = (x.get("input", {}).get("command", ""), x.get("input", {}).get("description", ""))
            for uid, r in tool_results(rec):
                if uid in done:
                    continue
                done.add(uid)
                cmd, what = uses.get(uid, ("", ""))
                if not write.search(heredoc.sub(" ", cmd)):
                    continue
                if "auto mode classifier" in r:
                    why = re.search(r"Reason: \[([^\]]+)\]", r)
                    why = why.group(1) if why else "?"
                    refused[why] = refused.get(why, 0) + 1
                    print(f"  refused write {who} {ts} ({why})")
                elif not wrapped.search(cmd) or piped.search(cmd):
                    outside += 1
                    print(f"  write outside the app {who} {ts} :: {what[:60]}")
    print(f"writes outside the app: {outside}; refused writes by reason: {refused or 'none'}")


def isolation(sid, pdir):
    base = session_dir(sid, pdir)
    lead_cwd, calls, agent_of, seen = None, {}, {}, set()
    for rec in records(base + ".jsonl"):
        lead_cwd = lead_cwd or rec.get("cwd")
        for x in tool_uses(rec):
            if x.get("name") in ("Agent", "Task") and x.get("id") not in seen:
                seen.add(x.get("id"))
                inp = x.get("input", {})
                calls[x.get("id")] = (rec.get("timestamp", "")[:19], inp.get("subagent_type", "-"), inp.get("isolation") or "-")
        for uid, r in tool_results(rec):
            m = re.search(r"agentId: (\w+)", r)
            if m and uid in calls:
                agent_of["agent-" + m.group(1)] = calls[uid]
    if not lead_cwd:
        sys.exit("no cwd in the lead's transcript")
    own = lead_cwd.rstrip("/") + "/"
    # A git command that changes a checkout, with its own -C if it has one.
    mutate = re.compile(r"\bgit (?:-C (\S+) )?(?:switch|checkout|commit|merge|reset|stash|pull|rebase|cherry-pick|restore)(?=\s|$)")
    cds = re.compile(r"(?:^|[;&|(\s])(?:cd|pushd)\s+(\S+)")
    # Text written through a heredoc (a script, a PR body) is not a command.
    heredoc = re.compile(r"<<-?\s*['\"]?(\w+)['\"]?[^\n]*\n.*?\n\s*\1\s*(?=\n|$)", re.S)

    def git_in(cmd, cwd, roots):
        """The first of roots that a changing git command in cmd runs in: its own -C,
        else the last cd before it, else the agent's working directory."""
        cmd = heredoc.sub(" ", cmd)
        for m in mutate.finditer(cmd):
            d = m.group(1)
            if not d:
                before = cds.findall(cmd[: m.start()])
                d = before[-1] if before else cwd or ""
            d = d.strip("'\"").rstrip("/") + "/"
            if d in roots:
                return d
        return None

    def under(p, root):
        return p.startswith(root) and not p.startswith(root + ".claude/worktrees/")

    print(f"lead's checkout: {lead_cwd}")
    totals = {}
    for f in sorted(glob.glob(os.path.join(base, "subagents", "agent-*.jsonl"))):
        aid = os.path.basename(f)[: -len(".jsonl")]
        ts, typ, iso = agent_of.get(aid, ("?", "?", "?"))
        cwd, errors, hits, other, done = None, 0, [], [], set()
        for rec in records(f):
            if not cwd and rec.get("cwd"):
                cwd = rec.get("cwd")
                # R-030: an agent not given a harness worktree starts in its caller's checkout
                # (the lead's, or the agent's that started it); that one is not its own either.
                start = cwd.rstrip("/") + "/"
                # A harness worktree is named after the agent it was made for: that one is its own.
                mine = iso == "worktree" or os.path.basename(start.rstrip("/")) == aid
                roots = [own] + ([start] if not mine and start != own else [])
            c = rec.get("message", {}).get("content")
            if isinstance(c, list):
                for x in c:
                    if isinstance(x, dict) and x.get("type") == "tool_result" and x.get("is_error"):
                        if ("r", x.get("tool_use_id")) not in done:
                            done.add(("r", x.get("tool_use_id")))
                            errors += 1
            for x in tool_uses(rec):
                if x.get("id") in done:
                    continue
                done.add(x.get("id"))
                inp = x.get("input", {})
                stamp = rec.get("timestamp", "")[:19]
                root = None
                if x.get("name") in ("Write", "Edit", "NotebookEdit"):
                    p = inp.get("file_path", "")
                    root = next((r for r in roots if under(p, r)), None) if cwd else None
                    what = f"{x.get('name')} {p[len(root):] if root else ''}"
                elif x.get("name") == "Bash" and cwd:
                    root = git_in(inp.get("command", ""), cwd, roots)
                    what = f"Bash {inp.get('description', '')[:60]}"
                if root == own:
                    hits.append(f"{stamp} {what}")
                elif root:
                    other.append(f"{stamp} {what} (in {root})")
        kind = "merge-gate" if typ == "merge-gate" else "other"
        t = totals.setdefault((iso, kind), [0, 0, 0, 0])
        t[0] += 1
        t[1] += errors
        t[2] += len(hits)
        t[3] += len(other)
        print(f"{aid} {ts} {typ} isolation={iso} errors={errors} lead-checkout-writes={len(hits)} "
              f"other-checkout-writes={len(other)} :: {description(f)[:50]}")
        for h in hits + other:
            print(f"    {h}")
    print("== isolation, kind: subagents, tool errors (per subagent), writes into the lead's checkout, "
          "writes into the checkout the agent started in when it was not its own (R-030)")
    for (iso, kind), (n, e, w, o) in sorted(totals.items()):
        print(f"{iso:9} {kind:10} subagents={n} errors={e} ({e / n:.1f}) lead-checkout-writes={w} other-checkout-writes={o}")


def skills(sid, pdir, grace=15):
    """R-031: each skill an agent of the session loaded, against `main`'s copy of that skill
    `grace` minutes before the load. A load whose text lacks a line of that copy came from a
    checkout behind `main` (skills are read from the files of the lead's checkout)."""
    import datetime
    import subprocess

    repo = os.path.dirname(os.path.abspath(__file__))
    git = lambda *a: subprocess.run(["git", "-C", repo, *a], capture_output=True, text=True).stdout
    header = re.compile(r"^Base directory for this skill: (\S+)\n\n")
    lines = lambda s: [l.strip() for l in s.splitlines() if l.strip()]
    cache, total, stale = {}, 0, []
    base = session_dir(sid, pdir)
    for f in [base + ".jsonl"] + sorted(glob.glob(os.path.join(base, "subagents", "agent-*.jsonl"))):
        who = "session" if f.endswith(sid + ".jsonl") else os.path.basename(f)[: -len(".jsonl")]
        for rec in records(f):
            c = rec.get("message", {}).get("content") if rec.get("type") == "user" else None
            for x in c if isinstance(c, list) else []:
                m = header.match(x.get("text", "")) if isinstance(x, dict) and x.get("type") == "text" else None
                if not m:
                    continue
                ts, name = rec.get("timestamp", "")[:19], os.path.basename(m.group(1))
                then = (datetime.datetime.fromisoformat(ts) - datetime.timedelta(minutes=grace)).isoformat()
                commit = git("rev-list", "-1", "--first-parent", f"--before={then} +0000", "origin/main").strip()
                if (commit, name) not in cache:
                    body = git("show", f"{commit}:.claude/skills/{name}/SKILL.md")
                    cache[commit, name] = lines(body.split("---", 2)[2] if body.startswith("---") else body)
                got = set(lines(x["text"][m.end():]))
                missing = [l for l in cache[commit, name] if l not in got]
                total += 1
                if missing:
                    stale.append(f"  {who} {ts} {name}: {len(missing)} line(s) of main {commit[:7]} missing, read from {m.group(1)}")
    print("\n".join(stale))
    print(f"skill loads: {total}; older than main {grace} min before the load: {len(stale)}")


def briefs(sid, pdir):
    """R-034: each compaction of the session, and each merge to `main` changing the lead's
    instructions during it, with whether the lead read `team-lead.md` again before its next
    brief; subagents started with `isolation` from one event to the next. R-033: briefs to a
    `journey-tester` that forbid pushing, and evidence pushes the auto mode classifier refused."""
    import datetime
    import subprocess

    base = session_dir(sid, pdir)
    utc = lambda ts: ts[:19]
    events, reads, agents, first, last, seen = [], [], [], None, None, set()
    for rec in records(base + ".jsonl"):
        ts = utc(rec.get("timestamp", ""))
        if not ts:
            continue
        first, last = first or ts, ts
        if rec.get("type") == "system" and rec.get("subtype") == "compact_boundary":
            events.append((ts, "compaction"))
        for x in tool_uses(rec):
            if x.get("id") in seen:
                continue
            seen.add(x.get("id"))
            inp = x.get("input", {})
            if "team-lead.md" in inp.get("command", "") + inp.get("file_path", ""):
                reads.append(ts)
            if x.get("name") in ("Agent", "Task"):
                agents.append((ts, inp.get("subagent_type", "-"), inp.get("isolation") or "-", inp.get("prompt", "")))
    repo = os.path.dirname(os.path.abspath(__file__))
    log = subprocess.run(["git", "-C", repo, "log", "--first-parent", "--format=%h %ct", "origin/main", "--",
                          ":/.claude/agents/team-lead.md", ":/kb/lead/README.md"], capture_output=True, text=True).stdout
    for line in log.split("\n"):
        if line:
            h, t = line.split()
            ts = datetime.datetime.fromtimestamp(int(t), datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
            if first and first <= ts <= last:
                events.append((ts, f"merge {h} of the lead's instructions"))
    events.sort()
    print("== R-034: events; whether team-lead.md was read before the next brief; subagents other than "
          "merge-gate started until the next event, and how many with isolation")
    for i, (ts, what) in enumerate(events):
        until = events[i + 1][0] if i + 1 < len(events) else "~"
        nxt = next((a[0] for a in agents if a[0] > ts), None)
        read = any(ts <= r <= (nxt or last) for r in reads)
        span = [a for a in agents if ts < a[0] < until and a[1] != "merge-gate"]
        print(f"{ts} {what}: next brief {nxt or 'none'}, read before it: {'yes' if read else 'no'}; "
              f"until {until[:19]}: {sum(a[2] != '-' for a in span)} of {len(span)} with isolation")
    print("== R-033: journey-tester briefs (the session's and its subagents') that forbid pushing")
    nopush = re.compile(r"(?i)\b(?:do not|don't|never|no)\s+push\b|\bpush nothing\b")
    jt = [(a[0], "session", a[2], a[3]) for a in agents if a[1] == "journey-tester"]
    refused = []
    for f in sorted(glob.glob(os.path.join(base, "subagents", "agent-*.jsonl"))):
        aid = os.path.basename(f)[: -len(".jsonl")]
        if re.search(r"\bretro\b", description(f)):
            continue  # retro's own searches name `git push`
        pushes = {}
        for rec in records(f):
            if not rec.get("timestamp"):
                continue
            for x in tool_uses(rec):
                if x.get("id") in seen:
                    continue
                seen.add(x.get("id"))
                inp = x.get("input", {})
                if x.get("name") in ("Agent", "Task") and inp.get("subagent_type") == "journey-tester":
                    jt.append((utc(rec.get("timestamp", "")), aid, inp.get("isolation") or "-", inp.get("prompt", "")))
                if x.get("name") == "Bash" and "git push" in inp.get("command", ""):
                    pushes[x.get("id")] = utc(rec.get("timestamp", ""))
            for uid, r in tool_results(rec):
                if uid in pushes and "auto mode classifier" in r:
                    m = re.search(r"Reason: \[([^\]]+)\]", r)
                    refused.append(f"  {aid} {pushes[uid]} {m.group(1) if m else ''}")
    for ts, who, iso, prompt in sorted(jt):
        print(f"{ts} from {who} isolation={iso} forbids push: {'yes' if nopush.search(prompt) else 'no'}")
    print(f"journey-tester briefs: {len(jt)}; forbidding a push: {sum(bool(nopush.search(p)) for *_, p in jt)}")
    print("== git push refused by the auto mode classifier, by subagent")
    print("\n".join(refused) or "  none")


def handbacks(sid, pdir):
    """Reports a subagent sent with no new message from its caller since its previous one (R-052)."""
    base = session_dir(sid, pdir)
    total = 0
    for f in sorted(glob.glob(os.path.join(base, "subagents", "agent-*.jsonl"))):
        sent = dup = 0
        asked = True
        for rec in records(f):
            c = rec.get("message", {}).get("content")
            if rec.get("type") == "user":
                text = c if isinstance(c, str) else ""
                if isinstance(c, list):
                    text = " ".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
                if text.startswith("The coordinator sent a message"):
                    asked = True
            for t in tool_uses(rec):
                if t.get("name") == "SubagentHandback":
                    sent += 1
                    dup += not asked
                    asked = False
        if dup:
            print(f"{os.path.basename(f)[:-6]} reports={sent} unasked={dup} :: {description(f)}")
        total += dup
    print(f"== unasked repeat reports: {total}")


def main(argv):
    if len(argv) < 2:
        usage()
    pdir = None
    if "--dir" in argv:
        i = argv.index("--dir")
        pdir = argv[i + 1]
        argv = argv[:i] + argv[i + 2 :]
    cmd, args = argv[0], argv[1:]
    if cmd == "scratch" and len(args) == 1:
        scratch(args[0], pdir)
    elif cmd == "tokens" and len(args) in (3, 4):
        tokens(args[0], args[1], args[2], args[3] if len(args) == 4 else None, pdir)
    elif cmd == "lead-work" and len(args) == 1:
        lead_work(args[0], pdir)
    elif cmd == "isolation" and len(args) == 1:
        isolation(args[0], pdir)
    elif cmd == "skills" and len(args) == 1:
        skills(args[0], pdir)
    elif cmd == "briefs" and len(args) == 1:
        briefs(args[0], pdir)
    elif cmd == "handbacks" and len(args) == 1:
        handbacks(args[0], pdir)
    else:
        usage()


if __name__ == "__main__":
    main(sys.argv[1:])
