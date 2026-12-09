/**
 * Issue #376 (D33): each team's tool calls are counted per UTC day in Postgres, shared by
 * every mcp instance. Past its plan's daily number N (`plan_limits`), the team's calls are
 * paced, never refused for the day: a call within the pace runs and carries a note, a call
 * above it is answered at once with the note and a wait of at most 60 seconds. N unset (how
 * it ships) changes nothing.
 *
 * Every test goes through the real MCP handler, real Postgres and the in-memory turbopuffer.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Principal } from "@shoko/access";
import { schema, type Database } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { createSearchService, embedderResolver } from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import {
  CALLER_KEY,
  createConcurrencyLimiter,
  createShokoMcpHandler,
  createThroughputLimiter,
  createTokenBucket,
  PACED_MAX_WAIT_SECONDS,
  type ThroughputLimiter,
  type ThroughputOptions,
} from "../src/index";

const t = await setupTestDatabase();
const f = fixtures(t.db);
afterAll(() => t.close());

const search = createSearchService({
  client: createMemoryTurbopuffer(),
  embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
});

interface Result {
  text: string;
  /** The last content item: where the pacing note goes. */
  last: string;
  items: number;
  isError: boolean;
}

interface InstanceOptions {
  db?: Database;
  throughput?: ThroughputLimiter;
  rateLimiter?: ReturnType<typeof createTokenBucket> | null;
  grepConcurrency?: ReturnType<typeof createConcurrencyLimiter> | null;
}

