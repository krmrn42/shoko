/**
 * Activation metric: successful tool calls are counted per organization, day, tool and
 * principal type in `mcp_tool_days`, never with what was asked, and never in the way of the
 * call itself.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { Principal } from "@shoko/access";
import { schema, type Database } from "@shoko/db";
import { recordToolCall } from "@shoko/db/tool-calls";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { createSearchService, embedderResolver } from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { CALLER_KEY, createShokoMcpHandler, createTokenBucket } from "../src/index";

const search = createSearchService({
  client: createMemoryTurbopuffer(),
  embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
});
const t = await setupTestDatabase();
const f = fixtures(t.db);
afterAll(() => t.close());

let orgId: string;
let agent: Principal;
let owner: Principal;

beforeAll(async () => {
  await t.truncateAll();
  const org = await f.organization("A");
  const user = await f.user("owner");
  await f.member(org.id, user.id, "owner");
  const bot = await f.agent(org.id, "bot");
  orgId = org.id;
  owner = { type: "user", id: user.id, organizationId: org.id };
  agent = { type: "agent", id: bot.id, organizationId: org.id };
});

async function callTool(
  principal: Principal,
  name: string,
  args: Record<string, unknown>,
  opts: { db?: Database; onActivityError?: (e: unknown) => void; limited?: boolean } = {},
) {
  const handler = createShokoMcpHandler({
    db: opts.db ?? t.db,
    search,
    rateLimiter: opts.limited ? createTokenBucket({ capacity: 0, refillPerSecond: 0 }) : null,
    orgRateLimiter: null,
    grepConcurrency: null,
    ...(opts.onActivityError ? { onActivityError: opts.onActivityError } : {}),
  });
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
  const raw = await res.text();
  const json = raw.startsWith("event:")
    ? raw
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .pop()!
    : raw;
  return (JSON.parse(json) as { result: { isError?: boolean } }).result;
}

const rows = () => t.db.select().from(schema.mcpToolDays).orderBy(schema.mcpToolDays.tool);

describe("recordToolCall", () => {
  it("adds one row per org, day, tool and principal type and increments it", async () => {
    await t.truncateAll();
    const org = await f.organization("U");
    const first = new Date("2026-03-01T10:00:00Z");
    const later = new Date("2026-03-01T18:30:00Z");
    const base = { organizationId: org.id, tool: "grep", principalType: "agent" as const };
    await recordToolCall(t.db, { ...base, now: first });
    await recordToolCall(t.db, { ...base, now: later });
    await recordToolCall(t.db, { ...base, principalType: "user", now: later });
    await recordToolCall(t.db, { ...base, now: new Date("2026-03-02T00:00:01Z") });
    const all = await rows();
    expect(all.map((r) => [r.day, r.principalType, r.calls])).toEqual([
      ["2026-03-01", "agent", 2],
      ["2026-03-01", "user", 1],
      ["2026-03-02", "agent", 1],
    ]);
    const day1 = all.find((r) => r.day === "2026-03-01" && r.principalType === "agent")!;
    expect(day1.firstCallAt).toEqual(first);
    expect(day1.lastCallAt).toEqual(later);
  });

  it("does not lose counts under concurrency", async () => {
    await t.truncateAll();
    const org = await f.organization("C");
    await Promise.all(
      Array.from({ length: 20 }, () =>
        recordToolCall(t.db, { organizationId: org.id, tool: "read", principalType: "agent" }),
      ),
    );
    expect((await rows())[0]!.calls).toBe(20);
  });
});

describe("tool calls through the MCP handler", () => {
  it("counts successes by tool and principal type, and nothing about the arguments", async () => {
    await t.truncateAll();
    await beforeAll_reset();
    const secret = "needle-9f3a-do-not-store";
    await callTool(agent, "list_libraries", {});
    await callTool(agent, "list_libraries", {});
    await callTool(owner, "glob", { pattern: `**/${secret}*` });
    await vi.waitFor(async () => expect(await rows()).toHaveLength(2));
    await vi.waitFor(async () =>
      expect(
        (await rows()).map((r) => [r.tool, r.principalType, r.organizationId === orgId, r.calls]),
      ).toEqual([
        ["glob", "user", true, 1],
        ["list_libraries", "agent", true, 2],
      ]),
    );
    // Nothing the caller asked for is anywhere in the table.
    const dump = await t.db.execute<{ t: string }>(sql`SELECT t::text FROM mcp_tool_days t`);
    expect(JSON.stringify(dump.rows)).not.toContain("needle");
    expect(Object.keys(schema.mcpToolDays)).not.toEqual(
      expect.arrayContaining(["query", "pattern", "path", "args"]),
    );
  });

  it("does not count a call that returned an error", async () => {
    await t.truncateAll();
    await beforeAll_reset();
    // A library the caller cannot read is a tool error.
    const denied = await callTool(agent, "read", {
      library: "does-not-exist",
      path: "a.md",
    });
    expect(denied.isError).toBe(true);
    const limited = await callTool(agent, "list_libraries", {}, { limited: true });
    expect(limited.isError).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(await rows()).toHaveLength(0);
  });

  it("a failing counter write neither slows nor fails the call, and is reported", async () => {
    await t.truncateAll();
    await beforeAll_reset();
    const failing = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === "insert") {
          const builder = {
            values: () => builder,
            onConflictDoUpdate: () => Promise.reject(new Error("db down (insert)")),
          };
          return () => builder;
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Database;
    const onActivityError = vi.fn();
    const result = await callTool(agent, "list_libraries", {}, { db: failing, onActivityError });
    expect(result.isError).toBeUndefined();
    await vi.waitFor(() => expect(onActivityError).toHaveBeenCalledTimes(1));
    expect(String(onActivityError.mock.calls[0]![0])).toContain("db down");

    const throwing = new Proxy(t.db, {
      get(target, prop, receiver) {
        if (prop === "insert")
          return () => {
            throw new Error("sync failure");
          };
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Database;
    const second = await callTool(agent, "list_libraries", {}, { db: throwing, onActivityError });
    expect(second.isError).toBeUndefined();
    await vi.waitFor(() => expect(onActivityError).toHaveBeenCalledTimes(2));
  });
});

/** truncateAll removes the fixtures; recreate them for each test that needs them. */
async function beforeAll_reset() {
  const org = await f.organization("A");
  const user = await f.user("owner");
  await f.member(org.id, user.id, "owner");
  const bot = await f.agent(org.id, "bot");
  orgId = org.id;
  owner = { type: "user", id: user.id, organizationId: org.id };
  agent = { type: "agent", id: bot.id, organizationId: org.id };
}
