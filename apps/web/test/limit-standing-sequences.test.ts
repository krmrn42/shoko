/**
 * Issues #277 and #201: what the sync does at the spending limit, and what Billing, the banner
 * and the spending-limit email say about it, over every sequence of up to three of the events
 * that move a limit, a bill or the N7 hold.
 *
 * The invariant (`limitStanding`, `packages/billing/src/budget.ts`; D5, D32):
 *
 * 1. The limit **stops growth** only under the N7 hold: until one invoice that charged for
 *    usage is paid, and while a payment is failing. Past it, a sync indexes everything.
 * 2. Under the hold, nothing a member does takes either bill over the limit: a sync grows a
 *    library only as far as keeps both this period's projected bill and a 30-day period at
 *    today's size within the limit, and no less; a change to a more frequent sync is
 *    refused exactly when, at the new price, one of them would pass it, and so is a new
 *    every-5-minutes library, billed at its 20 MB floor even when empty (review of #345).
 *    What the hold lets a period embed, changes included, is walked on the real engine in
 *    `apps/worker/test/n7-hold.test.ts`, with the email.
 * 3. The limit is **reached** when this period's projection, or a 30-day period at today's
 *    size, leaves no room under it; content was **held back** when, under the hold, a
 *    library's last sync this period left content out at the limit in force. The
 *    organization is at its limit (the email, an error on Billing and the banner) when any
 *    holds, and Billing names which. Under the hold Billing says growth stops; past it, it
 *    never does.
 *
 * The model: "archive" (2 GB, steady, daily) and "docs", which starts at 100 MB, daily,
 * and wants 12 GB, at $50 (tier max) or $40; "docs" may be moved to hourly sync (1.6 times
 * the daily price), and empty every-5-minutes libraries may be added (each billed as 20 MB
 * at 2.4 times the daily price). A sync of "docs" adds what fits, as the engine does: all of it, or up to
 * its allowance less one 10 KB document that did not fit (`limit_reached` with the sync's
 * message). Periods are 30 days from midnight; each starts with three closed days recorded at
 * the sizes then, and "last day" records the rest up to the period's last day. The oracle
 * for the bills is the model's own arithmetic, not the code under test.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import {
  budgetStatus,
  frequencyHeldMessage,
  loadOrgLimits,
  lockStorage,
  MIN_BILLABLE_BYTES,
  paidStorageKey,
} from "@shoko/billing";
import { parseConfig } from "@shoko/config";
import { schema } from "@shoko/db";
import { billingSummary } from "../lib/dashboard/billing";
import { ActionError, ValidationError } from "../lib/dashboard/context";
import { insertLibraries, updateLibrary } from "../lib/dashboard/libraries";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
const { db, signUp, ctxFor } = h;
afterAll(() => h.t.close());
afterEach(() => vi.useRealTimers());

const DAY = 86_400_000;
const GB = 1_000_000_000;
const WANTS = 12 * GB;
/** Above the hourly 10 MB minimum, so that minimum never decides the walk. */
const START_DOCS = 100_000_000;
const LEFT_OUT = 10_000;
const PERIOD_DAYS = 30;
const HOLD_REACHED = "The monthly spending limit is reached.";
const HELD_BACK = "The monthly spending limit held back new content.";
const PROJECTION_REACHED = "The projected bill has reached the monthly spending limit.";
const NEXT_REACHED = "At today's size, the next period's bill reaches the monthly spending limit.";
const CLOSE = "Close to the monthly spending limit.";
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  STRIPE_SECRET_KEY: "sk_test_fixture",
  STRIPE_PRICE_ID: "price_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
});

const EVENTS = [
  "sync docs",
  "docs hourly",
  "add live library",
  "delete archive",
  "shrink archive",
  "lower limit",
  "raise limit",
  "next period",
  "last day",
  "pay usage invoice",
  "payment fails",
  "payment recovers",
] as const;
type Event = (typeof EVENTS)[number];

const owner = await signUp("Owner");
const orgId = owner.organizationId;
const ctx = { ...ctxFor(owner), config };
/** The first period starts at midnight; "now" is in its fourth day, or on its last. */
const FIRST_PERIOD = Date.parse("2026-12-01T00:00:00Z");

interface Model {
  period: number;
  lastDay: boolean;
  limitCents: number;
  paidInvoices: number;
  pastDue: boolean;
  /** Daily GB-days recorded for this period's closed days so far. */
  accrued: number;
  /** The limit and period of the last sync of "docs" that left content out, if its last sync did. */
  held: { limitCents: number; period: number } | null;
}

