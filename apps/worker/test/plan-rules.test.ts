/**
 * The plan-state x sync-behaviour table in kb/dev-guide.md ("What a sync may do"), one row
 * per plan state, each run as a full sync and as a delta. Real Postgres, the real engine and
 * limits (@shoko/billing), a fake source and the in-memory index.
 *
 * Every row starts from the same indexed library (a, b, c) and the same source change:
 * b deleted, a shrunk, c grown, d new. What the run may do with that change is the row.
 *
 * The clock is the test's: every scenario starts at a fixed instant (mid-month unless a row
 * says otherwise), because periods and grace depend on the date. `Date` itself is faked, not
 * only the engine's `now`, so every reader of the clock (the engine, @shoko/billing) sees
 * the same instant.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SUSPENDED_MESSAGE, TEAM_VOLUME_BYTES } from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { FREE_BUDGET_PAUSED, runSyncSlice } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary, makeOrg } from "./support";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
afterAll(async () => close());
beforeEach(async () => truncateAll());
afterEach(() => {
  vi.useRealTimers();
});

const DAY = 24 * 60 * 60_000;
/** Where every scenario starts unless a row names another instant: mid-month. */
const MID_MONTH = Date.parse("2026-11-10T12:00:00Z");
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

type Kind = "full" | "delta";
type PlanState =
  | "free"
  | "free-at-allowance"
  | "free-library-over-count"
  | "free-daily-budget-used"
  | "cancelled"
  | "paid"
  | "paid-team-text-full"
  | "paid-payment-failed-in-grace"
  | "paid-payment-failed-past-grace";

interface Outcome {
  kind: string | null;
  status: string;
  lastError: string | null;
  paths: string[];
  budgetCalls: number;
  nextSyncAt: Date | null;
  /** The instant of the run under test. */
  ranAt: number;
}

interface ScenarioOptions {
  /** The instant the scenario starts (the run under test is an hour or a day later). */
  start?: number;
}

async function subscription(
  org: string,
  values: Partial<typeof schema.subscriptions.$inferInsert>,
) {
  await db.insert(schema.subscriptions).values({ organizationId: org, ...values });
}

/** Set up the state, run the change as `kind`, report what happened. */
async function scenario(
  state: PlanState,
  kind: Kind,
  { start = MID_MONTH }: ScenarioOptions = {},
): Promise<Outcome> {
  vi.useFakeTimers({ toFake: ["Date"], now: start });
  const org = await makeOrg(db);
  const paidLike = state.startsWith("paid");
  const lib = await makeLibrary(db, org, {
    status: "pending",
    syncFrequency: paidLike ? "hourly" : "daily",
    createdAt: new Date(start - 10 * DAY),
  });
  const source = new FakeSource();
  source.put("a", A);
  source.put("b", B);
  source.put("c", C);
  let t = start;
  let budgetCalls = 0;
  let budgetAllowed = true;
  const deps = engineDeps(db, source, {
    reserveFreeEmbedBytes: async () => {
      budgetCalls++;
      return { allowed: budgetAllowed, resumeAt: new Date(t + 3 * 60 * 60_000) };
    },
  });
  const req = {
    organizationId: org,
    libraryId: lib.id,
    trigger: "scheduled" as const,
  };

  // 1. Indexed with room to spare, on the free plan.
  expect((await runSyncSlice(deps, { ...req, trigger: "initial" })).outcome).toBe("succeeded");
  budgetCalls = 0;

  // 2. The plan state.
  const filler = (storedBytes: number, extra: Partial<typeof schema.libraries.$inferInsert> = {}) =>
    makeLibrary(db, org, { status: "ready", storedBytes, ...extra });
  const [{ stored } = { stored: 0 }] = await db
    .select({ stored: schema.libraries.storedBytes })
    .from(schema.libraries)
    .where(eq(schema.libraries.id, lib.id))
    .then((r) => r.map((x) => ({ stored: x.stored })));
  const now = start;
  switch (state) {
    case "free":
      break;
    case "free-at-allowance":
      // Another library fills the 100 MB exactly: nothing may grow.
      await filler(100_000_000 - stored, { createdAt: new Date(now - 20 * DAY) });
      break;
    case "free-library-over-count":
      for (let i = 0; i < 3; i++) await filler(1, { createdAt: new Date(now - (20 + i) * DAY) });
      break;
    case "free-daily-budget-used":
      budgetAllowed = false;
      break;
    case "cancelled":
      await subscription(org, { plan: "free", state: "canceled" });
      break;
    case "paid":
      await subscription(org, { plan: "paid", state: "active" });
      break;
    case "paid-team-text-full":
      await subscription(org, { plan: "paid", state: "active" });
      // Another library fills Team's 1 GB exactly: nothing may grow (D33).
      await filler(TEAM_VOLUME_BYTES - stored, { createdAt: new Date(now - 20 * DAY) });
      break;
    case "paid-payment-failed-in-grace":
      await subscription(org, {
        plan: "paid",
        state: "past_due",
        pastDueSince: new Date(now - 2 * DAY),
      });
      break;
    case "paid-payment-failed-past-grace":
      await subscription(org, {
        plan: "paid",
        state: "past_due",
        pastDueSince: new Date(now - 8 * DAY),
      });
      break;
  }

  // 3. The source changes; the next run is a delta an hour later, or full a day later.
  source.docs.delete("b");
  source.put("a", "a".repeat(10), "v2");
  source.put("c", "c".repeat(80), "v2");
  source.put("d", "d".repeat(40));
  t += kind === "delta" ? 60 * 60_000 : DAY + 60_000;
  vi.setSystemTime(t);
  const result = await runSyncSlice(deps, req);

  const [l] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
  const runs = await db
    .select({ kind: schema.syncRuns.kind, createdAt: schema.syncRuns.createdAt })
    .from(schema.syncRuns)
    .where(eq(schema.syncRuns.libraryId, lib.id));
  const last = runs.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime()).at(-1);
  const paths = deps.index
    .documents(lib.id)
    .map((d) => `${d.path}:${d.content.length}`)
    .sort();
  expect(["succeeded", "failed"]).toContain(result.outcome);
  return {
    kind: runs.length > 1 ? (last?.kind ?? null) : null,
    status: l!.status,
    lastError: l!.lastError,
    paths,
    budgetCalls,
    nextSyncAt: l!.nextSyncAt,
    ranAt: t,
  };
}

