#!/usr/bin/env python3
"""Measure what Shoko would store and re-index for one or more git repositories.

Applies Shoko's GitHub connector rules (packages/connectors/src/ignore.ts, MAX_FILE_BYTES)
to each commit on the default branch, and reports:

  - stored bytes: indexable text at HEAD, and at the end of every month in history;
  - indexed bytes per sync window (daily, hourly, every 5 minutes):
      whole  - every changed document re-embedded in full (Shoko today, #350);
      chunks - only chunks whose text changed (#350 option C), approximated with a
               paragraph chunker close to packages/search/src/chunking.ts.

Output is counts only (no paths, no content). Usage:

  repo_churn.py [--since 2026-06-01] [--json out.json] REPO_DIR [REPO_DIR ...]
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import hashlib
import json
import subprocess
import sys

MAX_FILE_BYTES = 1_000_000
IGNORED_DIRS = set(
    ".git .hg .svn .idea node_modules bower_components jspm_packages vendor Pods Carthage .yarn "
    ".pnpm-store .venv venv site-packages __pycache__ .tox .bundle elm-stuff .terraform dist build "
    "out target .next .nuxt .svelte-kit .turbo .parcel-cache .cache .gradle coverage .nyc_output obj "
    "DerivedData __snapshots__".split()
)
IGNORED_FILES = set(
    "package-lock.json npm-shrinkwrap.json yarn.lock pnpm-lock.yaml bun.lockb bun.lock deno.lock "
    "Cargo.lock Gemfile.lock Pipfile.lock poetry.lock uv.lock pdm.lock composer.lock go.sum flake.lock "
    "mix.lock Podfile.lock Package.resolved packages.lock.json gradle.lockfile pubspec.lock .DS_Store".split()
)
IGNORED_SUFFIXES = (".min.js", ".min.mjs", ".min.css", ".bundle.js", ".chunk.js", ".map", ".snap",
                    ".pb.go", "_pb2.py", ".designer.cs")
BINARY_EXT = set((
    "png jpg jpeg gif bmp ico icns webp avif tif tiff psd ai eps heic svgz mp3 wav ogg flac aac m4a "
    "opus mid midi mp4 m4v mov avi mkv webm wmv flv zip gz tgz bz2 xz zst 7z rar tar jar war ear apk "
    "ipa dmg iso deb rpm whl egg nupkg exe dll so dylib a lib o obj class pyc pyo pyd wasm bin dat node "
    "pdf doc docx xls xlsx ppt pptx odt ods odp key numbers pages ttf otf woff woff2 eot db sqlite "
    "sqlite3 mdb parquet avro orc feather npy npz pkl pickle h5 hdf5 onnx pt pth ckpt safetensors "
    "tflite glb gltf fbx blend stl 3ds dae usdz keystore jks p12 pfx der").split())
SOFT, HARD = 1200, 2000
WINDOWS = {"daily": 86400, "hourly": 3600, "live": 300}


def skip_by_path(path: str) -> bool:
    parts = path.split("/")
    name = parts[-1]
    if any(p in IGNORED_DIRS for p in parts[:-1]) or name in IGNORED_FILES:
        return True
    low = name.lower()
    if low.endswith(IGNORED_SUFFIXES):
        return True
    dot = low.rfind(".")
    return dot > 0 and low[dot + 1:] in BINARY_EXT


def decode(path: str, data: bytes) -> str | None:
    if len(data) > MAX_FILE_BYTES or b"\0" in data[:8000]:
        return None
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return None
    if text.startswith("version https://git-lfs.github.com/spec/v1") and len(data) < 1024:
        return None
    if path.lower().endswith((".js", ".mjs", ".cjs", ".css")) and len(text) >= 2000:
        if len(text) / (text.count("\n") + 1) > 300:
            return None
    return text


def chunks(text: str) -> list[str]:
    """Paragraph chunker close to Shoko's: break after SOFT chars at a blank line or heading."""
    out, cur = [], []
    size = 0
    for line in text.splitlines(keepends=True):
        boundary = line.strip() == "" or line.startswith("#")
        if cur and ((size >= SOFT and boundary) or size + len(line) > HARD):
            out.append("".join(cur))
            cur, size = [], 0
        while len(line) > HARD:
            out.append(line[:HARD])
            line = line[HARD:]
        cur.append(line)
        size += len(line)
    if cur:
        out.append("".join(cur))
    return out


def embed_bytes(path: str, parts: list[str]) -> int:
    """Bytes sent to the embedder: header (path) + up to 200 chars of overlap + chunk."""
    head = len(path.encode()) + 2
    return sum(head + len(c.encode()) + (200 if i else 0) for i, c in enumerate(parts))