const periodStart = (m: Model) => FIRST_PERIOD + m.period * PERIOD_DAYS * DAY;
const nowOf = (m: Model) => new Date(periodStart(m) + (m.lastDay ? 29.5 : 3.5) * DAY);
/** Days still to close in the period, today included. */
const daysLeft = (m: Model) => (m.lastDay ? 1 : PERIOD_DAYS - 3);
/** What $X buys in weighted GB-days: the minimum's 30, then $5/30 each. */
const unitsFor = (cents: number) => 30 + ((cents - 500) * 30) / 500;
const hold = (m: Model) => m.paidInvoices === 0 || m.pastDue;

async function reset(): Promise<{ model: Model; docs: string; archive: string }> {
  const L = schema.libraries;
  await db.delete(L).where(eq(L.organizationId, orgId));
  await db.delete(schema.subscriptions).where(eq(schema.subscriptions.organizationId, orgId));
  await db
    .delete(schema.billingPaidInvoices)
    .where(eq(schema.billingPaidInvoices.organizationId, orgId));
  await db.delete(schema.usageDays).where(eq(schema.usageDays.organizationId, orgId));
  await db.insert(schema.subscriptions).values({
    organizationId: orgId,
    plan: "paid",
    state: "active",
    stripeCustomerId: `cus_${orgId.slice(0, 8)}`,
    stripeSubscriptionId: `sub_${orgId.slice(0, 8)}`,
    spendCeilingCents: 5_000,
    paidSince: new Date(FIRST_PERIOD),
    currentPeriodStart: new Date(FIRST_PERIOD),
    currentPeriodEnd: new Date(FIRST_PERIOD + PERIOD_DAYS * DAY),
  });
  const library = async (name: string, storedBytes: number) => {
    const [row] = await db
      .insert(L)
      .values({
        organizationId: orgId,
        name,
        sourceType: "github",
        sourceConfig: { repo: `a/${name}` },
        embeddingProvider: "fake",
        embeddingModel: "fake",
        storedBytes,
        syncFrequency: "daily",
        status: "ready",
      })
      .returning({ id: L.id });
    return row!.id;
  };
  const archive = await library("archive", 2 * GB);
  const docs = await library("docs", START_DOCS);
  const model: Model = {
    period: 0,
    lastDay: false,
    limitCents: 5_000,
    paidInvoices: 0,
    pastDue: false,
    accrued: 0,
    held: null,
  };
  await recordClosedDays(model, 0, 3);
  return { model, docs, archive };
}

/** The price of a GB at each frequency, relative to daily ($5, $8, $12). */
const WEIGHT: Record<string, number> = { daily: 1, hourly: 1.6, live: 2.4 };
/** What a library is billed as: its size, or its frequency's floor if that is more. */
const billed = (bytes: number, frequency: string) =>
  Math.max(bytes, MIN_BILLABLE_BYTES[frequency as keyof typeof MIN_BILLABLE_BYTES]);

/** Today's weighted GB-days: every live library, at its frequency (or `docsAt` for "docs"). */
async function dailyUnitsNow(docsAt?: string): Promise<number> {
  const L = schema.libraries;
  const libs = await db
    .select({ name: L.name, storedBytes: L.storedBytes, frequency: L.syncFrequency })
    .from(L)
    .where(and(eq(L.organizationId, orgId), isNull(L.deletionRequestedAt)));
  return libs.reduce((s, l) => {
    const frequency = l.name === "docs" ? (docsAt ?? l.frequency) : l.frequency;
    return s + (billed(l.storedBytes, frequency) / GB) * WEIGHT[frequency]!;
  }, 0);
}

/** Days `from` to `to` (exclusive) of the period, recorded at today's sizes. */
async function recordClosedDays(m: Model, from: number, to: number): Promise<void> {
  const daily = await dailyUnitsNow();
  for (let d = from; d < to; d++) {
    await db.insert(schema.usageDays).values({
      organizationId: orgId,
      day: new Date(periodStart(m) + d * DAY).toISOString().slice(0, 10),
      weightedGbDays: daily.toFixed(6),
    });
    m.accrued += Number(daily.toFixed(6));
  }
}

