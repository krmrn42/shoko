// Coverage of the lines this branch changed, from the last `pnpm test:coverage` run.
//
//   pnpm coverage:changed              # against origin/main (COVERAGE_BASE overrides)
//
// Prints, per changed source file, how many of its changed executable lines the suite ran
// and which it did not. Exits 1 when changed lines in packages/* are covered below 90%
// (shoko-testing). Uncommitted and untracked changes count, so it works mid-change.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const TARGET = 90;
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const report = join(root, "coverage", "coverage-final.json");
if (!existsSync(report)) {
  console.error("No coverage report: run pnpm test:coverage first.");
  process.exit(2);
}
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1024 ** 3 });
const base = git("merge-base", process.env.COVERAGE_BASE ?? "origin/main", "HEAD").trim();

/** file -> changed line numbers; null means every line (a new, untracked file). */
const changed = new Map();
let file = null;
for (const line of git("diff", "--unified=0", "--no-color", base, "--", "apps", "packages").split(
  "\n",
)) {
  if (line.startsWith("+++ ")) {
    file = line.startsWith("+++ b/") ? line.slice(6) : null;
    if (file) changed.set(file, new Set());
  } else if (file && line.startsWith("@@")) {
    const [, start, count = "1"] = /\+(\d+)(?:,(\d+))?/.exec(line);
    for (let i = 0; i < Number(count); i++) changed.get(file).add(Number(start) + i);
  }
}
for (const untracked of git("ls-files", "--others", "--exclude-standard").split("\n")) {
  if (untracked) changed.set(untracked, null);
}

/** Runs of consecutive numbers as "3-5, 9". */
function ranges(numbers) {
  const out = [];
  for (const n of numbers) {
    const last = out.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(", ");
}

const totals = { covered: 0, lines: 0 };
for (const [path, data] of Object.entries(JSON.parse(readFileSync(report, "utf8")))) {
  const name = relative(root, path);
  if (!changed.has(name)) continue;
  const lines = changed.get(name);
  // A line is covered when every statement that starts on it ran.
  const ran = new Map();
  for (const [id, where] of Object.entries(data.statementMap)) {
    const at = where.start.line;
    if (lines && !lines.has(at)) continue;
    ran.set(at, (ran.get(at) ?? true) && data.s[id] > 0);
  }
  if (ran.size === 0) continue;
  const missed = [...ran].filter(([, ok]) => !ok).map(([at]) => at);
  missed.sort((a, b) => a - b);
  const covered = ran.size - missed.length;
  if (name.startsWith("packages/")) {
    totals.covered += covered;
    totals.lines += ran.size;
  }
  const percent = ((100 * covered) / ran.size).toFixed(0).padStart(3);
  console.log(
    `${percent}%  ${covered}/${ran.size}  ${name}${missed.length ? `  not run: ${ranges(missed)}` : ""}`,
  );
}

if (totals.lines === 0) {
  console.log("No changed executable lines in packages/*.");
} else {
  const percent = (100 * totals.covered) / totals.lines;
  console.log(
    `Changed lines in packages/*: ${percent.toFixed(1)}% (${totals.covered}/${totals.lines}), target ${TARGET}%.`,
  );
  if (percent < TARGET) process.exit(1);
}
