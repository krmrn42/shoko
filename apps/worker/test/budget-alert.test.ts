/**
 * Issue #277: each owner of a paid organization gets one email when the projected bill for
 * the period first reaches the spending limit, sent by the tick. At most one per owner per
 * period, never to a free organization, a failed send tried again, never sent twice, and
 * no address, name or amount in the logs.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EmailSendError, type EmailMessage } from "@shoko/auth/email";
import { ceilingMessage } from "@shoko/billing";
import { createLogger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { budgetAlertEmail } from "../src/budget-alert";
import { runTick } from "../src/tick";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
beforeEach(() => truncateAll());
afterAll(() => close());

const GB = 1_000_000_000;
const WEB = "https://stillshoko.example";
const dec1 = new Date("2026-12-01T00:00:00Z");
const jan1 = new Date("2027-01-01T00:00:00Z");
const feb1 = new Date("2027-02-01T00:00:00Z");
const at = (iso: string) => new Date(iso);

interface Setup {
  orgName?: string;
  plan?: "paid" | "free";
  /** Stored bytes of the one daily library. */
  bytes?: number;
}

async function setup(input: Setup = {}) {
  const f = fixtures(db);
  const org = await f.organization(input.orgName ?? "Acme Research");
  const owners = [await f.user("Owner One"), await f.user("Owner Two")];
  for (const o of owners) await f.member(org.id, o.id, "owner");
  const admin = await f.user("Admin");
  await f.member(org.id, admin.id, "admin");
  const member = await f.user("Member");
  await f.member(org.id, member.id, "member");
  const lib = await f.library(org.id, "secret-roadmap");
  await db
    .update(schema.libraries)
    .set({ storedBytes: input.bytes ?? 12 * GB })
    .where(eq(schema.libraries.id, lib.id));
  await db.insert(schema.subscriptions).values({
    organizationId: org.id,
    plan: input.plan ?? "paid",
    state: input.plan === "free" ? "canceled" : "active",
    spendCeilingCents: 5_000,
    currentPeriodStart: dec1,
    currentPeriodEnd: jan1,
  });

  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const logger = createLogger("test", "debug", {}, (line) => logs.push(line));
  let fail: (m: EmailMessage) => Error | null = () => null;
  const tick = (now: Date, options: { off?: boolean } = {}) =>
    runTick({
      db,
      logger,
      enqueue: async () => {},
      sliceBudgetMs: 60_000,
      now: () => now.getTime(),
      ...(options.off
        ? {}
        : {
            budgetAlerts: {
              webUrl: WEB,
              send: async (m: EmailMessage) => {
                const error = fail(m);
                if (error) throw error;
                sent.push(m);
              },
            },
          }),
    });
  const setPeriod = (start: Date, end: Date) =>
    db
      .update(schema.subscriptions)
      .set({ currentPeriodStart: start, currentPeriodEnd: end })
      .where(eq(schema.subscriptions.organizationId, org.id));
  const setBytes = (bytes: number) =>
    db.update(schema.libraries).set({ storedBytes: bytes }).where(eq(schema.libraries.id, lib.id));
  return {
    org,
    owners,
    lib,
    sent,
    logs,
    tick,
    setPeriod,
    setBytes,
    failWith: (fn: (m: EmailMessage) => Error | null) => {
      fail = fn;
    },
  };
}