/** The oracle: this period's and a 30-day period's units, against the limit's. */
async function bills(m: Model, docsBytes?: { id: string; bytes: number }, docsAt?: string) {
  let daily = await dailyUnitsNow(docsAt);
  if (docsBytes) {
    const row = await docsRow(docsBytes.id);
    daily += ((docsBytes.bytes - row.storedBytes) / GB) * WEIGHT[row.syncFrequency]!;
  }
  const allowed = unitsFor(m.limitCents);
  const thisPeriod = m.accrued + daily * daysLeft(m);
  const next = daily * PERIOD_DAYS;
  return { thisPeriod, next, allowed };
}

async function docsRow(id: string) {
  const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
  return row!;
}

async function apply(
  event: Event,
  m: Model,
  ids: { docs: string; archive: string },
  trail: string,
): Promise<void> {
  const L = schema.libraries;
  const S = schema.subscriptions;
  const now = nowOf(m);
  switch (event) {
    case "sync docs": {
      const limits = await loadOrgLimits(db, orgId, ids.docs, now);
      // (1) The limit stops growth exactly under the hold.
      expect(limits.maxOrgBytes !== null, trail).toBe(hold(m));
      if (limits.blocked) {
        // A payment failed more than 7 days ago: nothing syncs (D18).
        await db
          .update(L)
          .set({ status: "error", lastError: limits.blocked })
          .where(eq(L.id, ids.docs));
        m.held = null;
        return;
      }
      const stored = (await docsRow(ids.docs)).storedBytes;
      const allowance =
        limits.maxOrgBytes === null ? Infinity : limits.maxOrgBytes - limits.otherLibrariesBytes;
      if (stored >= WANTS || WANTS <= allowance) {
        await db
          .update(L)
          .set({ storedBytes: WANTS, status: "ready", lastError: null, lastSyncedAt: now })
          .where(eq(L.id, ids.docs));
        m.held = null;
        if (hold(m) && WANTS > stored) {
          // (2) N7: what the hold let in keeps both bills within the limit.
          const after = await bills(m);
          expect(after.thisPeriod, trail).toBeLessThanOrEqual(after.allowed);
          expect(after.next, trail).toBeLessThanOrEqual(after.allowed);
        }
      } else {
        // Adds what fits, never removes what is indexed; one document did not fit.
        const grown = Math.max(stored, allowance - LEFT_OUT);
        await db
          .update(L)
          .set({
            storedBytes: grown,
            status: "limit_reached",
            lastError: limits.capMessage(1),
            lastSyncedAt: now,
          })
          .where(eq(L.id, ids.docs));
        m.held = { limitCents: m.limitCents, period: m.period };
        if (grown > stored) {
          // (2) N7: what the hold let in keeps both bills within the limit...
          const after = await bills(m);
          expect(after.thisPeriod, trail).toBeLessThanOrEqual(after.allowed);
          expect(after.next, trail).toBeLessThanOrEqual(after.allowed);
          // ...and a megabyte more would not have.
          const more = await bills(m, { id: ids.docs, bytes: grown + LEFT_OUT + 1_000_000 });
          expect(
            more.thisPeriod > more.allowed || more.next > more.allowed,
            `${trail}: the hold left room unused`,
          ).toBe(true);
        }
      }
      return;
    }
    case "docs hourly": {
      const from = (await docsRow(ids.docs)).syncFrequency;
      const atHourly = await bills(m, undefined, "hourly");
      const wouldPass = atHourly.thisPeriod > atHourly.allowed || atHourly.next > atHourly.allowed;
      let refused: string | null = null;
      vi.useFakeTimers({ toFake: ["Date"], now });
      try {
        await updateLibrary(ctx, ids.docs, { syncFrequency: "hourly" });
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        refused = error.fieldErrors.syncFrequency ?? null;
      } finally {
        vi.useRealTimers();
      }
      // (2) Under the hold, more often is refused exactly when a bill would pass the limit.
      const shouldRefuse = hold(m) && from === "daily" && wouldPass;
      expect(refused, trail).toBe(shouldRefuse ? frequencyHeldMessage("daily") : null);
      if (!refused && hold(m) && from === "daily") {
        const after = await bills(m);
        expect(after.thisPeriod, trail).toBeLessThanOrEqual(after.allowed);
        expect(after.next, trail).toBeLessThanOrEqual(after.allowed);
      }
      return;
    }
    case "add live library": {
      const before = await bills(m);
      const floor = (MIN_BILLABLE_BYTES.live / GB) * WEIGHT.live!;
      const wouldPass =
        before.thisPeriod + floor * daysLeft(m) > before.allowed ||
        before.next + floor * PERIOD_DAYS > before.allowed;
      const name = `live-${crypto.randomUUID().slice(0, 8)}`;
      let refused: string | null = null;
      vi.useFakeTimers({ toFake: ["Date"], now });
      try {
        await insertLibraries(ctx, {
          plan: "paid",
          frequency: "live",
          groupIds: [],
          everyone: false,
          libraries: [
            { name, sourceType: "github", sourceConfig: { repo: `a/${name}` }, credential: null },
          ],
        });
      } catch (error) {
        if (!(error instanceof ActionError)) throw error;
        refused = error.message;
      } finally {
        vi.useRealTimers();
      }
      // (2) Under the hold, an empty library's floor is growth: refused exactly when it
      // would take a bill over the limit, and then nothing is added.
      expect(refused, trail).toBe(hold(m) && wouldPass ? frequencyHeldMessage(null) : null);
      const added = await db.select({ id: L.id }).from(L).where(eq(L.name, name));
      expect(added.length, trail).toBe(refused ? 0 : 1);
      if (!refused && hold(m)) {
        const after = await bills(m);
        expect(after.thisPeriod, trail).toBeLessThanOrEqual(after.allowed);
        expect(after.next, trail).toBeLessThanOrEqual(after.allowed);
      }
      return;
    }
    case "delete archive":
      await db.update(L).set({ deletionRequestedAt: now }).where(eq(L.id, ids.archive));
      return;
    case "shrink archive":
      await db
        .update(L)
        .set({ storedBytes: 1 * GB })
        .where(eq(L.id, ids.archive));
      return;
    case "lower limit":
      m.limitCents = 4_000;
      await db.update(S).set({ spendCeilingCents: 4_000 }).where(eq(S.organizationId, orgId));
      return;
    case "raise limit":
      m.limitCents = 5_000;
      await db.update(S).set({ spendCeilingCents: 5_000 }).where(eq(S.organizationId, orgId));
      return;
    case "next period": {
      m.period += 1;
      m.lastDay = false;
      m.accrued = 0;
      await db
        .update(S)
        .set({
          currentPeriodStart: new Date(periodStart(m)),
          currentPeriodEnd: new Date(periodStart(m) + PERIOD_DAYS * DAY),
        })
        .where(eq(S.organizationId, orgId));
      await recordClosedDays(m, 0, 3);
      return;
    }
    case "last day":
      if (m.lastDay) return;
      await recordClosedDays(m, 3, PERIOD_DAYS - 1);
      m.lastDay = true;
      return;
    case "pay usage invoice":
      m.paidInvoices += 1;
      await db.insert(schema.billingPaidInvoices).values({
        stripeInvoiceId: `in_${orgId.slice(0, 8)}_${m.paidInvoices}`,
        organizationId: orgId,
        amountPaidCents: 600,
        paidAt: now,
      });
      return;
    case "payment fails":
      if (m.pastDue) return;
      m.pastDue = true;
      await db
        .update(S)
        .set({ state: "past_due", pastDueSince: now, paymentFailedAt: now })
        .where(eq(S.organizationId, orgId));
      return;
    case "payment recovers":
      m.pastDue = false;
      await db
        .update(S)
        .set({ state: "active", pastDueSince: null, paymentFailedAt: null })
        .where(eq(S.organizationId, orgId));
      return;
  }
}

