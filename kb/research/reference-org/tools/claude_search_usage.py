#!/usr/bin/env python3
"""How Claude Code searched and read local checkouts of some repositories, per day.

Reads Claude Code's session transcripts (default ~/.claude/projects, including subagent
transcripts), finds every tool call that touched one of the given repositories, and writes
daily counts. It prints and writes counts only: no paths, commands, patterns, queries or
file content leave this machine through its output.

  python3 claude_search_usage.py --repo architecture --repo product --repo handbook=team-handbook \
      [--since 2026-11-01] [--out usage.csv]

--repo is a repository's directory name (LABEL=NAME, or LABEL=NAME1,NAME2 for aliases),
not a path: every transcript of this user is read, from every project and working
directory, so multi-repo sessions and checkouts anywhere on disk are counted.

Each tool call becomes one operation of a kind, matching Shoko's MCP tools:
  search  Grep, Glob; Bash running grep/rg/ag/ack/find/fd/git grep/git log -S|-G
  read    Read, NotebookRead; Bash running cat/head/tail/sed/awk/less/bat/nl
  list    LS; Bash running ls/tree/git ls-files
  other   any other tool call attributed to the repo (edits, git, builds): reported, not modelled
  The openspec CLI counts too: `openspec list` is list, `openspec show|view|diff` is read,
  attributed to the working directory's openspec/ folder.
A Bash call with several commands takes the first kind found in the order search, read, list.

--sub FOLDER splits a repo's rows by a folder inside it, wherever it is: with --sub specs
--sub changes --sub archive, a read of <product>/openspec/changes/archive/x.md is counted
as "product:archive" (the deepest named folder wins).

A call belongs to a repository when a path in its input (file_path, path, a word of a Bash
command, an absolute Glob pattern), resolved against the call's working directory, has the
repository's name as one of its segments; when its input names no path, the working
directory decides. A call on a folder that holds several of the repos (e.g. ~/src) is
counted as "(several)". --top splits what is left of each repo by its top-level entry:
"openspec/(gone)" is a call into a checkout that is no longer on disk (temporary clones),
"openspec/(root)" is a call over the whole checkout (a Grep or grep -r with no narrower
path, often from a session started there), "openspec/<folder>" one inside that folder.
Folder names then appear in the output; nothing else does. A Bash word that only looks like a path (a grep pattern equal to a
repo name) can mis-attribute a call: this is name matching, not tracing.

bytes = UTF-8 size of the tool result the model received (the "retrieved" volume).
Dates are UTC. Claude Code removes old transcripts (setting cleanupPeriodDays), so the
oldest day in the output is the start of what can be measured.
"""
from __future__ import annotations

import argparse
import collections
import csv
import datetime as dt
import functools
import json
import os
import re
import shlex
import sys

SEARCH_CMDS = {"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd", "fdfind", "locate"}
READ_CMDS = {"cat", "head", "tail", "sed", "awk", "less", "more", "bat", "nl", "view"}
LIST_CMDS = {"ls", "tree", "exa", "eza"}
WRAPPERS = {"sudo", "xargs", "time", "nice", "env", "command", "builtin", "timeout"}
TOOL_KIND = {"Grep": "search", "Glob": "search", "Read": "read", "NotebookRead": "read",
             "LS": "list"}
SEGMENT_SPLIT = re.compile(r"\|\||&&|[|;&\n]|\$\(|`")


def bash_kind(command: str) -> str:
    kinds = set()
    for seg in SEGMENT_SPLIT.split(command):
        try:
            words = shlex.split(seg, comments=True)
        except ValueError:
            words = seg.split()
        while words and ("=" in words[0] and not words[0].startswith("-")):
            words = words[1:]  # VAR=value prefix
        while words and words[0] in WRAPPERS:
            words = [w for w in words[1:] if not w.startswith("-")] if words[0] == "xargs" else words[1:]
        if not words:
            continue
        prog = os.path.basename(words[0])
        if prog == "openspec" and len(words) > 1:
            sub = words[1]
            if sub == "list":
                kinds.add("list")
            elif sub in ("show", "view", "diff"):
                kinds.add("read")
            continue
        if prog == "git" and len(words) > 1:
            sub = words[1]
            if sub == "grep" or (sub == "log" and any(w.startswith(("-S", "-G")) for w in words)):
                kinds.add("search")
            elif sub in ("ls-files", "ls-tree"):
                kinds.add("list")
            elif sub in ("show", "cat-file", "blame"):
                kinds.add("read")
            continue
        if prog in SEARCH_CMDS:
            kinds.add("search")
        elif prog in READ_CMDS:
            kinds.add("read")
        elif prog in LIST_CMDS:
            kinds.add("list")
    for k in ("search", "read", "list"):
        if k in kinds:
            return k
    return "other"


