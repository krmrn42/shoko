"""Numbers about one lead session's subagents that session-digest.sh does not give, for `retro`.

  python3 -I kb/retro/tools/subagent-stats.py scratch <session id> [--dir <project dir>]
      which subagents wrote a file at the top level of the session's scratchpad, and which
      top-level names more than one subagent wrote (R-012)

Reads ~/.claude/projects/<project dir>/<session id>/subagents/agent-*.jsonl. Prints counts,
agent ids and file names only, never file contents.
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
    else:
        usage()


if __name__ == "__main__":
    main(sys.argv[1:])