const EVERYTHING = ["a.md:10", "c.md:80", "d.md:40"];
const UNCHANGED = ["a.md:40", "b.md:40", "c.md:40"];
/** At a cap: b deleted and a shrunk, but c keeps its old version and d is not added. */
const CAPPED = ["a.md:10", "c.md:40"];

describe.each(["full", "delta"] as const)("plan state x %s sync", (kind) => {
  it("free, within the allowance: everything is applied, ready", async () => {
    const o = await scenario("free", kind);
    expect(o).toMatchObject({ kind, status: "ready", lastError: null, paths: EVERYTHING });
    expect(o.budgetCalls).toBeGreaterThan(0); // free embedding counts against the daily budget
  });

  it("free, allowance full: deletions and changes that fit only, limit_reached", async () => {
    const o = await scenario("free-at-allowance", kind);
    if (kind === "full") {
      // Deletions come at the end of a full sync, so b's room is not free yet.
      expect(o).toMatchObject({ kind, status: "limit_reached", paths: CAPPED });
      expect(o.lastError).toMatch(/did not add 2 new or grown documents/);
    } else {
      // A delta applies reported deletions first: b's and a's room lets c grow, d still
      // does not fit.
      expect(o).toMatchObject({ kind, status: "limit_reached", paths: ["a.md:10", "c.md:80"] });
      expect(o.lastError).toMatch(/did not add 1 new or grown document\b/);
    }
  });

  it("free, fourth library of the allowance: does not sync at all", async () => {
    const o = await scenario("free-library-over-count", kind);
    expect(o).toMatchObject({ status: "error", paths: UNCHANGED });
    expect(o.lastError).toMatch(/includes 3 libraries/);
  });

  it("free, daily free embedding budget used: pauses until it renews, index untouched", async () => {
    const o = await scenario("free-daily-budget-used", kind);
    expect(o.status).toBe("error");
    expect(o.lastError).toBe(FREE_BUDGET_PAUSED);
    expect(o.budgetCalls).toBe(1);
    // Nothing new is embedded; a delta has already applied the reported deletion.
    expect(o.paths).toEqual(kind === "delta" ? ["a.md:40", "c.md:40"] : UNCHANGED);
    expect(o.nextSyncAt!.getTime()).toBeGreaterThan(o.ranAt + 60 * 60_000);
  });

  it("cancelled (back on free): behaves as free", async () => {
    const o = await scenario("cancelled", kind);
    expect(o).toMatchObject({ kind, status: "ready", paths: EVERYTHING });
  });

  it("paid: everything is applied, no free budget involved", async () => {
    const o = await scenario("paid", kind);
    expect(o).toMatchObject({ kind, status: "ready", paths: EVERYTHING, budgetCalls: 0 });
  });

  it.each([
    ["mid-month", MID_MONTH],
    ["the last day of a month", Date.parse("2026-11-30T12:00:00Z")],
    ["the first day of a month", Date.parse("2026-12-01T00:30:00Z")],
  ])(
    "paid (Team), 1 GB of text full, %s: like the free cap, with Team's message",
    async (_, start) => {
      const o = await scenario("paid-team-text-full", kind, { start });
      expect(o.budgetCalls).toBe(0);
      if (kind === "full") {
        expect(o).toMatchObject({ kind, status: "limit_reached", paths: CAPPED });
        expect(o.lastError).toMatch(
          /^The Team plan's 1 GB of indexed text is full for your organization, so this sync did not add 2 new or grown documents\./,
        );
      } else {
        expect(o).toMatchObject({ kind, status: "limit_reached", paths: ["a.md:10", "c.md:80"] });
        expect(o.lastError).toMatch(/did not add 1 new or grown document\b/);
      }
    },
  );

  it("paid, payment failed within the 7-day grace: everything is applied", async () => {
    const o = await scenario("paid-payment-failed-in-grace", kind);
    expect(o).toMatchObject({ kind, status: "ready", paths: EVERYTHING });
  });

  it("paid, payment failed past the grace: does not sync, index untouched", async () => {
    const o = await scenario("paid-payment-failed-past-grace", kind);
    expect(o).toMatchObject({ status: "error", lastError: SUSPENDED_MESSAGE, paths: UNCHANGED });
  });
});
