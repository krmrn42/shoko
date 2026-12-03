/**
 * Issue #277, review of #307 (round 5): what Billing, the banner and the spending-limit email
 * say about the limit, over every sequence of up to three of the events that move it.
 *
 * The invariant (`limitStanding`, `packages/billing/src/budget.ts`): the limit is **reached**
 * when the projection leaves no room under it by the sync's own arithmetic; content was **held
 * back** when a library's last sync this period left content out at the limit in force. The
 * organization is at its limit (the email, an error notice on Billing and the banner) when
 * either holds, and Billing and the email name which. A hold-back is a fact about the last
 * sync; it does not prove there is no room now (what was left out is not stored), so neither
 * says that of it. (The email's text in each case is tested in the worker's
 * `budget-alert.test.ts`, the made-room sequence included.)
 *
 * The model: "archive" (2 GB, steady) and "docs", which wants 12 GB, at $50 (tier max) or $40.
 * A sync of "docs" adds what fits, as the sync does: all of it, or up to its allowance less
 * one 10 KB document that did not fit, marked `limit_reached` with the sync's message. Each
 * period starts with three closed days recorded at the sizes then, so the projection includes
 * accrued usage. The oracle for "no room" is the sync's own allowance (`loadOrgLimits`), not
 * the code under test.
 *
 * Not covered: a library at exactly its allowance. There the oracle (`stored >= allowance`,
 * whole bytes) says no room while the code (`share >= 1`, units) sees a projection a hair
 * under the limit; the sync model never stores that byte (it stores what it wants, or the
 * allowance less 10 KB).
 */
import { afterAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { budgetStatus, ceilingMessage, loadOrgLimits } from "@shoko/billing";
import { parseConfig } from "@shoko/config";
import { schema } from "@shoko/db";
import { billingSummary } from "../lib/dashboard/billing";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
const { db, signUp, ctxFor } = h;
afterAll(() => h.t.close());

const DAY = 86_400_000;
const GB = 1_000_000_000;
const WANTS = 12 * GB;
const LEFT_OUT = 10_000;
const REACHED = "The monthly spending limit is reached.";
const HELD_BACK = "The monthly spending limit held back new content.";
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
  "delete archive",
  "shrink archive",
  "lower limit",
  "raise limit",
  "next period",
] as const;
type Event = (typeof EVENTS)[number];

const owner = await signUp("Owner");
const orgId = owner.organizationId;
const ctx = { ...ctxFor(owner), config };
const start = new Date();

interface Model {
  period: number;
  limitCents: number;
  /** The limit and period of the last sync of "docs" that left content out, if its last sync did. */
  held: { limitCents: number; period: number } | null;
}

function nowOf(m: Model): Date {
  return new Date(start.getTime() + m.period * 30 * DAY);
}

