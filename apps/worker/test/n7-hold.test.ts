/**
 * Issue #201 and the review of #345: what the N7 hold bounds, and the spending-limit email
 * once it ends, as two properties checked over every sequence of the events that move them,
 * on the real engine, Stripe webhook handling and tick.
 *
 * 1. **Embedding.** Under the hold, what a period's syncs send the embedding model, in
 *    UTF-8 bytes of the texts it is sent (every chunk with its title, path and overlap),
 *    measured at the embedder itself, never passes `holdEmbedBytes(limit)`, whatever the
 *    shape of the documents (PoC E of the review of #345: 3,800-byte paths and lines just
 *    past the chunk size): a document that does not fit is left out with its indexed
 *    version kept, the library ends `limit_reached`, and something left out did not fit the
 *    room left. Past the hold every change is embedded.
 * 2. **The email.** After every tick, an owner whose organization's bill has reached the
 *    limit has an email sent this period since the hold last ended; between two emails to an
 *    owner a period started or the hold ended (one per stretch); and each email says what
 *    the limit does at the time it is sent.
 *
 * The rest of the hold's rule (growth and frequency against both bills) is walked with
 * Billing in `apps/web/test/limit-standing-sequences.test.ts`.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "@shoko/auth/email";
import { handleStripeEvent, holdEmbedBudget, type BillingWindow } from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { consumeCounter, peekCounter } from "@shoko/db/counters";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  createFakeEmbedder,
  createLibraryIndex,
  type Embedder,
  type IndexableDocument,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import {
  checkoutCompleted,
  fakeEvent,
  fakeInvoice,
  fakeStripeApi,
  fakeSubscription,
  invoiceFor,
} from "../../../packages/billing/test/support";
import { sendBudgetAlerts } from "../src/budget-alert";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary, makeOrg, silentLogger } from "./support";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  ({ db, close, truncateAll } = await setupTestDatabase());
});
afterEach(() => vi.useRealTimers());
afterAll(() => close());

const DAY = 86_400_000;
const HOUR = 3_600_000;
const GB = 1_000_000_000;
const PERIOD_DAYS = 30;
const FIRST_PERIOD = Date.parse("2026-12-01T00:00:00Z");
const LIMIT_CENTS = 5_000;

function sequences<E>(events: readonly E[], maxLength: number): E[][] {
  const out: E[][] = [[]];
  let frontier: E[][] = [[]];
  for (let n = 0; n < maxLength; n++) {
    frontier = frontier.flatMap((s) => events.map((e) => [...s, e]));
    out.push(...frontier);
  }
  return out;
}

const windowOf = (start: number): BillingWindow => ({
  start: new Date(start),
  end: new Date(start + PERIOD_DAYS * DAY),
});

// ---------------------------------------------------------------------------------------
// 1. Embedding under the hold
// ---------------------------------------------------------------------------------------

/**
 * The real index (over an in-memory turbopuffer) sends every write; its embedder counts the
 * UTF-8 bytes of each text it is sent. The memory index keeps what is indexed, to read back.
 */
class CountingIndex extends MemoryLibraryIndex {
  embedded = 0;
  private readonly fake = createFakeEmbedder();
  private readonly counting: Embedder = {
    provider: "fake",
    model: "fake",
    dimensions: this.fake.dimensions,
    embed: async (texts, kind) => {
      for (const t of texts) this.embedded += Buffer.byteLength(t, "utf8");
      return this.fake.embed(texts, kind);
    },
  };
  private readonly sender = createLibraryIndex({
    client: createMemoryTurbopuffer(),
    embedder: this.counting,
  });
  override embeddingBytes(document: IndexableDocument): number {
    return this.sender.embeddingBytes(document);
  }
  override async upsertDocuments(libraryId: string, documents: IndexableDocument[]) {
    await this.sender.upsertDocuments(libraryId, documents);
    return super.upsertDocuments(libraryId, documents);
  }
}

const DOC = 20_000;
/**
 * The room left in each period's budget when the walk reaches it: the period has already
 * embedded all but this much (the budget is 10 GB at $50; a test cannot embed that).
 */
