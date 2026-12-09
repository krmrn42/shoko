/**
 * #379, criterion 2: an organization that subscribed to Team's $20 price is held at each of
 * Team's limits (D33): 1 GB of text stored, and 1 GB of updates a billing period. The
 * organization is made Team by Stripe's own events through the webhook handler (Checkout
 * completed, then each renewal's invoice paid), not by a fixture row; the sync is the real
 * engine on real Postgres, with a fake source and the in-memory index.
 *
 * #350's PoC D shape: one library whose every document changes at every sync, so after its
 * first indexing everything a sync writes is an update. Hourly for a whole billing period and
 * into the next, what the index embeds in a period never passes 1 GB, at any write.
 *
 * `Date` is faked, so the engine, @shoko/billing and the counters see the same instant.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TEAM_VOLUME_BYTES,
  VOLUME_SWITCHES,
  handleStripeEvent,
  loadVolumeLimits,
  type WebhookDeps,
} from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice, type SyncDeps } from "../src/sync/engine";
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

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const GB = TEAM_VOLUME_BYTES;
/** The first paid month, and the next one, as Stripe bills them (in advance, monthly). */
const P1 = Date.parse("2026-12-05T09:30:00Z");
const P2 = Date.parse("2027-01-05T09:30:00Z");
const P3 = Date.parse("2027-02-05T09:30:00Z");
const s = (ms: number) => Math.floor(ms / 1000);

/** A subscription as Stripe returns it: one item, Team's licensed $20 monthly price. */
function teamSubscription(organizationId: string, start: number, end: number) {
  return {
    id: "sub_team",
    object: "subscription",
    customer: "cus_team",
    status: "active",
    start_date: s(P1),
    cancel_at: null,
    cancel_at_period_end: false,
    cancellation_details: { comment: null, feedback: null, reason: null },
    ended_at: null,
    metadata: { organization_id: organizationId },
    items: {
      object: "list",
      data: [
        {
          price: {
            id: "price_team",
            product: "shoko_team",
            lookup_key: "shoko_team_monthly_v1",
            unit_amount: 2000,
            recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
          },
          quantity: 1,
          current_period_start: s(start),
          current_period_end: s(end),
        },
      ],
    },
  };
}

let events = 0;
function event(type: string, object: Record<string, unknown>) {
  return {
    id: `evt_team_${++events}`,
    object: "event",
    type,
    created: s(Date.now()),
    livemode: false,
    data: { object },
  } as never;
}

/** An organization that subscribed to Team through Checkout; `renew` is Stripe's renewal. */
async function subscribedTeam() {
  const org = await makeOrg(db);
  let current = teamSubscription(org, P1, P2);
  const deps: WebhookDeps = {
    retrieveSubscription: async () => current as never,
    cancelSubscription: async () => {},
  };
  await db
    .insert(schema.subscriptions)
    .values({ organizationId: org, stripeCustomerId: "cus_team" });
  const done = await handleStripeEvent(
    db,
    event("checkout.session.completed", {
      id: "cs_test_team",
      object: "checkout.session",
      mode: "subscription",
      status: "complete",
      client_reference_id: org,
      metadata: { organization_id: org },
      customer: "cus_team",
      subscription: "sub_team",
    }),
    deps,
  );
  expect(done.outcome).toBe("applied");
  expect((await loadVolumeLimits(db, org, new Date())).plan).toBe("team");
  const renew = async (start: number, end: number) => {
    current = teamSubscription(org, start, end);
    await handleStripeEvent(
      db,
      event("invoice.paid", {
        id: `in_team_${start}`,
        object: "invoice",
        parent: {
          type: "subscription_details",
          subscription_details: { subscription: "sub_team", metadata: {} },
        },
      }),
      deps,
    );
  };
  return { org, renew };
}

/** One sync, every slice of it. */
async function drain(deps: ReturnType<typeof engineDeps>, req: Parameters<typeof runSyncSlice>[1]) {
  let o = await runSyncSlice(deps, req);
  while (o.outcome === "continued") o = await runSyncSlice(deps, deps.jobs.shift()!);
  return o;
}

const library = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