# Per program: options that take a value, and options that give the pattern or script
# (when one is given, the first operand is a path, not the pattern).
_GREP = ({"-A", "-B", "-C", "-m", "--max-count", "--include", "--exclude", "--exclude-dir", "-d", "-D"},
         {"-e", "--regexp", "-f", "--file"})
OPTS = {
    "grep": _GREP, "egrep": _GREP, "fgrep": _GREP,
    "git grep": ({"-A", "-B", "-C", "-m", "--max-depth"}, {"-e", "-f"}),
    "rg": ({"-A", "-B", "-C", "-m", "--max-count", "-g", "--glob", "--iglob", "-t", "--type", "-T",
            "--type-not", "-M", "--max-columns", "-j", "--threads", "--max-depth", "-d"},
           {"-e", "--regexp", "-f", "--file"}),
    "ag": ({"-A", "-B", "-C", "-G", "--ignore", "-m", "--depth"}, {"-f"}),
    "ack": ({"-A", "-B", "-C", "-m", "--type", "--ignore-dir"}, {"--match"}),
    "fd": ({"-e", "--extension", "-t", "--type", "-d", "--max-depth", "-E", "--exclude", "-x", "-X"}, set()),
    "fdfind": ({"-e", "--extension", "-t", "--type", "-d", "--max-depth", "-E", "--exclude"}, set()),
    "find": ({"-name", "-iname", "-path", "-ipath", "-type", "-maxdepth", "-mindepth", "-newer",
              "-size", "-mtime", "-mmin", "-regex", "-iregex", "-wholename", "-user", "-perm"}, set()),
    "head": ({"-n", "-c", "--lines", "--bytes"}, set()),
    "tail": ({"-n", "-c", "--lines", "--bytes"}, set()),
    "sed": ({"-l"}, {"-e", "--expression", "-f", "--file"}),
    "awk": ({"-F", "-v"}, {"-f"}),
    "tree": ({"-I", "-L", "-P", "-o"}, set()),
}
# Programs whose first operand is a pattern or a script, not a path.
PATTERN_FIRST = {"grep", "egrep", "fgrep", "git grep", "rg", "ag", "ack", "fd", "fdfind", "sed", "awk"}
PATH_PROGS = SEARCH_CMDS | READ_CMDS | LIST_CMDS


def bash_paths(command: str) -> list[str]:
    """Paths a command reads: operands of the file-reading programs (grep, rg, find, cat,
    head, ls...) and of cd. Words of any other program (gh, git, curl, echo: URLs, commit
    messages, API paths) are ignored, and so is the pattern or script of grep, rg, sed, awk."""
    out = []
    for seg in SEGMENT_SPLIT.split(command):
        try:
            words = shlex.split(seg, comments=True)
        except ValueError:
            words = seg.split()
        while words and "=" in words[0] and not words[0].startswith("-"):
            words = words[1:]
        while words and words[0] in WRAPPERS:
            words = words[1:]
        if not words:
            continue
        prog = os.path.basename(words[0])
        if prog == "git" and len(words) > 1 and words[1] in ("grep", "ls-files", "ls-tree"):
            prog, words = "git " + words[1], words[1:]
        if prog == "cd":
            out.extend(w for w in words[1:2] if not w.startswith("-"))
            continue
        if prog not in PATH_PROGS and not prog.startswith("git "):
            continue
        value_opts, pattern_opts = OPTS.get(prog, (set(), set()))
        operands, skip_next = [], False
        has_pattern_opt = any(w.split("=", 1)[0] in pattern_opts for w in words[1:])
        for w in words[1:]:
            if skip_next:
                skip_next = False
                continue
            if w in value_opts or w in pattern_opts:
                skip_next = True
                continue
            if w.startswith("-") or w in ("(", ")", "!", "{}", "+", ";"):
                if prog == "find" and operands:
                    break  # find: paths come before the expression
                continue
            operands.append(w)
        if prog in PATTERN_FIRST and not has_pattern_opt:
            operands = operands[1:]
        out.extend(w for w in operands if "://" not in w and not any(ch.isspace() for ch in w))
    return out


@functools.lru_cache(maxsize=None)
def _is_dir(path: str) -> bool:
    return os.path.isdir(path)


@functools.lru_cache(maxsize=None)
def _has_repo_child(path: str, names: frozenset) -> bool:
    try:
        return bool(set(os.listdir(path)) & names)
    except OSError:
        return False


