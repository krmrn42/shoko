/**
 * Issue #350: what a paid (metered, D5) organization makes Shoko embed in a billing period is
 * bounded, with the switches production runs (`VOLUME_SWITCHES`, no override), through the
 * real engine, real Postgres and the real limits (@shoko/billing), a fake source and the
 * in-memory index.
 *
 * The property (the owner's decision on #350, rule A): after its first import, a paid
 * organization's embedded bytes in a billing period never pass its updates limit, the larger
 * of 1 GB and the most text it stored in the period; what is embedded is what is counted; at
 * the limit the changed documents keep their indexed version and the library says so with the
 * numbers; the next period has its own limit.
 *
 * The shape is the reviewer's PoC D on #350: one library whose every document changes at every
 * sync. A sync through the engine costs tens of milliseconds, so CI runs a whole period hourly
 * and every 5 minutes for a day either side of the period's end; `SHOKO_VOLUME_WHOLE_PERIOD=1`
 * runs a whole period every 5 minutes too (8,916 syncs).
 *
 * `Date` is faked, so the engine, @shoko/billing and the counters see the same instant.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadVolumeLimits, TEAM_VOLUME_BYTES, VOLUME_SWITCHES } from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { MemoryLibraryIndex } from "../src/memory-index";
import { FREE_PERSON_PAUSED, runSyncSlice } from "../src/sync/engine";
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

const GB = 1_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The subscription's period, as Stripe sets it; the next one starts at its end. */
const START = Date.parse("2026-11-05T09:30:00Z");
const END = Date.parse("2026-12-05T09:30:00Z");
const NEXT_END = Date.parse("2027-01-05T09:30:00Z");

// 20 documents of 250 KB: 5 MB, so 1 GB of updates is 200 rewrites of the whole library.
const DOCS = 20;
const SIZE = 250_000;
const LIBRARY = DOCS * SIZE;

describe("what production runs (#350)", () => {
  it("the paid plan's updates limit is enforced, by rule A; Free's is counted only (#381)", () => {
    expect(VOLUME_SWITCHES).toEqual({
      freeUpdatesEnforced: false,
      meteredUpdatesEnforced: true,
      meteredUpdatesRule: "larger-of-1gb-and-stored",
    });
  });

  it("the free plan's daily pause no longer says paid plans have no limit", () => {
    expect(FREE_PERSON_PAUSED).not.toMatch(/Paid plans have no daily limit\.$/);
    expect(FREE_PERSON_PAUSED).toMatch(
      /Paid plans have no daily limit; each billing period they may update the larger of 1 GB and the most text they stored in it\.$/,
    );
  });
});

async function paidOrg() {
  const org = await makeOrg(db);
  await db.insert(schema.subscriptions).values({
    organizationId: org,
    plan: "paid",
    state: "active",
    currentPeriodStart: new Date(START),
    currentPeriodEnd: new Date(END),
  });
  return org;
}

/** What the webhook does at renewal: the subscription's period moves on. */
async function renew(org: string) {
  await db
    .update(schema.subscriptions)
    .set({ currentPeriodStart: new Date(END), currentPeriodEnd: new Date(NEXT_END) })
    .where(eq(schema.subscriptions.organizationId, org));
}

const library = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

const usedAt = async (org: string, at: number) =>
  (await loadVolumeLimits(db, org, new Date(at))).updates.usedBytes;

/** One sync, every slice of it. */
async function drain(deps: ReturnType<typeof engineDeps>, req: Parameters<typeof runSyncSlice>[1]) {
  let o = await runSyncSlice(deps, req);
  while (o.outcome === "continued") o = await runSyncSlice(deps, deps.jobs.shift()!);
  return o;
}

/**
 * A paid organization's library, rewritten whole at every sync from `from` to `to`, every
 * `every`, with the subscription renewed at `END`. `otherStored`: bytes another library of the
 * organization stores (rule A: the limit rises with them). Returns the bytes embedded in each
 * period after the first import, the most a period reached at any write, and the counts.
 */
