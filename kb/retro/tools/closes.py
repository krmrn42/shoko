#!/usr/bin/env python3
"""Merged PRs whose GitHub closing references hold an issue not named on a line of the PR's body
that starts with `Closes #<n>` (or `Fixes`, `Resolves`), since a date. The measure of R-027.

    python3 -I kb/retro/tools/closes.py <YYYY-MM-DD>

Prints one line per such PR and the count out of the merged PRs that close anything. Reads only.
"""
import json
import re
import subprocess
import sys

LINE = re.compile(r"^\s*(close[sd]?|fix(e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)", re.I | re.M)


def main() -> int:
    if len(sys.argv) != 2 or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", sys.argv[1]):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    since = sys.argv[1]
    out = subprocess.run(
        ["gh", "pr", "list", "-R", "krmrn42/shoko", "--state", "merged", "--limit", "500",
         "--search", f"merged:>={since}", "--json", "number,mergedAt,body,closingIssuesReferences"],
        capture_output=True, text=True, check=True).stdout
    bad = total = 0
    for p in sorted(json.loads(out), key=lambda x: x["mergedAt"]):
        refs = {i["number"] for i in p["closingIssuesReferences"]}
        if not refs:
            continue
        total += 1
        named = {int(m.group(3)) for m in LINE.finditer(p["body"] or "")}
        extra = sorted(refs - named)
        if extra:
            bad += 1
            print(f"#{p['number']} merged {p['mergedAt']} closes {sorted(refs)}; not on a Closes line: {extra}")
    print(f"{bad} of {total} merged PRs with closing references since {since}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