/** (3) Billing, the banner and the email agree with each other and with the invariant. */
async function check(m: Model, trail: string) {
  const now = nowOf(m);
  const { thisPeriod, next, allowed } = await bills(m);
  const projectionReached = thisPeriod >= allowed;
  const nextPeriodReached = next >= allowed;
  const heldBack = hold(m) && m.held?.limitCents === m.limitCents && m.held.period === m.period;

  const summary = await billingSummary(ctx, now);
  const limitNotices = summary.notices.filter((n) => n.title.includes("spending limit"));
  const errors = limitNotices.filter((n) => n.tone === "error").map((n) => n.title);
  const status = await budgetStatus(db, orgId, now);
  const expected = hold(m)
    ? projectionReached || nextPeriodReached
      ? [HOLD_REACHED]
      : heldBack
        ? [HELD_BACK]
        : []
    : projectionReached
      ? [PROJECTION_REACHED]
      : nextPeriodReached
        ? [NEXT_REACHED]
        : [];
  expect(
    {
      errors,
      stopsGrowth: status?.stopsGrowth,
      reached: status?.reached,
      projectionReached: status?.projectionReached,
      nextPeriodReached: status?.nextPeriodReached,
      cappedLibraries: status?.cappedLibraries,
    },
    trail,
  ).toEqual({
    errors: expected,
    stopsGrowth: hold(m),
    reached: projectionReached || nextPeriodReached || heldBack,
    projectionReached,
    nextPeriodReached,
    cappedLibraries: heldBack ? 1 : 0,
  });
  expect(summary.limitStopsGrowth, trail).toBe(hold(m));
  // One limit notice at most: "Close to" never stands beside an error about the limit.
  expect(limitNotices.length, trail).toBeLessThanOrEqual(1);
  if (errors.length) expect(errors, trail).not.toContain(CLOSE);
  // What a held-back-only notice claims is about the last sync, never that there is no room.
  const held = limitNotices.find((n) => n.title === HELD_BACK);
  if (held) expect(held.body, trail).toContain("The next sync adds what fits");
  // Past the hold, nothing says growth stops.
  if (!hold(m)) {
    for (const n of limitNotices) {
      expect(`${n.title} ${n.body}`, trail).not.toMatch(/not indexed|stops growth|held back/);
    }
  }
}