async function reset(): Promise<{ model: Model; docs: string; archive: string }> {
  const L = schema.libraries;
  await db.delete(L).where(eq(L.organizationId, orgId));
  await db.delete(schema.subscriptions).where(eq(schema.subscriptions.organizationId, orgId));
  await db.insert(schema.subscriptions).values({
    organizationId: orgId,
    plan: "paid",
    stripeCustomerId: `cus_${orgId.slice(0, 8)}`,
    stripeSubscriptionId: `sub_${orgId.slice(0, 8)}`,
    spendCeilingCents: 5_000,
    paidSince: new Date(start.getTime() - 3 * DAY),
    currentPeriodStart: new Date(start.getTime() - 3 * DAY),
    currentPeriodEnd: new Date(start.getTime() + 27 * DAY),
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
  const docs = await library("docs", 0);
  await db.delete(schema.usageDays).where(eq(schema.usageDays.organizationId, orgId));
  const model = { period: 0, limitCents: 5_000, held: null };
  await recordClosedDays(model);
  return { model, docs, archive };
}

/** The period's three closed days, recorded at today's sizes (the period starts 3 days ago). */
async function recordClosedDays(m: Model): Promise<void> {
  const L = schema.libraries;
  const libs = await db
    .select({ storedBytes: L.storedBytes })
    .from(L)
    .where(and(eq(L.organizationId, orgId), isNull(L.deletionRequestedAt)));
  const daily = libs.reduce((s, l) => s + l.storedBytes / GB, 0);
  const now = nowOf(m);
  for (const back of [3, 2, 1]) {
    await db.insert(schema.usageDays).values({
      organizationId: orgId,
      day: new Date(now.getTime() - back * DAY).toISOString().slice(0, 10),
      weightedGbDays: daily.toFixed(6),
    });
  }
}

async function docsRow(id: string) {
  const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
  return row!;
}

/** The room the sync would give "docs" now: the largest size it may grow to. */
async function docsAllowance(docs: string, now: Date): Promise<number> {
  const limits = await loadOrgLimits(db, orgId, docs, now);
  return limits.maxOrgBytes! - limits.otherLibrariesBytes!;
}

async function apply(
  event: Event,
  m: Model,
  ids: { docs: string; archive: string },
): Promise<void> {
  const L = schema.libraries;
  const S = schema.subscriptions;
  const now = nowOf(m);
  switch (event) {
    case "sync docs": {
      const allowance = await docsAllowance(ids.docs, now);
      const stored = (await docsRow(ids.docs)).storedBytes;
      if (stored >= WANTS || WANTS <= allowance) {
        await db
          .update(L)
          .set({ storedBytes: WANTS, status: "ready", lastError: null, lastSyncedAt: now })
          .where(eq(L.id, ids.docs));
        m.held = null;
      } else {
        // Adds what fits, never removes what is indexed; one document did not fit.
        await db
          .update(L)
          .set({
            storedBytes: Math.max(stored, allowance - LEFT_OUT),
            status: "limit_reached",
            lastError: ceilingMessage(m.limitCents, 1),
            lastSyncedAt: now,
          })
          .where(eq(L.id, ids.docs));
        m.held = { limitCents: m.limitCents, period: m.period };
      }
      return;
    }
    case "delete archive":
      await db
        .update(L)
        .set({ deletionRequestedAt: now })
        .where(and(eq(L.id, ids.archive)));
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
      const next = nowOf(m);
      await db
        .update(S)
        .set({
          currentPeriodStart: new Date(next.getTime() - 3 * DAY),
          currentPeriodEnd: new Date(next.getTime() + 27 * DAY),
        })
        .where(eq(S.organizationId, orgId));
      await recordClosedDays(m);
      return;
    }
  }
}

/** Billing, the banner and the email agree with each other and with the invariant. */
async function check(m: Model, ids: { docs: string; archive: string }, trail: string) {
  const now = nowOf(m);
  const noRoom = (await docsRow(ids.docs)).storedBytes >= (await docsAllowance(ids.docs, now));
  const heldBack = m.held?.limitCents === m.limitCents && m.held.period === m.period;

  const summary = await billingSummary(ctx, now);
  const errors = summary.notices.filter((n) => n.tone === "error").map((n) => n.title);
  const status = await budgetStatus(db, orgId, now);
  const seen = {
    errors,
    reached: status?.reached,
    projectionReached: status?.projectionReached,
    cappedLibraries: status?.cappedLibraries,
  };
  expect(seen, trail).toEqual({
    errors: noRoom ? [REACHED] : heldBack ? [HELD_BACK] : [],
    reached: noRoom || heldBack,
    projectionReached: noRoom,
    cappedLibraries: heldBack ? 1 : 0,
  });
  // One limit notice at most: "Close to" never stands beside an error about the limit.
  if (errors.length)
    expect(
      summary.notices.map((n) => n.title),
      trail,
    ).not.toContain("Close to the monthly spending limit.");
  // What a held-back-only notice claims is about the last sync, never that there is no room.
  const held = summary.notices.find((n) => n.title === HELD_BACK);
  if (held) expect(held.body, trail).toContain("The next sync adds what fits");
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
  await check(model, ids, "start");
  // The closed days count: 3 days of "archive" at 2 GB, about $1.00.
  expect((await billingSummary(ctx, nowOf(model))).accruedCents).toBeCloseTo(100, 0);
  const done: Event[] = [];
  for (const e of seq) {
    await apply(e, model, ids);
    done.push(e);
    await check(model, ids, done.join(" > "));
  }
}

describe("the spending limit's standing, over sequences of events (review of #307, round 5)", () => {
  it("the reviewer's sequence: held back, then another library deleted to make room", async () => {
    await walk(["sync docs", "delete archive"]);
    // And the next sync adds what now fits.
    await walk(["sync docs", "delete archive", "sync docs"]);
  });

  it("the stopped state: held back just under the limit, at the limit, and after it is lowered", async () => {
    await walk(["sync docs", "sync docs", "lower limit", "sync docs", "raise limit", "sync docs"]);
  });

  it(`every sequence of up to 3 of: ${EVENTS.join(", ")}`, { timeout: 600_000 }, async () => {
    const all = sequences(3);
    for (const seq of all) await walk(seq);
    expect(all.length).toBe(1 + 6 + 36 + 216);
  });
});