const ROOM = 400_000;
/** PoC E: a path near the 4,000-byte key limit, sent with every chunk. */
const LONG_PATH = `${"p".repeat(3_790)}/`;
/**
 * Even documents are plain text; odd ones are PoC E's shape: a long path, and lines of one
 * character between lines one past the chunk size, so each 2 KB of content is three chunks.
 */
function shaped(id: string, round: number, bytes: number): { path: string; content: string } {
  const stamp = String(round).padStart(6, "0");
  if (Number(id.slice(1)) % 2 === 0) {
    return { path: `${id}.md`, content: `${stamp}${"x".repeat(bytes - 6)}` };
  }
  let content = `${stamp}\n`;
  while (content.length < bytes) content += `a\n${"y".repeat(2_001)}\n`;
  return { path: `${LONG_PATH}${id}.md`, content: content.slice(0, bytes) };
}
const EMBED_EVENTS = [
  "add a document",
  "grow a document",
  "rewrite every document",
  "delete a document",
  "first usage invoice paid",
  "next period",
] as const;
type EmbedEvent = (typeof EMBED_EVENTS)[number];

async function embedWalk(seq: readonly EmbedEvent[]) {
  await truncateAll();
  let periodStart = FIRST_PERIOD;
  let now = periodStart + 2 * DAY;
  vi.useFakeTimers({ toFake: ["Date"], now });
  const org = await makeOrg(db);
  await db.insert(schema.subscriptions).values({
    organizationId: org,
    plan: "paid",
    state: "active",
    spendCeilingCents: LIMIT_CENTS,
    currentPeriodStart: new Date(periodStart),
    currentPeriodEnd: windowOf(periodStart).end,
  });
  const budgetOf = (start: number) => holdEmbedBudget(org, windowOf(start), LIMIT_CENTS);
  const seed = async (start: number) => {
    const b = budgetOf(start);
    await consumeCounter(db, {
      key: b.key,
      windowMs: b.windowMs,
      max: b.maxBytes,
      amount: b.maxBytes - ROOM,
      now: new Date(start),
    });
  };
  await seed(periodStart);
  const lib = await makeLibrary(db, org, { status: "pending", syncFrequency: "daily" });
  const source = new FakeSource();
  let round = 0;
  const put = (id: string, bytes: number) => {
    const d = shaped(id, round, bytes);
    source.put(id, d.content, `v${round}`, d.path);
  };
  for (let i = 0; i < 4; i++) put(`d${i}`, DOC);
  let nextId = 4;
  const index = new CountingIndex();
  const deps = engineDeps(db, source, { index });
  let paidInvoices = 0;
  /** What the hold let the syncs of this period embed. */
  let heldEmbedded = 0;

  const sync = async (trail: string, trigger: "initial" | "manual") => {
    const hold = paidInvoices === 0;
    const before = index.embedded;
    const r = await runSyncSlice(deps, { organizationId: org, libraryId: lib.id, trigger });
    expect(r.outcome, trail).toBe("succeeded");
    if (hold) heldEmbedded += index.embedded - before;

    const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    const indexed = new Map(index.documents(lib.id).map((d) => [d.sourceId, d.content]));
    const leftOut = [...source.docs].filter(([id, d]) => indexed.get(id) !== d.content);
    // Deletions are always applied.
    for (const id of indexed.keys()) expect(source.docs.has(id), trail).toBe(true);
    if (!hold) {
      // Past the hold every change is embedded (the bound past it is #350's).
      expect(leftOut, trail).toEqual([]);
      expect(row!.status, trail).toBe("ready");
      return;
    }
    const b = budgetOf(periodStart);
    const used = (await peekCounter(db, b.key, b.windowMs, new Date(now))).count;
    // The bound: what this period embedded under the hold, and the counter says so.
    expect(heldEmbedded, trail).toBeLessThanOrEqual(ROOM);
    expect(used, trail).toBe(b.maxBytes - ROOM + heldEmbedded);
    expect(row!.status, trail).toBe(leftOut.length ? "limit_reached" : "ready");
    if (leftOut.length) {
      expect(row!.lastError, trail).toContain("titles and paths included");
      // Not left out while it fitted: something left out costs more than the room left.
      const roomLeft = b.maxBytes - used;
      expect(
        leftOut.some(
          ([sourceId, d]) =>
            index.embeddingBytes({ sourceId, path: d.path, content: d.content }) > roomLeft,
        ),
        `${trail}: left out with room for it`,
      ).toBe(true);
    }
  };

  await sync("initial", "initial");
  const done: EmbedEvent[] = [];
  for (const e of seq) {
    done.push(e);
    const trail = done.join(" > ");
    round++;
    now += HOUR;
    switch (e) {
      case "add a document":
        put(`d${nextId++}`, DOC);
        break;
      case "grow a document": {
        const first = [...source.docs.keys()][0];
        if (first) put(first, Buffer.byteLength(source.docs.get(first)!.content) + 10_000);
        break;
      }
      case "rewrite every document":
        for (const [id, d] of [...source.docs]) put(id, Buffer.byteLength(d.content));
        break;
      case "delete a document": {
        const first = [...source.docs.keys()][0];
        if (first) source.docs.delete(first);
        break;
      }
      case "first usage invoice paid":
        paidInvoices++;
        await db.insert(schema.billingPaidInvoices).values({
          stripeInvoiceId: `in_${org.slice(0, 8)}_${paidInvoices}`,
          organizationId: org,
          amountPaidCents: 600,
          paidAt: new Date(now),
        });
        break;
      case "next period":
        periodStart += PERIOD_DAYS * DAY;
        now = periodStart + HOUR;
        heldEmbedded = 0;
        await db
          .update(schema.subscriptions)
          .set({
            currentPeriodStart: new Date(periodStart),
            currentPeriodEnd: windowOf(periodStart).end,
          })
          .where(eq(schema.subscriptions.organizationId, org));
        await seed(periodStart);
        break;
    }
    vi.setSystemTime(now);
    await sync(trail, "manual");
  }
}