/** One mcp instance: its own handler and in-memory state, the shared database. */
function instance(opts: InstanceOptions = {}) {
  const handler = createShokoMcpHandler({
    db: opts.db ?? t.db,
    search,
    rateLimiter: opts.rateLimiter ?? null,
    orgRateLimiter: null,
    grepConcurrency: opts.grepConcurrency ?? null,
    throughput: opts.throughput ?? limiter(),
  });
  return async (
    principal: Principal,
    name = "list_libraries",
    args: Record<string, unknown> = {},
  ): Promise<Result> => {
    const res = await handler.fetch(
      new Request("http://mcp.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
      {
        authInfo: {
          token: "t",
          clientId: "c",
          scopes: ["libraries:read"],
          extra: { [CALLER_KEY]: { principal, via: "api_key", clientId: "c" } },
        },
      },
    );
    const body = (await res.json()) as {
      result: { content: Array<{ text: string }>; isError?: boolean };
    };
    const content = body.result.content;
    return {
      text: content.map((c) => c.text).join("\n"),
      last: content.at(-1)!.text,
      items: content.length,
      isError: body.result.isError === true,
    };
  };
}

let clock = 0;
const limiter = (o: ThroughputOptions = {}) => createThroughputLimiter({ now: () => clock, ...o });

/** 10:00:00.000 UTC on 2026-12-03, the first millisecond of a minute. */
const DAY1 = Date.parse("2026-12-03T10:00:00.000Z");
const LAST_MS = Date.parse("2026-12-03T23:59:59.999Z");
const DAY2 = Date.parse("2026-12-04T00:00:00.000Z");

async function setPlan(plan: "free" | "paid", daily: number | null, pacedPerMinute = 10) {
  await t.db
    .insert(schema.planLimits)
    .values({ plan, dailyOperations: daily, pacedOperationsPerMinute: pacedPerMinute })
    .onConflictDoUpdate({
      target: schema.planLimits.plan,
      set: { dailyOperations: daily, pacedOperationsPerMinute: pacedPerMinute },
    });
}

/** The organization's operations counted for the UTC day of `at`. */
async function counted(organizationId: string, at = clock): Promise<number> {
  const day = new Date(at).toISOString().slice(0, 10);
  const { rows } = await t.db.execute<{ count: string }>(
    sql`SELECT count FROM counters WHERE key = ${`tool-calls:${day}:${organizationId}`}`,
  );
  return rows[0] ? Number(rows[0].count) : 0;
}

let a: Principal;
let a2: Principal;
let b: Principal;

beforeEach(async () => {
  await t.truncateAll();
  clock = DAY1;
  const [orgA, orgB] = [await f.organization("A"), await f.organization("B")];
  const [ownerA, ownerB] = [await f.user("a"), await f.user("b")];
  await f.member(orgA.id, ownerA.id, "owner");
  await f.member(orgB.id, ownerB.id, "owner");
  const bot = await f.agent(orgA.id, "bot");
  a = { type: "user", id: ownerA.id, organizationId: orgA.id };
  a2 = { type: "agent", id: bot.id, organizationId: orgA.id };
  b = { type: "user", id: ownerB.id, organizationId: orgB.id };
});

describe("counting operations per team and UTC day", () => {
  it("counts every call that reaches a tool, successful or not, once, across two instances", async () => {
    await setPlan("free", 1000);
    const one = instance();
    const two = instance();
    expect((await one(a)).isError).toBe(false);
    expect((await two(a2)).isError).toBe(false);
    // A library the caller cannot read: the tool ran and answered with an error.
    const denied = await one(a, "read", { library: "nope", path: "a.md" });
    expect(denied.isError).toBe(true);
    await two(a);
    expect(await counted(a.organizationId)).toBe(4);
    expect(await counted(b.organizationId)).toBe(0);
  });

  it("counts with N unset too, without waiting for the write", async () => {
    const call = instance();
    for (let i = 0; i < 3; i++) await call(a);
    await vi.waitFor(async () => expect(await counted(a.organizationId)).toBe(3));
  });

  it("does not count calls the per-second buckets or the grep limit refused", async () => {
    await setPlan("free", 1000);
    const limited = instance({
      rateLimiter: createTokenBucket({ capacity: 1, refillPerSecond: 0 }),
    });
    expect((await limited(a)).isError).toBe(false);
    const refused = await limited(a);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Rate limit reached");
    const busy = instance({ grepConcurrency: createConcurrencyLimiter(0) });
    const grep = await busy(a, "grep", { pattern: "x" });
    expect(grep.text).toContain("Too many grep calls");
    expect(await counted(a.organizationId)).toBe(1);
  });

  it("starts again at 00:00 UTC", async () => {
    await setPlan("free", 1000);
    const call = instance();
    clock = LAST_MS;
    await call(a);
    await call(a);
    clock = DAY2;
    await call(a);
    expect(await counted(a.organizationId, LAST_MS)).toBe(2);
    expect(await counted(a.organizationId, DAY2)).toBe(1);
  });
});

describe("with N unset", () => {
  it("nothing is paced and no result carries a note, whatever the count", async () => {
    // No row at all, then rows with no daily number: both mean no limit.
    const call = instance();
    for (let i = 0; i < 5; i++) {
      const r = await call(a);
      expect(r.isError).toBe(false);
      expect(r.items).toBe(1);
    }
    await setPlan("free", null, 1);
    await setPlan("paid", null, 1);
    const fresh = instance();
    for (let i = 0; i < 5; i++) {
      const r = await fresh(a);
      expect(r.isError).toBe(false);
      expect(r.text).not.toContain("throughput");
    }
    await vi.waitFor(async () => expect(await counted(a.organizationId)).toBe(10));
  });

  it("a count that never finishes does not hold the call", async () => {
    const hanging = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return (query: SQL) =>
            new PgDialect().sqlToQuery(query).sql.includes("INSERT INTO counters")
              ? new Promise(() => {})
              : target.execute(query);
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Database;
    const r = await instance({ db: hanging })(a);
    expect(r.isError).toBe(false);
    expect(r.items).toBe(1);
  });
});

describe("past N", () => {
  it("calls within the pace run and carry the note; one above it is answered at once with the wait", async () => {
    await setPlan("free", 3, 2);
    const call = instance();
    for (let i = 0; i < 3; i++) {
      const r = await call(a);
      expect(r.items).toBe(1);
      expect(r.text).not.toContain("throughput");
    }
    clock = DAY1 + 15_000; // 10:00:15
    const fourth = await call(a);
    expect(fourth.isError).toBe(false);
    expect(fourth.items).toBe(2);
    expect(fourth.last).toBe(
      "Shoko: your team has passed its daily throughput of 3 operations (tool calls), so its calls are slowed to 2 a minute until 00:00 UTC, in 14 h. The result above is complete. Make fewer, more targeted calls; if the slowdown blocks your task, tell your user.",
    );
    // The tool's own result comes first, unchanged; the note is a content item of its own.
    expect(fourth.text.indexOf("Shoko: your team")).toBeGreaterThan(0);
    expect((await call(a2)).isError).toBe(false); // the pace is the team's, every principal
    clock = DAY1 + 20_400; // 10:00:20.4
    const above = await call(a);
    expect(above.isError).toBe(true);
    expect(above.items).toBe(1);
    expect(above.text).toBe(
      "Shoko: your team has passed its daily throughput of 3 operations (tool calls), so its calls are slowed to 2 a minute until 00:00 UTC, in 14 h. This call did not run: retry it in 40 s.",
    );
    // A call that did not run is not an operation.
    expect(await counted(a.organizationId)).toBe(5);
    // The next minute it runs again.
    clock = DAY1 + 60_000;
    expect((await call(a)).isError).toBe(false);
    expect(await counted(a.organizationId)).toBe(6);
  });

  it("never asks for a wait longer than 60 seconds, and at least 1", async () => {
    await setPlan("free", 1, 1);
    const call = instance();
    await call(a); // the one operation of the day
    for (const [at, wait] of [
      [DAY1, 60], // the minute's first millisecond
      [DAY1 + 60_000 + 59_999, 1], // its last
      [DAY1 + 120_000 + 30_000, 30],
    ] as const) {
      clock = at;
      expect((await call(a)).isError).toBe(false); // the minute's one paced call
      const r = await call(a);
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(new RegExp(`retry it in ${wait} s\\.$`));
      expect(wait).toBeLessThanOrEqual(PACED_MAX_WAIT_SECONDS);
    }
  });

  it("is the team's own: another organization is not paced", async () => {
    await setPlan("free", 1, 1);
    const call = instance();
    await call(a);
    await call(a);
    expect((await call(a)).isError).toBe(true);
    const other = await call(b);
    expect(other.isError).toBe(false);
    expect(other.items).toBe(1);
  });

  it("is shared by every instance: the pace holds across two of them", async () => {
    await setPlan("free", 1, 2);
    const one = instance();
    const two = instance();
    await one(a); // N
    expect((await one(a)).isError).toBe(false);
    expect((await two(a)).isError).toBe(false);
    expect((await one(a)).isError).toBe(true);
    expect((await two(a)).isError).toBe(true);
    expect(await counted(a.organizationId)).toBe(3);
  });

  it("ends at 00:00 UTC: the last millisecond of the day is paced, the first of the next is not", async () => {
    await setPlan("free", 1, 1);
    const call = instance();
    clock = LAST_MS - 30_000;
    await call(a);
    clock = LAST_MS;
    const paced = await call(a);
    expect(paced.items).toBe(2);
    expect(paced.last).toContain("until 00:00 UTC, in 1 min.");
    expect((await call(a)).isError).toBe(true);
    clock = DAY2;
    const next = await call(a);
    expect(next.isError).toBe(false);
    expect(next.items).toBe(1);
  });

  it("states the time left in hours and minutes, rounded up", async () => {
    await setPlan("free", 1, 300);
    const call = instance();
    await call(a);
    for (const [at, left] of [
      [Date.parse("2026-12-03T00:00:00.000Z"), "in 24 h"],
      [Date.parse("2026-12-03T22:00:00.000Z"), "in 2 h"],
      [Date.parse("2026-12-03T22:59:00.001Z"), "in 1 h 1 min"],
      [Date.parse("2026-12-03T23:15:00.000Z"), "in 45 min"],
    ] as const) {
      clock = at;
      expect((await call(a)).last).toContain(`until 00:00 UTC, ${left}.`);
    }
  });

  it("formats N with thousands separators", async () => {
    await setPlan("free", 1500, 300);
    await t.db.execute(
      sql`INSERT INTO counters (key, window_start, count, expires_at)
          VALUES (${`tool-calls:2026-12-03:${a.organizationId}`}, ${new Date(DAY1).toISOString()}::timestamptz, 1500, ${new Date(DAY2 + 86_400_000).toISOString()}::timestamptz)`,
    );
    expect((await instance()(a)).last).toContain("daily throughput of 1,500 operations");
  });
});

describe("N is the plan's", () => {
  // The plan in force is isPaidRow's (@shoko/billing): paid while active or past due; any
  // other subscription, or none, is free. apps/mcp/test/throughput.test.ts checks the two agree.
  const rows: Array<[string, { plan: "free" | "paid"; state: string } | null, "free" | "paid"]> = [
    ["no subscription", null, "free"],
    ["free, active", { plan: "free", state: "active" }, "free"],
    ["paid, active", { plan: "paid", state: "active" }, "paid"],
    ["paid, past due", { plan: "paid", state: "past_due" }, "paid"],
    ["paid, canceled", { plan: "paid", state: "canceled" }, "free"],
    ["paid, incomplete", { plan: "paid", state: "incomplete" }, "free"],
  ];
  for (const [label, subscription, inForce] of rows) {
    it(`${label}: the ${inForce} plan's N applies`, async () => {
      await setPlan("free", 1, 300);
      await setPlan("paid", 2, 300);
      if (subscription) {
        await t.db.insert(schema.subscriptions).values({
          organizationId: a.organizationId,
          plan: subscription.plan,
          state: subscription.state as "active",
        });
      }
      const call = instance();
      await call(a);
      expect((await call(a)).items).toBe(inForce === "free" ? 2 : 1);
      expect((await call(a)).items).toBe(2);
    });
  }

  it("a plan without a row has no daily limit", async () => {
    await setPlan("free", 1, 1);
    await t.db
      .insert(schema.subscriptions)
      .values({ organizationId: a.organizationId, plan: "paid" });
    const call = instance();
    for (let i = 0; i < 3; i++) expect((await call(a)).items).toBe(1);
  });

  it("a change of N reaches a running instance within a minute", async () => {
    const call = instance();
    await call(a);
    await setPlan("free", 1, 1);
    clock = DAY1 + 59_000;
    expect((await call(a)).items).toBe(1); // still the plan read a minute ago
    clock = DAY1 + 60_000;
    expect((await call(a)).items).toBe(2);
  });
});

describe("when Postgres fails", () => {
  it("the call runs as if N were unset, and the failure is reported", async () => {
    await setPlan("free", 1, 1);
    const failing = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === "execute") return () => Promise.reject(new Error("db down (execute)"));
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Database;
    const onError = vi.fn();
    const throughput = limiter({ onError });
    const r = await instance({ db: failing, throughput })(a);
    expect(r.items).toBe(1);
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(String(onError.mock.calls[0]![0])).toContain("db down");
  });

  it("a failed count past a known N still lets the call run", async () => {
    await setPlan("free", 1, 1);
    const onError = vi.fn();
    const throughput = limiter({ onError });
    const ok = instance({ throughput });
    await ok(a); // reads and caches the plan
    let calls = 0;
    const failing = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return () => {
            calls++;
            throw new Error("db down (sync)");
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Database;
    const r = await instance({ db: failing, throughput })(a);
    expect(r.isError).toBe(false);
    expect(calls).toBeGreaterThan(0);
    expect(onError).toHaveBeenCalled();
  });
});

describe("when only the pace's counter fails", () => {
  it("a call past N runs with the note, and the failure is reported", async () => {
    await setPlan("free", 1, 1);
    const pacingFails = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return (query: SQL) =>
            new PgDialect()
              .sqlToQuery(query)
              .params.some((p) => typeof p === "string" && p.startsWith("tool-pace:"))
              ? Promise.reject(new Error("db down (pace)"))
              : target.execute(query);
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Database;
    const onError = vi.fn();
    const call = instance({ db: pacingFails, throughput: limiter({ onError }) });
    await call(a);
    for (let i = 0; i < 2; i++) {
      const r = await call(a);
      expect(r.isError).toBe(false);
      expect(r.items).toBe(2);
    }
    expect(onError).toHaveBeenCalledTimes(2);
    expect(String(onError.mock.calls[0]![0])).toContain("db down (pace)");
  });
});

describe("what is reported", () => {
  it("paced calls are counted by outcome at most once a minute, with no organization", async () => {
    await setPlan("free", 1, 1);
    const onPaced = vi.fn();
    const call = instance({ throughput: limiter({ onPaced }) });
    await call(a);
    await call(a); // paced, ran: the first report
    await call(a); // paced, did not run
    clock = DAY1 + 60_000;
    await call(a); // a minute later: the second report
    expect(onPaced.mock.calls).toEqual([[{ ran: 1, waited: 0 }], [{ ran: 1, waited: 1 }]]);
  });
});
