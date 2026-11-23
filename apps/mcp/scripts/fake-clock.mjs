// The clock of a local stack started with `pnpm stack up --stripe` (apps/mcp/scripts/stack.ts).
// Loaded with `node --import` into web and the worker only by that command: it shifts `Date`
// by the number of milliseconds in the file named by SHOKO_FAKE_CLOCK_FILE, so the apps can
// follow a Stripe test clock (scripts/e2e-stripe-test.sh moves both). An empty or missing
// file is no shift. It does nothing without the variable and refuses production.
import { readFileSync, statSync } from "node:fs";

const file = process.env.SHOKO_FAKE_CLOCK_FILE;
if (file && process.env.NODE_ENV === "production") {
  throw new Error("fake-clock.mjs is for a local stack; it never runs with NODE_ENV=production.");
}

if (file && !globalThis.__shokoFakeClock) {
  const RealDate = globalThis.Date;
  /** How often the file is looked at, in real milliseconds (FAKE_CLOCK_POLL_MS in stack.ts). */
  const POLL_MS = 20;
  let offset = 0;
  let mtime = -1;
  let checked = -Infinity;
  const shift = () => {
    const now = performance.now();
    if (now - checked >= POLL_MS) {
      checked = now;
      try {
        const m = statSync(file).mtimeMs;
        if (m !== mtime) {
          mtime = m;
          offset = Number(readFileSync(file, "utf8").trim()) || 0;
        }
      } catch {
        offset = 0;
        mtime = -1;
      }
    }
    return offset;
  };

  // Real Date objects come out, and the prototype is shared, so `instanceof Date` holds for
  // dates made here and for those Node makes itself.
  function FakeDate(...args) {
    if (!new.target) return new RealDate(RealDate.now() + shift()).toString();
    return args.length ? new RealDate(...args) : new RealDate(RealDate.now() + shift());
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = () => RealDate.now() + shift();
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  globalThis.Date = FakeDate;
  globalThis.__shokoFakeClock = { file };
}