describe("N7: under the hold, embedding is bounded, changes included (review of #345)", () => {
  it("the reviewer's case: every document rewritten again and again embeds no more than the room", async () => {
    await embedWalk([
      "rewrite every document",
      "rewrite every document",
      "rewrite every document",
      "rewrite every document",
    ]);
    await embedWalk([
      "rewrite every document",
      "rewrite every document",
      "first usage invoice paid",
      "rewrite every document",
    ]);
  });

  it(`every sequence of up to 3 of: ${EMBED_EVENTS.join(", ")}`, { timeout: 900_000 }, async () => {
    const all = sequences(EMBED_EVENTS, 3);
    for (const seq of all) await embedWalk(seq);
    expect(all.length).toBe(1 + 6 + 36 + 216);
  });
});

// ---------------------------------------------------------------------------------------
// 2. The email, under the hold and past it
// ---------------------------------------------------------------------------------------

const EMAIL_EVENTS = [
  "grow past the limit",
  "shrink under it",
  "usage invoice paid",
  "payment fails",
  "payment recovers",
  "next period",
] as const;
type EmailEvent = (typeof EMAIL_EVENTS)[number];

interface Sent {
  at: number;
  key: string;
  text: string;
  hold: boolean;
}

async function emailWalk(seq: readonly EmailEvent[]) {
  await truncateAll();
  let periodStart = FIRST_PERIOD;
  let now = periodStart + 2 * DAY;
  const f = fixtures(db);
  const org = await f.organization("Acme");
  const owner = await f.user("Owner");
  await f.member(org.id, owner.id, "owner");
  const lib = await f.library(org.id, "docs");
  const setBytes = (bytes: number) =>
    db.update(schema.libraries).set({ storedBytes: bytes }).where(eq(schema.libraries.id, lib.id));
  await setBytes(1 * GB);

  const api = fakeStripeApi();
  const deps = { ...api.deps, now: () => new Date(now), logger: silentLogger };
  let status: "active" | "past_due" = "active";
  const putSubscription = () =>
    api.subscriptions.set(
      "sub_1",
      fakeSubscription({
        id: "sub_1",
        customer: "cus_1",
        status,
        organizationId: org.id,
        start: new Date(FIRST_PERIOD),
        periodStart: new Date(periodStart),
        periodEnd: windowOf(periodStart).end,
      }),
    );
  putSubscription();
  await db
    .insert(schema.subscriptions)
    .values({ organizationId: org.id, stripeCustomerId: "cus_1" });
  const apply = async (type: string, object: Record<string, unknown>) => {
    const r = await handleStripeEvent(db, fakeEvent(type, object), deps);
    expect(r.outcome).toBe("applied");
  };
  await apply(
    "checkout.session.completed",
    checkoutCompleted({ organizationId: org.id, customer: "cus_1", subscription: "sub_1" }),
  );

  const m = { paidInvoices: 0, pastDue: false, grown: false };
  const hold = () => m.paidInvoices === 0 || m.pastDue;
  /** Period starts and ends of the hold. */
  const boundaries: number[] = [periodStart];
  const sent: Sent[] = [];
  const send = async (message: EmailMessage) => {
    sent.push({ at: now, key: message.idempotencyKey ?? "", text: message.text, hold: hold() });
  };

  const tickAndCheck = async (trail: string) => {
    await sendBudgetAlerts(
      { db, logger: silentLogger, send, webUrl: "https://x", clock: () => new Date(now) },
      new Date(now),
    );
    const since = Math.max(...boundaries.filter((b) => b <= now));
    if (m.grown) {
      expect(
        sent.some((s) => s.at >= since),
        `${trail}: no email since the period started or the hold ended`,
      ).toBe(true);
    }
    for (let i = 1; i < sent.length; i++) {
      const a = sent[i - 1]!.at;
      const b = sent[i]!.at;
      expect(
        boundaries.some((x) => a < x && x <= b),
        `${trail}: two emails in one stretch`,
      ).toBe(true);
    }
    for (const s of sent) {
      if (s.hold) expect(s.text, trail).toMatch(/stops growth/);
      else {
        expect(s.text, trail).toMatch(/Shoko keeps indexing/);
        expect(s.text, trail).not.toMatch(/stops growth/);
      }
    }
    expect(new Set(sent.map((s) => s.key)).size, trail).toBe(sent.length);
  };

  await tickAndCheck("start");
  const done: EmailEvent[] = [];
  let invoice = 0;
  for (const e of seq) {
    done.push(e);
    const trail = done.join(" > ");
    const heldBefore = hold();
    now += HOUR;
    switch (e) {
      case "grow past the limit":
        await setBytes(60 * GB);
        m.grown = true;
        break;
      case "shrink under it":
        await setBytes(1 * GB);
        m.grown = false;
        break;
      case "usage invoice paid": {
        invoice++;
        const id = `in_usage_${invoice}`;
        api.invoices.set(
          id,
          fakeInvoice({ id, subscription: "sub_1", customer: "cus_1", paidAt: new Date(now) }),
        );
        await apply("invoice.paid", { ...invoiceFor("sub_1"), id });
        m.paidInvoices++;
        break;
      }
      case "payment fails":
        status = "past_due";
        putSubscription();
        await apply("customer.subscription.updated", { id: "sub_1", object: "subscription" });
        m.pastDue = true;
        break;
      case "payment recovers":
        status = "active";
        putSubscription();
        await apply("customer.subscription.updated", { id: "sub_1", object: "subscription" });
        m.pastDue = false;
        break;
      case "next period":
        periodStart += PERIOD_DAYS * DAY;
        now = periodStart + HOUR;
        putSubscription();
        await apply("customer.subscription.updated", { id: "sub_1", object: "subscription" });
        boundaries.push(periodStart);
        break;
    }
    if (heldBefore && !hold()) boundaries.push(now);
    await tickAndCheck(trail);
  }
  return sent;
}

describe("the spending-limit email past the hold (review of #345)", () => {
  it("the reviewer's PoC B: emailed under the hold, the first usage invoice is paid, emailed again", async () => {
    const sent = await emailWalk(["grow past the limit", "usage invoice paid"]);
    expect(sent.map((s) => s.hold)).toEqual([true, false]);
  });

  it("the reviewer's PoC A: an established organization's payment fails, then recovers", async () => {
    const sent = await emailWalk([
      "usage invoice paid",
      "payment fails",
      "grow past the limit",
      "payment recovers",
    ]);
    expect(sent.map((s) => s.hold)).toEqual([true, false]);
  });

  it(`every sequence of up to 4 of: ${EMAIL_EVENTS.join(", ")}`, { timeout: 900_000 }, async () => {
    const all = sequences(EMAIL_EVENTS, 4);
    for (const seq of all) await emailWalk(seq);
    expect(all.length).toBe(1 + 6 + 36 + 216 + 1296);
  });
});