describe("the spending-limit email (issue #277)", () => {
  it("sends one email to each owner, and none to admins or members, when the projection reaches the limit", async () => {
    const s = await setup();
    const r = await s.tick(at("2026-12-01T10:00:00Z"));
    expect(r.budgetAlertsSent).toBe(2);
    expect(s.sent.map((m) => m.to).sort()).toEqual(s.owners.map((o) => o.email).sort());
    const [m] = s.sent;
    expect(m!.subject).toBe("Shoko: Acme Research reached its monthly spending limit");
    // The organization, the limit, this period's projection, the next period at today's
    // size, what happens now, and where to act.
    expect(m!.text).toContain("Acme Research");
    expect(m!.text).toContain("Spending limit: $50.00");
    expect(m!.text).toContain("Projected bill for this period (ends 1 January 2027): $62.00");
    expect(m!.text).toContain(
      "Next period, if the indexed text stays at today's size: about $60.00 for 30 days",
    );
    expect(m!.text).toContain(
      "New and grown documents are not indexed until the next period starts on 1 January 2027, or until an owner raises the limit.",
    );
    expect(m!.text).toContain("Everything already indexed stays searchable.");
    expect(m!.text).toContain(`Settings, Billing: ${WEB}/app/settings/billing`);
    // No library names or content.
    expect(m!.text).not.toContain("secret-roadmap");
  });

  it("sends nothing while the projection is under the limit, and sends when it first reaches it", async () => {
    const s = await setup({ bytes: 9 * GB });
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(0);
    await s.setBytes(12 * GB);
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(2);
  });

  it("sends at most one per period: later ticks send none, the next period's first crossing sends again", async () => {
    const s = await setup();
    await s.tick(at("2026-12-01T10:00:00Z"));
    expect(s.sent).toHaveLength(2);
    // Later in the period, still over, then under and over again: nothing more.
    await s.tick(at("2026-12-01T10:05:00Z"));
    await s.setBytes(1 * GB);
    await s.tick(at("2026-12-10T10:00:00Z"));
    await s.setBytes(30 * GB);
    await s.tick(at("2026-12-20T10:00:00Z"));
    // The period's last day.
    await s.tick(at("2026-12-31T23:55:00Z"));
    expect(s.sent).toHaveLength(2);

    // The renewal: the next period's first day, still at 30 GB.
    await s.setPeriod(jan1, feb1);
    const r = await s.tick(at("2027-01-01T00:05:00Z"));
    expect(r.budgetAlertsSent).toBe(2);
    expect(s.sent[2]!.text).toContain("(ends 1 February 2027)");
    await s.tick(at("2027-01-01T00:10:00Z"));
    expect(s.sent).toHaveLength(4);
  });

  it("waits for the renewal: past the period's end with no new period, nothing is sent", async () => {
    const s = await setup();
    await s.tick(at("2027-01-01T00:05:00Z"));
    expect(s.sent).toEqual([]);
  });

  it("emails when the limit left content out of a library this period, though the projection is just under", async () => {
    const s = await setup({ bytes: 9 * GB });
    await db
      .update(schema.libraries)
      .set({
        status: "limit_reached",
        lastError: ceilingMessage(5_000, 4),
        lastSyncedAt: at("2026-12-01T09:00:00Z"),
      })
      .where(eq(schema.libraries.id, s.lib.id));
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(2);
    expect(s.sent[0]!.text).toContain(
      "Projected bill for this period (ends 1 January 2027): $46.50",
    );
  });

  it("never emails a free organization", async () => {
    const s = await setup({ plan: "free", bytes: 500 * GB });
    const r = await s.tick(at("2026-12-01T10:00:00Z"));
    expect(r.budgetAlertsSent).toBe(0);
    expect(s.sent).toEqual([]);
    expect(await db.select().from(schema.budgetAlerts)).toEqual([]);
  });

  it("tries a failed send again on a later tick, without sending twice to an owner who got it", async () => {
    const s = await setup();
    const [first, second] = s.owners;
    s.failWith((m) =>
      m.to === first!.email ? new EmailSendError("Could not reach Resend", { outage: true }) : null,
    );
    const r1 = await s.tick(at("2026-12-01T10:00:00Z"));
    expect(r1).toMatchObject({ budgetAlertsSent: 1, budgetAlertsFailed: 1 });
    expect(s.sent.map((m) => m.to)).toEqual([second!.email]);

    s.failWith(() => null);
    const r2 = await s.tick(at("2026-12-01T10:05:00Z"));
    expect(r2).toMatchObject({ budgetAlertsSent: 1, budgetAlertsFailed: 0 });
    expect(s.sent.map((m) => m.to)).toEqual([second!.email, first!.email]);
    await s.tick(at("2026-12-01T10:10:00Z"));
    expect(s.sent).toHaveLength(2);
  });

  it("does not try again an address the provider refused (it would refuse it every time)", async () => {
    const s = await setup();
    const [first] = s.owners;
    s.failWith((m) =>
      m.to === first!.email
        ? new EmailSendError("Resend rejected the email (422)", { status: 422, outage: false })
        : null,
    );
    expect(await s.tick(at("2026-12-01T10:00:00Z"))).toMatchObject({
      budgetAlertsSent: 1,
      budgetAlertsFailed: 1,
    });
    s.failWith(() => null);
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(0);
  });

  it("two ticks at once send each owner's email once", async () => {
    const s = await setup();
    const now = at("2026-12-01T10:00:00Z");
    await Promise.all([s.tick(now), s.tick(now)]);
    expect(s.sent).toHaveLength(2);
  });

  it("a new owner who joins while the limit is reached gets it once; earlier owners do not get it again", async () => {
    const s = await setup();
    await s.tick(at("2026-12-01T10:00:00Z"));
    const f = fixtures(db);
    const late = await f.user("Late Owner");
    await f.member(s.org.id, late.id, "owner");
    await s.tick(at("2026-12-02T10:00:00Z"));
    expect(s.sent.map((m) => m.to).slice(2)).toEqual([late.email]);
  });

  it("is switched off without email: nothing is sent or recorded", async () => {
    const s = await setup();
    const r = await s.tick(at("2026-12-01T10:00:00Z"), { off: true });
    expect(r.budgetAlertsSent).toBe(0);
    expect(await db.select().from(schema.budgetAlerts)).toEqual([]);
  });

  it("logs no address, organization name or amount", async () => {
    const s = await setup({ orgName: "Zebra Labs" });
    const [first] = s.owners;
    s.failWith((m) =>
      m.to === first!.email ? new EmailSendError("Could not reach Resend", { outage: true }) : null,
    );
    await s.tick(at("2026-12-01T10:00:00Z"));
    // Every field but the logger's own clock.
    const text = s.logs
      .map((line) => {
        const { time: _time, ...fields } = JSON.parse(line) as Record<string, unknown>;
        return JSON.stringify(fields);
      })
      .join("\n");
    expect(text).toContain("budget alert sent");
    expect(text).toContain("budget alert not sent");
    for (const o of s.owners) expect(text).not.toContain(o.email);
    expect(text).not.toContain("Zebra Labs");
    expect(text).not.toMatch(/\$\d|62\.00|50\.00|60\.00|cents/i);
  });
});

describe("budgetAlertEmail", () => {
  it("says when the tier, not the owner, holds the limit, and how it rises", () => {
    const m = budgetAlertEmail({
      to: "owner@example.test",
      organizationName: "Acme",
      webUrl: `${WEB}/`,
      status: {
        period: { start: dec1, end: jan1 },
        ceilingCents: 5_000,
        tierLimited: {
          paidInvoices: 0,
          maxCents: 5_000,
          next: { paidInvoices: 1, maxCents: 50_000 },
        },
        projectedCents: 5_000,
        nextPeriodCents: 7_500,
        cappedLibraries: 0,
        reached: true,
      },
    });
    expect(m.text).toContain(
      "A new paid organization's limit is at most $50 until the first monthly invoice is paid.",
    );
    expect(m.text).toContain(`${WEB}/app/settings/billing`);
    expect(m.text).not.toContain("//app");
  });
});