describe("Team's updates: a library rewritten at every sync for a whole period (#350, PoC D)", () => {
  // 30 documents of 50 KB: 1.5 MB rewritten an hour, 1.116 GB in a 31-day period.
  const DOCS = 30;
  const SIZE = 50_000;

  it("hourly through the first period and into the second: never past 1 GB a period", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: P1 });
    const { org, renew } = await subscribedTeam();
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
    /** Bytes embedded per period, and the most a period reached at any write. */
    const embedded = new Map<number, number>();
    let peak = 0;
    let period = P1;
    index.upsertDocuments = async (id, docs) => {
      const total =
        (embedded.get(period) ?? 0) + docs.reduce((n, d) => n + Buffer.byteLength(d.content), 0);
      embedded.set(period, total);
      peak = Math.max(peak, total);
      return upsert(id, docs);
    };
    const lib = await makeLibrary(db, org, { status: "pending", syncFrequency: "hourly" });
    const deps = engineDeps(db, source, {
      index,
      volumeSwitches: VOLUME_SWITCHES,
    } satisfies Partial<SyncDeps>);
    const run = (trigger: "initial" | "scheduled") =>
      drain(deps, { organizationId: org, libraryId: lib.id, trigger });
    expect((await run("initial")).outcome).toBe("succeeded");
    embedded.clear(); // the first indexing is not an update
    peak = 0;

    const usedIn = async (at: number) =>
      (await loadVolumeLimits(db, org, new Date(at))).updates.usedBytes;
    let firstUsed = 0;
    let heldAt: number | null = null;
    let syncs = 0;
    for (let t = P1 + HOUR; t < P2 + 3 * DAY; t += HOUR) {
      if (period === P1 && t >= P2) {
        // Stripe renews in advance: the invoice for the second month is paid at its start.
        firstUsed = await usedIn(P2 - 1);
        vi.setSystemTime(P2);
        await renew(P2, P3);
        period = P2;
        peak = 0;
      }
      vi.setSystemTime(t);
      rewrite();
      await run("scheduled");
      syncs++;
      if (heldAt === null && (await library(lib.id)).status === "limit_reached") heldAt = t;
    }
    expect(syncs).toBe(31 * 24 + 3 * 24 - 1);

    const first = embedded.get(P1)!;
    const second = embedded.get(P2) ?? 0;
    // Held at 1 GB: never past it at any write, and the limit was used.
    expect(first).toBeLessThanOrEqual(GB);
    expect(first).toBeGreaterThan(GB - DOCS * SIZE);
    expect(heldAt).not.toBeNull();
    expect(heldAt!).toBeLessThan(P2);
    // What is counted is what was embedded.
    expect(firstUsed).toBe(first);
    // The renewal starts a new period with its own 1 GB: the rewrites go in again.
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThanOrEqual(GB);
    expect(await usedIn(P2 + 3 * DAY - 1)).toBe(second);
    expect(peak).toBeLessThanOrEqual(GB);
    const l = await library(lib.id);
    expect(l.status).toBe("ready");
    expect(index.documents(lib.id)[0]!.content.slice(-8)).toBe(String(version).padStart(8, "0"));
  }, 600_000);
});

describe("Team's text stored: 1 GB across the organization's libraries", () => {
  it("a sync adds what fits under 1 GB and says the Team plan's text is full", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: P1 + DAY });
    const { org } = await subscribedTeam();
    // Another library holds all but 100 bytes of the 1 GB.
    await makeLibrary(db, org, {
      status: "ready",
      storedBytes: GB - 100,
      createdAt: new Date(P1 - 20 * DAY),
    });
    const source = new FakeSource();
    source.put("a", "a".repeat(60));
    source.put("b", "b".repeat(60));
    const lib = await makeLibrary(db, org, { status: "pending" });
    const deps = engineDeps(db, source, { volumeSwitches: VOLUME_SWITCHES });
    expect(
      (await drain(deps, { organizationId: org, libraryId: lib.id, trigger: "initial" })).outcome,
    ).toBe("succeeded");
    const l = await library(lib.id);
    expect(l.status).toBe("limit_reached");
    expect(l.storedBytes).toBe(60);
    expect(deps.index.documents(lib.id)).toHaveLength(1);
    expect(l.lastError).toBe(
      "The Team plan's 1 GB of indexed text is full for your organization, so this sync did not add 1 new or grown document. Everything already indexed stays searchable, and deletions and changes that fit are still applied. To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams. The next sync adds what fits.",
    );
  });
});