class Repo:
    def __init__(self, path: str):
        self.path = path
        self.cat = subprocess.Popen(["git", "-C", path, "cat-file", "--batch"],
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.cache: dict[str, str | None] = {}

    def git(self, *args: str) -> str:
        return subprocess.run(["git", "-C", self.path, *args], check=True,
                              capture_output=True, text=True).stdout

    def blob_text(self, sha: str, path: str) -> str | None:
        if sha in self.cache:
            return self.cache[sha]
        self.cat.stdin.write(sha.encode() + b"\n")
        self.cat.stdin.flush()
        header = self.cat.stdout.readline().split()
        size = int(header[2])
        data = self.cat.stdout.read(size)
        self.cat.stdout.read(1)
        text = decode(path, data)
        self.cache[sha] = text
        return text

    def tree(self, commit: str) -> dict[str, str]:
        files = {}
        for line in self.git("ls-tree", "-r", "-z", "--full-tree", commit).split("\0"):
            if not line:
                continue
            meta, path = line.split("\t", 1)
            mode, kind, sha = meta.split()
            if kind == "blob" and mode != "120000" and not skip_by_path(path):
                files[path] = sha
        return files


def measure(repo_dir: str, since: str | None) -> dict:
    repo = Repo(repo_dir)
    log = repo.git("log", "--first-parent", "--reverse", "--format=%H %ct %P",
                   *([f"--since={since}"] if since else []), "HEAD").split("\n")
    commits = [(c.split()[0], int(c.split()[1]), (c.split()[2:] or [None])[0]) for c in log if c]
    first = commits[0][0]
    parent = repo.git("rev-list", "--max-count=1", "--skip=1", first).strip() if since else ""
    state = repo.tree(parent) if parent else {}

    def stored(files: dict[str, str]) -> tuple[int, int]:
        content = emb = 0
        for p, sha in files.items():
            t = repo.blob_text(sha, p)
            if t is not None:
                content += len(t.encode())
                emb += embed_bytes(p, chunks(t))
        return content, emb

    # per window: {bucket: {path: (old_sha_at_bucket_start, new_sha)}}
    pending = {w: {} for w in WINDOWS}
    bucket_of = {w: None for w in WINDOWS}
    totals = {w: collections.Counter() for w in WINDOWS}
    per_day = {}
    monthly_stored = {}

    def flush(w: str):
        for path, (old, new) in pending[w].items():
            if old == new:
                continue
            nt = repo.blob_text(new, path) if new else None
            if nt is None:
                continue
            new_chunks = chunks(nt)
            ot = repo.blob_text(old, path) if old else None
            old_set = {hashlib.sha1(c.encode()).digest() for c in chunks(ot)} if ot else set()
            changed = [c for c in new_chunks if hashlib.sha1(c.encode()).digest() not in old_set]
            totals[w]["whole_content"] += len(nt.encode())
            totals[w]["whole_embed"] += embed_bytes(path, new_chunks)
            totals[w]["chunk_content"] += sum(len(c.encode()) for c in changed)
            totals[w]["chunk_embed"] += embed_bytes(path, changed) if changed else 0
            totals[w]["docs"] += 1
            if w == "daily":
                d = per_day.setdefault(bucket_of[w], [0, 0, 0])
                d[0] += len(nt.encode())
                d[1] += sum(len(c.encode()) for c in changed)
                d[2] += 1
        pending[w] = {}

    for sha, ts, first_parent in commits:
        diff = (repo.git("diff-tree", "-r", "-z", "--no-renames", first_parent, sha) if first_parent
                else repo.git("diff-tree", "-r", "-z", "--no-commit-id", "--no-renames", "--root", sha))
        fields = diff.split("\0")
        changes = []
        i = 0
        while i < len(fields) - 1:
            meta = fields[i].split()
            if not meta:
                i += 1
                continue
            path = fields[i + 1]
            i += 2
            old_sha, new_sha, status = meta[2], meta[3], meta[4]
            if skip_by_path(path) or meta[1] == "120000":
                continue
            zero = "0" * 40
            changes.append((path, None if old_sha == zero else old_sha,
                            None if new_sha == zero else new_sha))
        for w, secs in WINDOWS.items():
            b = ts // secs
            if bucket_of[w] is not None and b != bucket_of[w]:
                flush(w)
            bucket_of[w] = b
            for path, old, new in changes:
                start = pending[w][path][0] if path in pending[w] else old
                pending[w][path] = (start, new)
        for path, old, new in changes:
            if new:
                state[path] = new
            else:
                state.pop(path, None)
        month = dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime("%Y-%m")
        monthly_stored[month] = dict(state)
    for w in WINDOWS:
        flush(w)

    head_content, head_embed = stored(repo.tree("HEAD"))
    months = {m: stored(files)[0] for m, files in monthly_stored.items()}
    span_days = max(1, (commits[-1][1] - commits[0][1]) / 86400)
    active_days = len(per_day)
    return {
        "repo": repo_dir.rstrip("/").split("/")[-1],
        "commits": len(commits),
        "span_days": round(span_days, 1),
        "days_with_changes": active_days,
        "stored_content_bytes": head_content,
        "stored_embed_bytes": head_embed,
        "stored_by_month_end": months,
        "indexed": {w: dict(c) for w, c in totals.items()},
        "daily_series": {dt.datetime.fromtimestamp(b * 86400, dt.timezone.utc).strftime("%Y-%m-%d"): v
                         for b, v in sorted(per_day.items())},
        "per_30d": {w: {k: round(v * 30 / span_days) for k, v in c.items()} for w, c in totals.items()},
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("repos", nargs="+")
    ap.add_argument("--since")
    ap.add_argument("--json")
    args = ap.parse_args()
    results = [measure(r, args.since) for r in args.repos]
    if args.json:
        with open(args.json, "w") as f:
            json.dump(results, f, indent=1)
    mb = lambda b: f"{b / 1e6:8.2f}"
    for r in results:
        print(f"\n{r['repo']}: {r['commits']} commits over {r['span_days']} days "
              f"({r['days_with_changes']} days with changes)")
        print(f"  stored now      MB {mb(r['stored_content_bytes'])}  (embedded incl. headers "
              f"{mb(r['stored_embed_bytes'])})")
        print("  per 30 days     whole-doc MB   changed-chunks MB   docs")
        for w in WINDOWS:
            p = r["per_30d"][w]
            print(f"    {w:7s}      {mb(p.get('whole_content', 0))}        {mb(p.get('chunk_content', 0))}"
                  f"      {p.get('docs', 0)}")
        print("  stored by month end (MB): " + ", ".join(
            f"{m} {v / 1e6:.2f}" for m, v in r["stored_by_month_end"].items()))


if __name__ == "__main__":
    sys.exit(main())
