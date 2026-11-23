/**
 * The movable clock of `pnpm stack up --stripe` (scripts/fake-clock.mjs), loaded into a
 * child process the way the stack loads it into web and the worker.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SHIM = pathToFileURL(join(import.meta.dirname, "../scripts/fake-clock.mjs")).href;
const dir = mkdtempSync(join(tmpdir(), "shoko-clock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const DAY_MS = 86_400_000;

function run(script: string, env: Record<string, string>) {
  return spawnSync(process.execPath, ["--import", SHIM, "--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ...env },
  });
}

const REPORT = `
  const made = new Date();
  console.log(JSON.stringify({
    now: Date.now(),
    made: made.getTime(),
    isDate: made instanceof Date,
    fixed: new Date("2026-01-02T03:04:05Z").toISOString(),
    epoch: new Date(0).getTime(),
    text: typeof Date(),
    utc: Date.UTC(2026, 0, 1),
    parsed: Date.parse("2026-01-01T00:00:00Z"),
    native: (await import("node:fs")).statSync(".").mtime instanceof Date,
  }));
`;

describe("the stack's movable clock", () => {
  it("adds the file's milliseconds to the current time and to nothing else", () => {
    const file = join(dir, "forty-days");
    writeFileSync(file, String(40 * DAY_MS));
    const before = Date.now();
    const child = run(REPORT, { SHOKO_FAKE_CLOCK_FILE: file });
    const after = Date.now();
    expect(child.status).toBe(0);
    const seen = JSON.parse(child.stdout);
    expect(seen.now).toBeGreaterThanOrEqual(before + 40 * DAY_MS);
    expect(seen.now).toBeLessThanOrEqual(after + 40 * DAY_MS);
    expect(seen.made).toBeGreaterThanOrEqual(before + 40 * DAY_MS);
    expect(seen.made).toBeLessThanOrEqual(after + 40 * DAY_MS);
    expect(seen).toMatchObject({
      isDate: true,
      native: true,
      fixed: "2026-01-02T03:04:05.000Z",
      epoch: 0,
      text: "string",
      utc: Date.UTC(2026, 0, 1),
      parsed: Date.parse("2026-01-01T00:00:00Z"),
    });
  });

  it.each([
    ["an empty file", ""],
    ["a file that is not a number", "soon"],
  ])("%s is no shift", (_what, content) => {
    const file = join(dir, "none");
    writeFileSync(file, content);
    const before = Date.now();
    const seen = JSON.parse(run(REPORT, { SHOKO_FAKE_CLOCK_FILE: file }).stdout);
    expect(seen.now).toBeGreaterThanOrEqual(before);
    expect(seen.now).toBeLessThanOrEqual(Date.now());
  });

  it("a missing file is no shift", () => {
    const before = Date.now();
    const seen = JSON.parse(run(REPORT, { SHOKO_FAKE_CLOCK_FILE: join(dir, "absent") }).stdout);
    expect(seen.now).toBeGreaterThanOrEqual(before);
    expect(seen.now).toBeLessThanOrEqual(Date.now());
  });

  it("follows the file while the process runs", () => {
    const file = join(dir, "moving");
    writeFileSync(file, "0");
    // Writes a new offset, then asks the time until it has moved (the shim looks at the
    // file every 20 ms); gives up after 5 s of real time.
    const script = `
      import { writeFileSync } from "node:fs";
      const start = performance.now();
      const first = Date.now();
      writeFileSync(${JSON.stringify(file)}, String(${DAY_MS}));
      let now = Date.now();
      while (now - first < ${DAY_MS} && performance.now() - start < 5000) now = Date.now();
      console.log(JSON.stringify({ moved: now - first }));
    `;
    const child = run(script, { SHOKO_FAKE_CLOCK_FILE: file });
    expect(child.status).toBe(0);
    const { moved } = JSON.parse(child.stdout);
    expect(moved).toBeGreaterThanOrEqual(DAY_MS);
    expect(moved).toBeLessThan(DAY_MS + 5000);
  });

  it("does nothing without the variable", () => {
    const child = run(`console.log(Date.name, Date.now() <= ${Date.now() + 60_000})`, {});
    expect(child.stdout.trim()).toBe("Date true");
  });

  it("refuses to load in production", () => {
    const child = run("console.log('ran')", {
      SHOKO_FAKE_CLOCK_FILE: join(dir, "any"),
      NODE_ENV: "production",
    });
    expect(child.status).not.toBe(0);
    expect(child.stdout).not.toContain("ran");
    expect(child.stderr).toContain("never runs with NODE_ENV=production");
  });
});