class Repos:
    """Repositories known by directory name, wherever they are checked out.

    A spec is NAME or LABEL=NAME[,NAME...] (aliases, e.g. a repo cloned under two names).
    A path belongs to a repo when any of its segments, after resolving it against the
    call's working directory, equals one of the names. The deepest match wins.
    """

    def __init__(self, specs: list[str], subs: list[str] = (), top: bool = False):
        self.subs = set(subs)
        self.top = top
        self.checkouts: dict[str, set[str]] = collections.defaultdict(set)  # label -> roots
        self.names: dict[str, str] = {}
        for spec in specs:
            label, _, names = spec.partition("=")
            for n in (names or label).split(","):
                self.names[n.strip().strip("/")] = label

    def of(self, path: str, cwd: str) -> str | None:
        p = os.path.expanduser(path)
        if not os.path.isabs(p):
            p = os.path.join(cwd or "/", p)
        hit = sub = first = root = None
        segs = os.path.normpath(p).split(os.sep)
        for i, seg in enumerate(segs):
            if seg in self.names:
                hit, sub, first, root = self.names[seg], None, None, os.sep.join(segs[: i + 1])
            elif hit and seg in self.subs:
                sub = seg  # deepest folder of interest inside the repo
            elif hit and first is None:
                first = seg
        if hit:
            self.checkouts[hit].add(root)
        if hit and sub:
            return f"{hit}:{sub}"
        if hit and self.top and not _is_dir(root):
            # The checkout itself is no longer on disk (a temporary clone, a removed
            # worktree, another machine's path): its folders cannot be checked.
            return f"{hit}/(gone)" if first else f"{hit}/(root)"
        if hit and self.top:
            # Which top-level entry: a folder that exists on disk under the repo, (root) for
            # the whole checkout, (files) for a file at its root. Any other word (a grep
            # pattern resolved as a path) is never printed: it becomes (unresolved).
            if first is None:
                where = "(root)"
            elif _is_dir(os.path.join(root, first)):
                where = first
            elif os.path.isfile(os.path.join(root, first)):
                where = "(files)"
            else:
                where = "(unresolved)"
            return f"{hit}/{where}"
        return hit

    def under(self, path: str, cwd: str) -> bool:
        """The path is above every repo (e.g. ~/src): a call there may span several repos."""
        p = os.path.expanduser(path)
        if not os.path.isabs(p):
            p = os.path.join(cwd or "/", p)
        return _has_repo_child(os.path.normpath(p), frozenset(self.names))


def result_bytes(content) -> int:
    if isinstance(content, str):
        return len(content.encode())
    if isinstance(content, list):
        return sum(len(b.get("text", "").encode()) for b in content
                   if isinstance(b, dict) and b.get("type") == "text")
    return 0


def attribute(name: str, inp: dict, cwd: str, repos: Repos) -> tuple[str | None, str]:
    if name == "Bash":
        cmd = inp.get("command", "")
        kind = bash_kind(cmd)
        paths = bash_paths(cmd)
        # A `cd DIR` inside the command moves where the words after it resolve.
        bases = [cwd] + [os.path.join(cwd or "/", os.path.expanduser(d))
                         for d in re.findall(r"(?:^|[;&|(]\s*)cd\s+([^\s;&|)]+)", cmd)]
        if re.search(r"(^|[\s;&|(])openspec\s+(list|show|view|diff)\b", cmd):
            # The CLI names changes and specs, not files; it reads ./openspec
            paths = [os.path.join("openspec", "specs" if "--specs" in cmd else "changes")]
            bases = bases[-1:]
    else:
        bases = [cwd]
        kind = TOOL_KIND.get(name, "other")
        paths = [inp[k] for k in ("file_path", "path", "notebook_path") if isinstance(inp.get(k), str)]
        pat = inp.get("pattern")
        if name == "Glob" and isinstance(pat, str) and pat.startswith(("/", "~")):
            paths.append(pat.split("*", 1)[0] or "/")
    labels = [l for p in paths for b in bases if (l := repos.of(p, b))]
    if labels:
        # The most specific wins: a folder split ("product:specs") over the bare repo.
        rank = lambda l: (":" in l, "(" not in l, "(unresolved)" not in l, len(l))
        return max(labels, key=rank), kind
    # No path named a repo. A call with no path runs in the working directory; a call on a
    # folder above the repos (or with no path in such a folder) may span several of them.
    if not paths and kind == "other":
        return None, kind  # WebSearch, Agent, TodoWrite...: no file, no repo
    targets = paths or [cwd]
    if not paths:
        label = repos.of(cwd, cwd)
        if label:
            return label, kind
    if any(repos.under(p, cwd) for p in targets):
        return MULTI, kind
    return None, kind


