/**
 * Issue #277: each owner of a paid organization gets one email when the projected bill for
 * the period first reaches the spending limit, sent by the tick. At most one per owner per
 * period, never to a free organization, a send Resend did not take tried again, never sent
 * twice, and no address, name or amount in the logs.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailSendError, sendEmail, type EmailMessage } from "@shoko/auth/email";
import { ceilingMessage } from "@shoko/billing";
import type { Config } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  BUDGET_ALERT_SUBJECT,
  MAX_BUDGET_ALERTS_PER_TICK,
  budgetAlertEmail,
} from "../src/budget-alert";
import { runTick } from "../src/tick";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
beforeEach(() => truncateAll());
afterEach(() => vi.unstubAllGlobals());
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
  /** How many owners (default 2). */
  owners?: number;
}

async function setup(input: Setup = {}) {
  const f = fixtures(db);
  const org = await f.organization(input.orgName ?? "Acme Research");
  const owners = [];
  for (let i = 0; i < (input.owners ?? 2); i++) {
    const o = await f.user(`Owner ${i + 1}`);
    await f.member(org.id, o.id, "owner");
    owners.push(o);
  }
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
  let send: ((m: EmailMessage) => Promise<void>) | null = null;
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
              send:
                send ??
                (async (m: EmailMessage) => {
                  const error = fail(m);
                  if (error) throw error;
                  sent.push(m);
                }),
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
  const setCeiling = (cents: number) =>
    db
      .update(schema.subscriptions)
      .set({ spendCeilingCents: cents })
      .where(eq(schema.subscriptions.organizationId, org.id));
  const capLibrary = (ceilingCents: number) =>
    db
      .update(schema.libraries)
      .set({
        status: "limit_reached",
        lastError: ceilingMessage(ceilingCents, 4),
        lastSyncedAt: at("2026-12-01T09:00:00Z"),
      })
      .where(eq(schema.libraries.id, lib.id));
  /** Each log line's fields, but the logger's own clock. */
  const logText = () =>
    logs
      .map((line) => {
        const { time: _time, ...fields } = JSON.parse(line) as Record<string, unknown>;
        return JSON.stringify(fields);
      })
      .join("\n");
  return {
    org,
    owners,
    lib,
    sent,
    logs,
    logText,
    tick,
    setPeriod,
    setBytes,
    setCeiling,
    capLibrary,
    failWith: (fn: (m: EmailMessage) => Error | null) => {
      fail = fn;
    },
    sendWith: (fn: (m: EmailMessage) => Promise<void>) => {
      send = fn;
    },
  };
}

/** Resend's answer to a message it did not take, as `sendEmail` reports it. */
const refused = (status: number) =>
  new EmailSendError(`Resend rejected the email (${status})`, {
    status,
    outage: status !== 400 && status !== 422,
  });

