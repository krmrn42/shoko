/**
 * Issue #277: each owner of a paid organization gets one email when the projected bill for
 * the period first reaches the spending limit, sent by the tick. At most one per owner per
 * period, never to a free organization, a send Resend did not take tried again, never sent
 * twice (Resend's idempotency key), an owner Resend refuses held back without holding back
 * others, and no address, name or amount in the logs.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailSendError, sendEmail, type EmailMessage } from "@shoko/auth/email";
import { ceilingMessage, type BudgetStatus } from "@shoko/billing";
import type { Config } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  BUDGET_ALERT_SUBJECT,
  CLAIM_LEASE_MS,
  MAX_BUDGET_ALERTS_PER_TICK,
  budgetAlertEmail,
  budgetAlertKey,
  sendBudgetAlerts,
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
  /** Past the N7 hold: one invoice that charged for usage is paid, so the limit only alerts. */
  established?: boolean;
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
  if (input.established) {
    await db.insert(schema.billingPaidInvoices).values({
      stripeInvoiceId: `in_${org.id.slice(0, 8)}`,
      organizationId: org.id,
      amountPaidCents: 600,
      paidAt: at("2026-12-01T03:00:00Z"),
    });
  }

  const sent: EmailMessage[] = [];
  /** Every message the tick tried to send, failed ones included. */
  const tried: EmailMessage[] = [];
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
                  tried.push(m);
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
    tried,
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
    const s = await setup({ established: true });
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
    // #201: the limit is a budget; growth is indexed and billed.
    expect(m!.text).toContain(
      "What happens now: Shoko keeps indexing. New and grown documents are indexed and billed; the limit does not stop them.",
    );
    expect(m!.text).not.toContain("not indexed");
    expect(m!.text).toContain(`Settings, Billing: ${WEB}/app/settings/billing`);
    expect(m!.text).not.toContain("The next sync adds what fits");
    // No library names or content.
    expect(m!.text).not.toContain("secret-roadmap");
  });

  // #201, criterion 3: growth late in a period is billed in full from the next one.
  it("on the period's last day, emails once when 30 days at today's size reach the limit though this period stays under it", async () => {
    // $50 limit, one day left, 40 GB daily: this period $6.67, the next 30 days $200.
    const s = await setup({ established: true, bytes: 40 * GB });
    const r = await s.tick(at("2026-12-31T20:00:00Z"));
    expect(r.budgetAlertsSent).toBe(2);
    const text = s.sent[0]!.text;
    expect(text).toContain(
      "At today's size, the next billing period's bill reaches the monthly spending limit. Content added late in a period is billed in full from the next one.",
    );
    expect(text).toContain("Projected bill for this period (ends 1 January 2027): $6.67");
    expect(text).toContain(
      "Next period, if the indexed text stays at today's size: about $200.00 for 30 days",
    );
    expect(text).toContain("What happens now: Shoko keeps indexing.");
    // Once per owner: later ticks in the period send nothing more.
    await s.tick(at("2026-12-31T20:05:00Z"));
    expect(s.sent).toHaveLength(2);
  });

  it("under the N7 hold, says the limit stops growth until the first monthly invoice is paid", async () => {
    const s = await setup();
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(2);
    const text = s.sent[0]!.text;
    expect(text).toContain(
      "The projected bill for this billing period has reached the monthly spending limit.",
    );
    expect(text).toContain(
      "What happens now: Until the first monthly invoice is paid, a new paid organization's limit stops growth. New and grown documents are not indexed while they would take this period's bill, or 30 days at today's size, over the limit. Everything already indexed stays searchable. Deletions and changes that fit are still applied. After that, content past the limit is indexed and billed.",
    );
    expect(text).not.toContain("The next sync adds what fits");
  });

  it("sends nothing while the projection is under the limit, and sends when it first reaches it", async () => {
    const s = await setup({ bytes: 9 * GB });
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(0);
    await s.setBytes(12 * GB);
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(2);
  });

  it("at the $5 floor, sends nothing while the usage fits in the minimum, and sends past it (review of #307)", async () => {
    const s = await setup({ bytes: 0 });
    await s.setCeiling(500);
    // The period's first tick: the bill is the $5 minimum, which is the limit.
    expect((await s.tick(at("2026-12-01T00:10:00Z"))).budgetAlertsSent).toBe(0);
    // 1 GB daily for the 31 days left is 31 GB-days, over the 30 the minimum includes.
    await s.setBytes(GB);
    expect((await s.tick(at("2026-12-01T00:15:00Z"))).budgetAlertsSent).toBe(2);
    expect(s.sent[0]!.text).toContain(
      "The projected bill for this billing period has reached the monthly spending limit.",
    );
    expect(s.sent[0]!.text).toContain("Spending limit: $5.00");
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
    expect(text).toContain("The monthly spending limit held back new content this billing period.");
    expect(text).not.toContain("has reached");
    expect(text).toContain("Projected bill for this period (ends 1 January 2027): $46.50");
    // Only what is known (owner's decision on #277): the last sync left content out, the next
    // adds what fits, and how to make room. Never that content waits for a new period.
    expect(text).toContain(
      "What happens now: Until the first monthly invoice is paid, a new paid organization's limit stops growth. The last sync left out new or grown documents that would have taken the bill over the limit. The next sync adds what fits. Everything already indexed stays searchable. To make room, raise the limit, or delete or narrow a library.",
    );
    expect(text).not.toContain("not indexed");
  });

  it("after the owner makes room, a held-back email says the next sync adds what fits, not that content waits (review of #307)", async () => {
    // "docs" 9 GB held back while "archive" (2 GB) took the room: $56.83 projected at $50.
    const s = await setup({ bytes: 9 * GB });
    const archive = await fixtures(db).library(s.org.id, "archive");
    await db
      .update(schema.libraries)
      .set({ storedBytes: 2 * GB })
      .where(eq(schema.libraries.id, archive.id));
    await s.capLibrary(5_000);
    // The owner deletes "archive" before the first tick, as the sync's message advises.
    await db
      .update(schema.libraries)
      .set({ deletionRequestedAt: at("2026-12-01T09:30:00Z") })
      .where(eq(schema.libraries.id, archive.id));
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(2);
    const text = s.sent[0]!.text;
    expect(text).toContain("Projected bill for this period (ends 1 January 2027): $46.50");
    expect(text).toContain("The monthly spending limit held back new content this billing period.");
    expect(text).toContain("The next sync adds what fits.");
    expect(text).not.toContain("not indexed");
  });

  it("without room made, the same organization gets the reached email: content waits", async () => {
    const s = await setup({ bytes: 9 * GB });
    const archive = await fixtures(db).library(s.org.id, "archive");
    await db
      .update(schema.libraries)
      .set({ storedBytes: 2 * GB })
      .where(eq(schema.libraries.id, archive.id));
    await s.capLibrary(5_000);
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(2);
    const text = s.sent[0]!.text;
    expect(text).toContain("Projected bill for this period (ends 1 January 2027): $56.83");
    expect(text).toContain(
      "The projected bill for this billing period has reached the monthly spending limit.",
    );
    expect(text).toContain(
      "New and grown documents are not indexed while they would take this period's bill, or 30 days at today's size, over the limit.",
    );
    expect(text).not.toContain("The next sync adds what fits");
  });

  it("past the N7 hold, a library left out at the limit before the hold ended sends nothing", async () => {
    const s = await setup({ established: true, bytes: 9 * GB });
    await s.capLibrary(5_000);
    expect((await s.tick(at("2026-12-01T10:00:00Z"))).budgetAlertsSent).toBe(0);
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

  it("tries again on a later tick, with a new key, when Resend answered that it did not take the message", async () => {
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
    // Resend did not take the first, so the second is a new message to it: a new key.
    expect(s.tried.filter((m) => m.to === first!.email).map((m) => m.idempotencyKey)).toEqual([
      budgetAlertKey(s.org.id, dec1, first!.id, 0),
      budgetAlertKey(s.org.id, dec1, first!.id, 1),
    ]);
  });

  // Review L3 and NEW-2: a refusal can be the request's own fault (a wrong EMAIL_FROM
  // refuses every message), so it is tried again, and logged as an error for `watch`; but
  // only after a wait, so owners Resend keeps refusing do not take every tick's sends.
  it("tries a refused message (400, 422) again after 15 minutes, and logs the refusal as an error", async () => {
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
      expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(0);
      expect((await s.tick(at("2026-12-01T10:15:00Z"))).budgetAlertsSent).toBe(1);
      expect(s.tried.map((m) => m.idempotencyKey!.slice(-2))).toEqual(["/0", "/1"]);
    }
  });

  // Review NEW-2 (proof at ddf090d): ten owners Resend refuses, ahead of another organization.
  it("owners Resend keeps refusing do not hold back other organizations' owners", async () => {
    const a = await setup({ orgName: "Refused Co", owners: MAX_BUDGET_ALERTS_PER_TICK });
    const b = await setup({ orgName: "Other Co", owners: 1 });
    const refusedTo = new Set(a.owners.map((o) => o.email));
    a.failWith((m) => (refusedTo.has(m.to) ? refused(422) : null));
    const other = b.owners[0]!.email;
    const tickAt = (minute: number) => a.tick(new Date(Date.UTC(2026, 11, 1, 10, minute)));
    await tickAt(0);
    await tickAt(5);
    expect(a.sent.map((m) => m.to)).toContain(other);
    // An hour of ticks: each refused owner was tried at 0, 15 and 45 minutes, no more.
    for (let minute = 10; minute < 60; minute += 5) await tickAt(minute);
    for (const to of refusedTo) expect(a.tried.filter((m) => m.to === to)).toHaveLength(3);
    expect(a.sent.filter((m) => m.to === other)).toHaveLength(1);
  });

  /**
   * Resend as `sendEmail` meets it, with its idempotency keys (24 h): a repeat of a key with
   * the same message is answered as the first was and sends nothing; with another message it
   * is refused with 409. `next` says what the next request meets.
   */
  function fakeResend() {
    const keys = new Map<string, string>();
    const delivered: { to: string; key: string | null }[] = [];
    const requests: { to: string; key: string | null }[] = [];
    const state = { next: "deliver" as "deliver" | "unreachable" | "lost-answer" | "503" };
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      const body = String(init.body);
      const to = (JSON.parse(body) as { to: string[] }).to[0]!;
      const key = new Headers(init.headers).get("idempotency-key");
      requests.push({ to, key });
      if (state.next === "unreachable") return Promise.reject(new TypeError("fetch failed"));
      if (state.next === "503") return Promise.resolve(new Response("{}", { status: 503 }));
      if (key && keys.has(key)) {
        return Promise.resolve(
          keys.get(key) === body
            ? new Response('{"id":"e1"}', { status: 200 })
            : new Response('{"statusCode":409,"name":"invalid_idempotent_request"}', {
                status: 409,
              }),
        );
      }
      if (key) keys.set(key, body);
      delivered.push({ to, key });
      return state.next === "lost-answer"
        ? Promise.reject(
            new DOMException("The operation was aborted due to timeout", "TimeoutError"),
          )
        : Promise.resolve(new Response('{"id":"e1"}', { status: 200 }));
    });
    const config = {
      email: { resendApiKey: "re_fake", from: "Shoko <hello@stillshoko.com>" },
      emailConsoleFallback: false,
    } as unknown as Config;
    return { state, delivered, requests, send: (m: EmailMessage) => sendEmail(config, m) };
  }

  // Review M1 (POC-1): Resend took the message but its answer never arrived. The next tick
  // sends it again with the same key, and Resend answers without sending a second email.
  it("sends a message whose answer was lost again with the same key: one email", async () => {
    const s = await setup({ owners: 1 });
    const resend = fakeResend();
    s.sendWith(resend.send);
    resend.state.next = "lost-answer";
    expect(await s.tick(at("2026-12-01T10:00:00Z"))).toMatchObject({
      budgetAlertsSent: 0,
      budgetAlertsFailed: 1,
    });
    resend.state.next = "deliver";
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(1);
    await s.tick(at("2026-12-01T10:10:00Z"));
    expect(resend.delivered.map((d) => d.to)).toEqual([s.owners[0]!.email]);
    const key = budgetAlertKey(s.org.id, dec1, s.owners[0]!.id, 0);
    expect(resend.requests.map((r) => r.key)).toEqual([key, key]);
    expect(s.logText()).toMatch(/"severity":"WARN".*"message":"budget alert: no answer/);
  });

  // Review NEW-1 (proof at ddf090d): the request never left the worker.
  it("sends a message that never reached Resend on the next tick", async () => {
    const s = await setup({ owners: 1 });
    const resend = fakeResend();
    s.sendWith(resend.send);
    resend.state.next = "unreachable";
    await s.tick(at("2026-12-01T10:00:00Z"));
    resend.state.next = "deliver";
    await s.tick(at("2026-12-01T10:05:00Z"));
    for (const t of ["2026-12-02T10:00:00Z", "2026-12-31T23:55:00Z"]) await s.tick(at(t));
    expect(resend.delivered.map((d) => d.to)).toEqual([s.owners[0]!.email]);
    expect(resend.requests).toHaveLength(2);
  });

  it("does not send again when Resend already has the key with other numbers; logs it as an error", async () => {
    const s = await setup({ owners: 1 });
    const resend = fakeResend();
    s.sendWith(resend.send);
    resend.state.next = "lost-answer";
    await s.tick(at("2026-12-01T10:00:00Z"));
    // The numbers change before the repeat: the same key, another message.
    await s.setBytes(20 * GB);
    resend.state.next = "deliver";
    expect(await s.tick(at("2026-12-01T10:05:00Z"))).toMatchObject({
      budgetAlertsSent: 0,
      budgetAlertsFailed: 1,
    });
    await s.tick(at("2026-12-01T10:10:00Z"));
    expect(resend.delivered).toHaveLength(1);
    expect(resend.requests).toHaveLength(2);
    expect(s.logText()).toMatch(
      /"severity":"ERROR".*"message":"budget alert may have been delivered; not sent again this period".*"status":409/,
    );
  });

  it("does not use a key again once Resend may have forgotten it (23 hours): logs it as an error", async () => {
    const s = await setup({ owners: 1 });
    const resend = fakeResend();
    s.sendWith(resend.send);
    resend.state.next = "lost-answer";
    await s.tick(at("2026-12-01T10:00:00Z"));
    resend.state.next = "deliver";
    // No tick ran for 23 hours (the worker or Resend was away all that time).
    expect(await s.tick(at("2026-12-02T09:00:00Z"))).toMatchObject({
      budgetAlertsSent: 0,
      budgetAlertsFailed: 1,
    });
    await s.tick(at("2026-12-02T09:05:00Z"));
    expect(resend.requests).toHaveLength(1);
    expect(s.logText()).toMatch(/"severity":"ERROR".*too old to use again/);
  });

  it("a send whose tick stopped is taken over once its 15 minutes are up, with the same key", async () => {
    const s = await setup({ owners: 1 });
    const owner = s.owners[0]!;
    const t0 = at("2026-12-01T10:00:00Z");
    // What a tick leaves when it stops between taking the send and Resend's answer.
    await db.insert(schema.budgetAlerts).values({
      organizationId: s.org.id,
      userId: owner.id,
      periodStart: dec1,
      keyUsedAt: t0,
      sending: true,
      nextAttemptAt: new Date(t0.getTime() + CLAIM_LEASE_MS),
    });
    expect((await s.tick(at("2026-12-01T10:05:00Z"))).budgetAlertsSent).toBe(0);
    expect((await s.tick(at("2026-12-01T10:15:00Z"))).budgetAlertsSent).toBe(1);
    expect(s.sent.map((m) => m.idempotencyKey)).toEqual([
      budgetAlertKey(s.org.id, dec1, owner.id, 0),
    ]);
  });

  // Review NEW-3 (proof at 3c85360), through the tick and the database: the repeat of a
  // lost answer gets a 503, and the next attempt must keep the key.
  it("NEW-3: answer lost, then a 503 on the repeat, then healthy: one email, under one key", async () => {
    const s = await setup({ owners: 1 });
    const resend = fakeResend();
    s.sendWith(resend.send);
    resend.state.next = "lost-answer";
    await s.tick(at("2026-12-01T10:00:00Z"));
    resend.state.next = "503";
    await s.tick(at("2026-12-01T10:05:00Z"));
    resend.state.next = "deliver";
    await s.tick(at("2026-12-01T10:10:00Z"));
    await s.tick(at("2026-12-01T10:15:00Z"));
    expect(resend.delivered).toHaveLength(1);
    const key = budgetAlertKey(s.org.id, dec1, s.owners[0]!.id, 0);
    expect(resend.requests.map((r) => r.key)).toEqual([key, key, key]);
    const [row] = await db.select().from(schema.budgetAlerts);
    expect(row).toMatchObject({ attempt: 0, keyMaybeTaken: true, sending: false });
    expect(row!.sentAt).not.toBeNull();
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

/**
 * Review NEW-4 (proof at d60f918): two ticks on one owner at once. The first tick's request
 * hangs (it gets a 503 from in front of Resend in the end); a second tick runs meanwhile,
 * and Resend takes its request but the answer is lost. Resend keeps keys as its docs say.
 */
describe("two ticks on one owner (review NEW-4)", () => {
  const T = new Date("2026-12-01T10:00:00Z").getTime();
  const minutes = (m: number) => new Date(T + m * 60_000);

  function overlappingResend() {
    const keys = new Map<string, string>();
    const delivered: string[] = [];
    const requests: string[] = [];
    let release: (r: Response) => void = () => {};
    let firstArrived: () => void = () => {};
    const firstRequest = new Promise<void>((r) => (firstArrived = r));
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      const key = new Headers(init.headers).get("idempotency-key")!;
      const body = String(init.body);
      requests.push(key);
      if (requests.length === 1) {
        firstArrived();
        return new Promise<Response>((r) => (release = r));
      }
      if (keys.has(key)) {
        return Promise.resolve(
          keys.get(key) === body
            ? new Response('{"id":"e1"}', { status: 200 })
            : new Response('{"statusCode":409,"name":"invalid_idempotent_request"}', {
                status: 409,
              }),
        );
      }
      keys.set(key, body);
      delivered.push(key);
      // The second request's answer is lost.
      if (requests.length === 2) return Promise.reject(new TypeError("fetch failed"));
      return Promise.resolve(new Response('{"id":"e1"}', { status: 200 }));
    });
    const config = {
      email: { resendApiKey: "re_fake", from: "Shoko <hello@stillshoko.com>" },
      emailConsoleFallback: false,
    } as unknown as Config;
    return {
      delivered,
      requests,
      firstRequest,
      release: (r: Response) => release(r),
      send: (m: EmailMessage) => sendEmail(config, m),
    };
  }

  async function ticks() {
    const s = await setup({ owners: 1 });
    const resend = overlappingResend();
    const tick = (now: Date, clock: Date = now) =>
      sendBudgetAlerts(
        {
          db,
          logger: createLogger("test", "debug", {}, (line) => s.logs.push(line)),
          send: resend.send,
          webUrl: WEB,
          clock: () => clock,
        },
        now,
      );
    return { s, resend, tick };
  }

  it("a tick whose lease ran out mid-send cannot overwrite the tick that took over: one email", async () => {
    const { s, resend, tick } = await ticks();
    // Tick A takes the owner at T; its request hangs past its 15-minute lease.
    const a = tick(minutes(0));
    await resend.firstRequest;
    // Tick B takes the owner over at T+15, under the same key: Resend takes it, answer lost.
    await tick(minutes(15));
    // A's answer finally comes: a 503. A no longer holds the owner and records nothing.
    resend.release(new Response("{}", { status: 503 }));
    await a;
    await tick(minutes(20));
    await tick(minutes(25));
    expect(resend.delivered).toHaveLength(1);
    const key = budgetAlertKey(s.org.id, dec1, s.owners[0]!.id, 0);
    expect(resend.requests).toEqual([key, key, key]);
    const [row] = await db.select().from(schema.budgetAlerts);
    expect(row).toMatchObject({ attempt: 0, keyMaybeTaken: true, sending: false });
    expect(row!.sentAt).not.toBeNull();
    expect(s.logText()).toMatch(/"message":"budget alert: another tick took over during the send/);
  });

  it("the lease runs from when the tick reaches the owner, not from the tick's start: one email", async () => {
    const { resend, tick } = await ticks();
    // Tick A started at T but reaches the owner at T+16, so it holds it until T+31.
    const a = tick(minutes(0), minutes(16));
    await resend.firstRequest;
    // Tick B at T+20 finds the owner held, and sends nothing.
    await tick(minutes(20));
    expect(resend.requests).toHaveLength(1);
    // A's 503: nothing reached Resend under its key, so the next attempt uses a new one.
    resend.release(new Response("{}", { status: 503 }));
    await a;
    await tick(minutes(25));
    await tick(minutes(30));
    expect(resend.delivered).toHaveLength(1);
  });
});

describe("budgetAlertEmail", () => {
  const firstTier = {
    paidInvoices: 0,
    maxCents: 5_000,
    next: { paidInvoices: 1, maxCents: 50_000 },
  };
  const status = (values: Partial<BudgetStatus>): BudgetStatus => ({
    period: { start: dec1, end: jan1 },
    ceilingCents: 5_000,
    tier: firstTier,
    tierLimited: null,
    projectedCents: 5_000,
    nextPeriodCents: 7_500,
    cappedLibraries: 0,
    projectionReached: true,
    nextPeriodReached: true,
    stopsGrowth: true,
    reached: true,
    ...values,
  });
  const email = (values: Partial<BudgetStatus>, webUrl = WEB) =>
    budgetAlertEmail({
      to: "owner@example.test",
      organizationName: "Acme",
      webUrl,
      status: status(values),
    }).text;

  it("says when the tier, not the owner, holds the limit, and how it rises", () => {
    const text = email({ tierLimited: firstTier }, `${WEB}/`);
    expect(text).toContain(
      "A new paid organization's limit is at most $50 until the first monthly invoice is paid.",
    );
    expect(text).toContain(`${WEB}/app/settings/billing`);
    expect(text).not.toContain("//app");
  });

  it("while a payment is failing, says how to restore the limit, and that it stops growth", () => {
    const pastDue = { paidInvoices: 3, maxCents: 5_000, next: null, pastDue: true };
    const text = email({ tier: pastDue, tierLimited: pastDue });
    expect(text).toContain(
      "The limit is at most $50 while a payment is failing; update the card in Settings, Billing to restore it.",
    );
    expect(text).toContain("What happens now: While a payment is failing, the limit stops growth.");
    expect(text).not.toContain("After that");
  });

  it("past the hold, names which bill reached the limit and says growth is indexed and billed", () => {
    const established = {
      paidInvoices: 1,
      maxCents: 50_000,
      next: { paidInvoices: 3, maxCents: 10_000_000 },
    };
    const thisPeriod = email({ tier: established, stopsGrowth: false, nextPeriodReached: false });
    expect(thisPeriod).toContain(
      "The projected bill for this billing period has reached the monthly spending limit.",
    );
    const nextOnly = email({ tier: established, stopsGrowth: false, projectionReached: false });
    expect(nextOnly).toContain(
      "At today's size, the next billing period's bill reaches the monthly spending limit.",
    );
    for (const text of [thisPeriod, nextOnly]) {
      expect(text).toContain(
        "What happens now: Shoko keeps indexing. New and grown documents are indexed and billed; the limit does not stop them. Everything indexed stays searchable. To lower the bill, delete or narrow a library, or sync it less often.",
      );
      expect(text).not.toMatch(/stops growth|not indexed|held back/);
    }
  });
});