async function rewritten(opts: {
  from: number;
  to: number;
  every: number;
  otherStored?: number;
  /** When the renewal webhook lands (default: at the period's end). */
  renewAt?: number;
  /** Called before each sync with the organization, e.g. to read its limits. */
  probe?: (org: string, t: number) => Promise<void>;
}) {
  vi.useFakeTimers({ toFake: ["Date"], now: opts.from - HOUR });
  const org = await paidOrg();
  if (opts.otherStored) {
    await makeLibrary(db, org, { status: "ready", storedBytes: opts.otherStored });
  }
  const source = new FakeSource();
  source.pageSize = DOCS;
  let version = 0;
  const rewrite = () => {
    version++;
    const tail = String(version).padStart(8, "0");
    for (let i = 0; i < DOCS; i++) {
      source.put(`doc-${i}`, "x".repeat(SIZE - tail.length) + tail, `v${version}`);
    }
  };
  rewrite();

  const index = new MemoryLibraryIndex();
  const upsert = index.upsertDocuments.bind(index);
  const period = () => (Date.now() < END ? "first" : "next");
  const embedded = { first: 0, next: 0 };
  const peak = { first: 0, next: 0 };
  let counting = false;
  index.upsertDocuments = async (id, docs, options) => {
    if (counting) {
      const p = period();
      embedded[p] += docs.reduce((s, d) => s + Buffer.byteLength(d.content), 0);
      peak[p] = Math.max(peak[p], embedded[p]);
    }
    return upsert(id, docs, options);
  };

  // Production's switches: nothing passed for `volumeSwitches`.
  const lib = await makeLibrary(db, org, { status: "pending" });
  const deps = engineDeps(db, source, { index });
  const run = (trigger: "initial" | "scheduled") =>
    drain(deps, { organizationId: org, libraryId: lib.id, trigger });
  expect((await run("initial")).outcome).toBe("succeeded");
  expect(await usedAt(org, Date.now())).toBe(0); // the first import is not an update
  counting = true;

  let syncs = 0;
  let renewed = false;
  let firstUsed: number | null = null;
  const renewAt = opts.renewAt ?? END;
  for (let t = opts.from; t < opts.to; t += opts.every) {
    vi.setSystemTime(t);
    if (!renewed && t >= renewAt) {
      // The first period's count, read while its subscription period is still the current one.
      if (renewAt === END) firstUsed = await usedAt(org, END - 1);
      await renew(org);
      renewed = true;
    }
    await opts.probe?.(org, t);
    rewrite();
    expect((await run("scheduled")).outcome).toBe("succeeded");
    syncs++;
  }
  return {
    org,
    syncs,
    embedded,
    peak,
    firstUsed: firstUsed ?? (await usedAt(org, END - 1)),
    nextUsed: renewed ? await usedAt(org, opts.to - 1) : 0,
    lib: await library(lib.id),
    latest: index.documents(lib.id)[0]!.content.slice(-8),
    version,
  };
}

/** The bound held in the first period, and the limit was used up. */
function boundedAt(o: Awaited<ReturnType<typeof rewritten>>, limit: number) {
  expect(o.peak.first).toBeLessThanOrEqual(limit); // at every write
  expect(o.embedded.first).toBe(o.firstUsed); // what is counted is what was embedded
  expect(o.embedded.first).toBeGreaterThan(limit - LIBRARY); // and the limit was used
}