MULTI = "(several)"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", action="append", required=True, metavar="LABEL=NAME[,NAME]")
    ap.add_argument("--top", action="store_true",
                    help="split each repo's other rows by its top-level folder (names folders in the output)")
    ap.add_argument("--sub", action="append", default=[], metavar="FOLDER",
                    help="split a repo's counts by this folder name inside it, e.g. --sub specs")
    ap.add_argument("--projects", default="~/.claude/projects")
    ap.add_argument("--since", help="first UTC day to count, YYYY-MM-DD")
    ap.add_argument("--out", help="CSV file (default: stdout)")
    args = ap.parse_args()
    repos = Repos(args.repo, args.sub, args.top)
    root = os.path.expanduser(args.projects)

    calls: dict[str, dict] = {}  # tool_use id -> call
    files = 0
    for dirpath, _, names in os.walk(root):
        for n in names:
            if not n.endswith(".jsonl"):
                continue
            files += 1
            with open(os.path.join(dirpath, n), encoding="utf-8", errors="replace") as f:
                for line in f:
                    try:
                        rec = json.loads(line)
                    except ValueError:
                        continue
                    if rec.get("type") not in ("assistant", "user"):
                        continue
                    content = (rec.get("message") or {}).get("content")
                    if not isinstance(content, list):
                        continue
                    for b in content:
                        if not isinstance(b, dict):
                            continue
                        if b.get("type") == "tool_use" and b.get("id") not in calls:
                            inp = b.get("input") if isinstance(b.get("input"), dict) else {}
                            label, kind = attribute(b.get("name", ""), inp, rec.get("cwd", ""), repos)
                            calls[b["id"]] = {"repo": label, "kind": kind, "tool": b.get("name", ""),
                                              "ts": rec.get("timestamp", ""), "session": rec.get("sessionId", ""),
                                              "bytes": 0, "error": False}
                        elif b.get("type") == "tool_result" and b.get("tool_use_id") in calls:
                            c = calls[b["tool_use_id"]]
                            c["bytes"] = result_bytes(b.get("content"))
                            c["error"] = bool(b.get("is_error"))

    rows = collections.defaultdict(lambda: {"ops": 0, "errors": 0, "bytes": 0, "sessions": set()})
    days = set()
    for c in calls.values():
        if not c["ts"]:
            continue
        repo = c["repo"]
        if not repo:
            # Searches and reads elsewhere are kept as one total, to show what share of the
            # user's agent work touched these repos.
            if c["kind"] == "other":
                continue
            repo = "(elsewhere)"
        day = c["ts"][:10]
        if args.since and day < args.since:
            continue
        tool = "Bash" if c["tool"] == "Bash" else ("mcp" if c["tool"].startswith("mcp__") else c["tool"])
        r = rows[(day, repo, c["kind"], tool)]
        r["ops"] += 1
        r["errors"] += c["error"]
        r["bytes"] += c["bytes"]
        r["sessions"].add(c["session"])
        days.add(day)

    out = open(args.out, "w", newline="") if args.out else sys.stdout
    w = csv.writer(out)
    w.writerow(["date_utc", "repo", "kind", "tool", "ops", "errors", "result_bytes", "sessions"])
    for (day, repo, kind, tool), r in sorted(rows.items()):
        w.writerow([day, repo, kind, tool, r["ops"], r["errors"], r["bytes"], len(r["sessions"])])
    if args.out:
        out.close()

    # Summary on stderr: averages over days with any activity, and over the whole span.
    tot = collections.defaultdict(lambda: collections.Counter())
    for (day, repo, kind, tool), r in rows.items():
        tot[(repo, kind)]["ops"] += r["ops"]
        tot[(repo, kind)]["bytes"] += r["bytes"]
    span = 0
    if days:
        d0, d1 = (dt.date.fromisoformat(min(days)), dt.date.fromisoformat(max(days)))
        span = (d1 - d0).days + 1
    print(f"\n{files} transcript files, {len(calls)} tool calls; {len(days)} active days "
          f"over a {span}-day span ({min(days) if days else '-'} to {max(days) if days else '-'})",
          file=sys.stderr)
    for label, roots in sorted(repos.checkouts.items()):
        here = sum(_is_dir(r) for r in roots)
        print(f"{label}: {len(roots)} distinct checkout locations in transcripts, "
              f"{here} still on disk", file=sys.stderr)
    print(f"{'repo':16s} {'kind':7s} {'ops':>8s} {'ops/day':>8s} {'MB':>9s} {'MB/day':>8s}", file=sys.stderr)
    for (repo, kind), t in sorted(tot.items()):
        print(f"{repo:16s} {kind:7s} {t['ops']:8d} {t['ops'] / max(span, 1):8.1f} "
              f"{t['bytes'] / 1e6:9.2f} {t['bytes'] / 1e6 / max(span, 1):8.3f}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