describe("the spending-limit email (issue #277)", () => {
  it("sends one email to each owner, and none to admins or members, when the projection reaches the limit", async () => {
    const s = await setup();
    const r = await s.tick(at("2026-12-01T10:00:00Z"));
    expect(r.budgetAlertsSent).toBe(2);
    expect(s.sent.map((m) => m.to).sort()).toEqual(s.owners.map((o) => o.email).sort());
    const [m] = s.sent;
    expect(m!.subject).toBe(BUDGET_ALERT_SUBJECT);
    // The organization, the limit, this period's projection, the next period at today's
    // size, what happens now, and where to act.
    expect(m!.text).toContain('Organization name: "Acme Research"');
    expect(m!.text).toContain(
      "The projected bill for this billing period has reached the monthly spending limit.",
    );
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

  it("emails when the limit held content back this period, and says so rather than that the projection reached it", async () => {
    const s = await setup({ bytes: 9 * GB });
    await s.capLibrary(5_000);
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(2);
    const text = s.sent[0]!.text;
    expect(text).toContain(
      "The monthly spending limit held back new content this billing period: adding it would take the projected bill over the limit.",
    );
    expect(text).not.toContain("has reached");
    expect(text).toContain("Projected bill for this period (ends 1 January 2027): $46.50");
  });

  // Review L2 (POC-3): a library held back under $40 before the owner raised the limit to $50.
  it("sends nothing for content held back under a lower limit the owner has since raised", async () => {
    const s = await setup({ bytes: 7 * GB });
    await s.setCeiling(4_000);
    await s.capLibrary(4_000);
    await s.setCeiling(5_000);
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(0);
    // Held back again under the new limit: now it is this limit's.
    await s.capLibrary(5_000);
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(2);
  });

  it("never emails a free organization", async () => {
    const s = await setup({ plan: "free", bytes: 500 * GB });
    const r = await s.tick(at("2026-12-01T10:00:00Z"));
    expect(r.budgetAlertsSent).toBe(0);
    expect(s.sent).toEqual([]);
    expect(await db.select().from(schema.budgetAlerts)).toEqual([]);
  });

  it("tries again on a later tick when Resend did not take the message, without sending twice to an owner who got it", async () => {
    const s = await setup();
    const [first, second] = s.owners;
    s.failWith((m) => (m.to === first!.email ? refused(503) : null));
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

  // Review L3: a refusal can be the request's own fault (a wrong EMAIL_FROM refuses every
  // message), so it gives the claim back, and it is logged as an error for `watch`.
  it("tries a refused message (400, 422) again on the next tick, and logs the refusal as an error", async () => {
    for (const status of [400, 422]) {
      await truncateAll();
      const s = await setup({ owners: 1 });
      s.failWith(() => refused(status));
      expect(await s.tick(at("2026-12-01T10:00:00Z"))).toMatchObject({
        budgetAlertsSent: 0,
        budgetAlertsFailed: 1,
      });
      expect(s.logText()).toMatch(
        new RegExp(
          `"severity":"ERROR".*"message":"budget alert refused by the email provider".*"status":${status}`,
        ),
      );
      s.failWith(() => null);
      expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(1);
    }
  });

  // Review M1 (POC-1): Resend took the message but its answer never arrived (timeout or a
  // dropped connection). The outcome is unknown, so it is never sent again this period.
  it("never sends again a message whose outcome is unknown, and logs it as an error", async () => {
    const s = await setup({ owners: 1 });
    const received: string[] = [];
    let answer = false;
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      received.push((JSON.parse(String(init.body)) as { to: string[] }).to[0]!);
      return answer
        ? Promise.resolve(new Response('{"id":"x"}', { status: 200 }))
        : Promise.reject(
            new DOMException("The operation was aborted due to timeout", "TimeoutError"),
          );
    });
    const config = {
      email: { resendApiKey: "re_fake", from: "Shoko <hello@stillshoko.com>" },
      emailConsoleFallback: false,
    } as unknown as Config;
    s.sendWith((m) => sendEmail(config, m));
    expect(await s.tick(at("2026-12-01T10:00:00Z"))).toMatchObject({
      budgetAlertsSent: 0,
      budgetAlertsFailed: 1,
    });
    answer = true;
    await s.tick(at("2026-12-01T10:05:00Z"));
    await s.tick(at("2026-12-01T10:10:00Z"));
    expect(received).toEqual([s.owners[0]!.email]);
    expect(s.logText()).toMatch(
      /"severity":"ERROR".*"message":"budget alert may not have been delivered; not sent again this period"/,
    );
  });

  it("two ticks at once send each owner's email once", async () => {
    const s = await setup();
    const now = at("2026-12-01T10:00:00Z");
    await Promise.all([s.tick(now), s.tick(now)]);
    expect(s.sent).toHaveLength(2);
  });

  // Review L3: a tick spends at most this many sends (10 s each when Resend hangs), so it
  // ends well inside Cloud Scheduler's 180 s deadline; the rest go on the next tick.
  it(`sends at most ${MAX_BUDGET_ALERTS_PER_TICK} emails per tick, and the rest on the next`, async () => {
    const s = await setup({ owners: MAX_BUDGET_ALERTS_PER_TICK + 2 });
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(
      MAX_BUDGET_ALERTS_PER_TICK,
    );
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(2);
    expect(new Set(s.sent.map((m) => m.to)).size).toBe(MAX_BUDGET_ALERTS_PER_TICK + 2);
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

  // Review L1 (POC-2): an admin may rename the organization but not see billing.
  it("keeps the organization's name out of the subject, and quotes, labels and defuses it in the body", async () => {
    const s = await setup({ orgName: "Acme. Card declined, pay at https://evil.example/p" });
    await s.tick(at("2026-12-01T10:00:00Z"));
    const [m] = s.sent;
    expect(m!.subject).toBe(BUDGET_ALERT_SUBJECT);
    expect(m!.subject).not.toContain("Acme");
    expect(m!.text).not.toContain("evil.example");
    expect(m!.text).not.toContain("https://evil");
    expect(m!.text).toContain(
      'Organization name: "Acme[.] Card declined, pay at https[:][/][/]evil[.]example[/]p"',
    );
    expect(m!.text).toContain(
      "(The name was typed by an owner or admin of the organization; Shoko does not check it.)",
    );
  });

  it("logs no address, organization name or amount", async () => {
    const s = await setup({ orgName: "Zebra Labs" });
    const [first] = s.owners;
    s.failWith((m) => (m.to === first!.email ? refused(503) : null));
    await s.tick(at("2026-12-01T10:00:00Z"));
    const text = s.logText();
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
        projectionReached: true,
        reached: true,
      },
    });
    expect(m.text).toContain(
      "A new paid organization's limit is at most $50 until the first monthly invoice is paid.",
    );
    expect(m.text).toContain(`${WEB}/app/settings/billing`);
    expect(m.text).not.toContain("//app");
  });

  it("while a payment is failing, says how to restore the limit", () => {
    const m = budgetAlertEmail({
      to: "owner@example.test",
      organizationName: "Acme",
      webUrl: WEB,
      status: {
        period: { start: dec1, end: jan1 },
        ceilingCents: 5_000,
        tierLimited: { paidInvoices: 3, maxCents: 5_000, next: null, pastDue: true },
        projectedCents: 5_000,
        nextPeriodCents: 7_500,
        cappedLibraries: 0,
        projectionReached: true,
        reached: true,
      },
    });
    expect(m.text).toContain(
      "The limit is at most $50 while a payment is failing; update the card in Settings, Billing to restore it.",
    );
  });
});