describe("a paid library rewritten at every sync (#350, PoC D), production switches", () => {
  it("hourly for the whole period and two days into the next: never past 1 GB a period", async () => {
    const o = await rewritten({ from: START + HOUR, to: END + 2 * DAY, every: HOUR });
    expect(o.syncs).toBe(30 * 24 + 2 * 24 - 1);
    boundedAt(o, TEAM_VOLUME_BYTES);
    // Without the bound: every rewrite embedded, 3.6 GB in the period.
    expect(o.syncs * LIBRARY).toBeGreaterThan(3 * GB);
    // The next period has its own limit: 48 rewrites fit, all embedded, the newest searchable.
    expect(o.embedded.next).toBe(48 * LIBRARY);
    expect(o.nextUsed).toBe(o.embedded.next);
    expect(o.lib).toMatchObject({ status: "ready", lastError: null });
    expect(o.latest).toBe(String(o.version).padStart(8, "0"));
  }, 600_000);

  it("hourly, at the limit: the library says what was held back, with the numbers", async () => {
    const o = await rewritten({ from: START + HOUR, to: START + 12 * DAY, every: HOUR });
    boundedAt(o, TEAM_VOLUME_BYTES);
    expect(o.lib.status).toBe("limit_reached");
    expect(o.lib.lastError).toBe(
      "The updates limit held back 20 documents: your paid plan's updates are used up, " +
        "1 GB of 1 GB so far this billing period. The limit is the larger of 1 GB and the most " +
        "text your organization stored this billing period. Updates are changed documents, and " +
        "new text that replaces text deleted this billing period, such as renamed or moved files " +
        "or a library deleted and added back. Of the documents held back, changed ones stay " +
        "searchable as they were; the others are not searchable yet. Deletions are applied. The " +
        "documents held back go in by themselves within a day after the limit resets on " +
        "5 December 2026, or sooner once the limit rises with the text your organization stores.",
    );
    // Held documents keep their indexed version: the last one that fit, not the newest.
    expect(Number(o.latest)).toBeLessThan(o.version);
  }, 600_000);

  it("every 5 minutes for a day either side of the period's end: each period within 1 GB", async () => {
    const o = await rewritten({ from: END - DAY, to: END + DAY, every: 5 * MINUTE });
    expect(o.syncs).toBe(2 * 24 * 12);
    // 288 rewrites of 5 MB a day is 1.44 GB: each period reaches its limit within the day.
    boundedAt(o, TEAM_VOLUME_BYTES);
    expect(o.peak.next).toBeLessThanOrEqual(TEAM_VOLUME_BYTES);
    expect(o.embedded.next).toBe(o.nextUsed);
    expect(o.embedded.next).toBeGreaterThan(TEAM_VOLUME_BYTES - LIBRARY);
    expect(o.lib.status).toBe("limit_reached");
  }, 600_000);

  it("the renewal webhook a day late: the gap counts in the new period, never a second limit", async () => {
    // Review of #417, L1: the period no longer falls back to the calendar month in the gap.
    const resets: number[] = [];
    const o = await rewritten({
      from: END,
      to: END + 2 * DAY,
      every: 5 * MINUTE,
      renewAt: END + DAY,
      probe: async (org, t) => {
        if (t === END + HOUR || t === END + DAY + HOUR) {
          resets.push((await loadVolumeLimits(db, org, new Date(t))).updates.period.end.getTime());
        }
      },
    });
    // 576 rewrites of 5 MB could be 2.88 GB; the period's limit is 1 GB, gap included.
    expect(o.peak.next).toBeLessThanOrEqual(TEAM_VOLUME_BYTES);
    expect(o.embedded.next).toBe(o.nextUsed);
    expect(o.embedded.next).toBeGreaterThan(TEAM_VOLUME_BYTES - LIBRARY);
    // In the gap the reset day is estimated from the last period's length (30 days); once the
    // webhook lands it is the subscription's.
    expect(resets).toEqual([END + (END - START), NEXT_END]);
  }, 600_000);

  it.runIf(process.env.SHOKO_VOLUME_WHOLE_PERIOD === "1")(
    "every 5 minutes for the whole period and a day into the next: never past 1 GB a period",
    async () => {
      const o = await rewritten({ from: START + HOUR, to: END + DAY, every: 5 * MINUTE });
      expect(o.syncs).toBe((30 * 24 + 23) * 12);
      boundedAt(o, TEAM_VOLUME_BYTES);
      expect(o.peak.next).toBeLessThanOrEqual(TEAM_VOLUME_BYTES);
      expect(o.embedded.next).toBe(o.nextUsed);
      expect(o.embedded.next).toBeGreaterThan(TEAM_VOLUME_BYTES - LIBRARY);
      expect(o.lib.status).toBe("limit_reached");
    },
    3_600_000,
  );

  it("an organization storing 1.5 GB may update 1.5 GB a period, and no more (rule A)", async () => {
    const other = 1.5 * GB;
    const o = await rewritten({ from: START + HOUR, to: END, every: HOUR, otherStored: other });
    // The most it stored in the period: the other library and this one.
    boundedAt(o, other + LIBRARY);
    expect(o.embedded.first).toBeGreaterThan(TEAM_VOLUME_BYTES);
    expect(o.lib.status).toBe("limit_reached");
    expect(o.lib.lastError).toMatch(/updates are used up, 1\.5\d* GB of 1\.5\d* GB so far/);
  }, 600_000);
});