function sequences(maxLength: number): Event[][] {
  const out: Event[][] = [[]];
  let frontier: Event[][] = [[]];
  for (let n = 0; n < maxLength; n++) {
    frontier = frontier.flatMap((s) => EVENTS.map((e) => [...s, e]));
    out.push(...frontier);
  }
  return out;
}

async function walk(seq: readonly Event[]) {
  const { model, docs, archive } = await reset();
  const ids = { docs, archive };
  await check(model, "start");
  // The closed days count: 3 days of "archive" at 2 GB and "docs" at 100 MB, about $1.05.
  expect((await billingSummary(ctx, nowOf(model))).accruedCents).toBeCloseTo(105, 0);
  const done: Event[] = [];
  for (const e of seq) {
    done.push(e);
    const trail = done.join(" > ");
    await apply(e, model, ids, trail);
    await check(model, trail);
  }
}

describe("the spending limit's rule and standing, over sequences of events (#277, #201)", () => {
  it("the reviewer's sequence of #307: held back, then another library deleted to make room", async () => {
    await walk(["sync docs", "delete archive"]);
    await walk(["sync docs", "delete archive", "sync docs"]);
  });

  it("#201's case: growth on a period's last day, under the hold and past it", async () => {
    await walk(["last day", "sync docs"]);
    await walk(["pay usage invoice", "last day", "sync docs", "next period"]);
  });

  it("the reviewer's PoC C of #345: grown to the hold's allowance, then moved to hourly sync", async () => {
    await walk(["sync docs", "docs hourly"]);
  });

  it("review of #345: two libraries moved to hourly at once, with room for one, are decided one at a time", async () => {
    const { model, docs, archive } = await reset();
    const L = schema.libraries;
    // 3.5 GB each at $50 (10 weighted GB-days a day): one at hourly is 9.1 a day, both 11.2.
    await db
      .update(L)
      .set({ storedBytes: 3.5 * GB })
      .where(eq(L.organizationId, orgId));
    vi.useFakeTimers({ toFake: ["Date"], now: nowOf(model) });
    // A change to "docs" has passed its check and is not committed yet when "archive"'s
    // is asked for: the second must wait for it, then see it, and be refused.
    let commit = () => {};
    const gate = new Promise<void>((resolve) => (commit = resolve));
    let locked = () => {};
    const holding = new Promise<void>((resolve) => (locked = resolve));
    const first = db.transaction(async (tx) => {
      await lockStorage(tx, paidStorageKey(orgId));
      await tx.update(L).set({ syncFrequency: "hourly" }).where(eq(L.id, docs));
      locked();
      await gate;
    });
    await holding;
    const second = updateLibrary(ctx, archive, { syncFrequency: "hourly" }).then(
      () => null,
      (error: unknown) => error,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    commit();
    await first;
    const error = await second;
    vi.useRealTimers();
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors.syncFrequency).toBe(
      frequencyHeldMessage("daily"),
    );
    const after = await bills(model);
    expect(after.next).toBeLessThanOrEqual(after.allowed);
  });

  it("the hold ends with the first paid usage invoice, and comes back while a payment fails", async () => {
    await walk([
      "sync docs",
      "pay usage invoice",
      "sync docs",
      "payment fails",
      "sync docs",
      "payment recovers",
      "sync docs",
    ]);
  });

  it(`every sequence of up to 3 of: ${EVENTS.join(", ")}`, { timeout: 900_000 }, async () => {
    const all = sequences(3);
    for (const seq of all) await walk(seq);
    expect(all.length).toBe(1 + 12 + 144 + 1728);
  });
});
