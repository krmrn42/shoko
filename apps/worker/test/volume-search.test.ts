/**
 * D33, issue #374, "search never stops": a library held by either volume limit (updates a
 * period, text stored) still answers `search`, `grep` and `read` from its indexed version,
 * through the real MCP handler, over the index the real engine wrote.
 *
 * The MCP tools are imported from their package's source, as apps/web's tests import
 * packages/auth's helpers: the worker does not depend on them, only this test does.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Principal } from "@shoko/access";
import { loadVolumeLimits, VOLUME_SWITCHES } from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  embedderResolver,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { CALLER_KEY, createShokoMcpHandler } from "../../../packages/mcp-tools/src/index";
import { runSyncSlice } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary } from "./support";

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

const MB = 1_000_000;
const ON = { ...VOLUME_SWITCHES, freeUpdatesEnforced: true };

async function call(
  principal: Principal,
  search: ReturnType<typeof createSearchService>,
  name: string,
  args: Record<string, unknown>,
) {
  const handler = createShokoMcpHandler({
    db,
    search,
    rateLimiter: null,
    orgRateLimiter: null,
    grepConcurrency: null,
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
  const body = JSON.parse(json) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  return {
    text: body.result.content.map((c) => c.text).join("\n"),
    isError: !!body.result.isError,
  };
}

describe.each(["updates", "text stored"] as const)("a library held by the %s limit", (limit) => {
  it("answers search, grep and read from its indexed version", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-11-10T12:00:00Z") });
    const f = fixtures(db);
    const org = await f.organization();
    const owner = await f.user("owner");
    await f.member(org.id, owner.id, "owner");
    const principal: Principal = { type: "user", id: owner.id, organizationId: org.id };

    const tp = createMemoryTurbopuffer();
    const index = createLibraryIndex({ client: tp, embedder: createFakeEmbedder() });
    const search = createSearchService({
      client: tp,
      embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
    });
    const source = new FakeSource();
    source.put("guide", "# Deploy guide\n\nRelease with the blue lever.\n");
    const lib = await makeLibrary(db, org.id, { name: "handbook", status: "pending" });
    const deps = engineDeps(db, source, { index: index as never, volumeSwitches: ON });
    const req = { organizationId: org.id, libraryId: lib.id };
    expect((await runSyncSlice(deps, { ...req, trigger: "initial" })).outcome).toBe("succeeded");

    if (limit === "updates") {
      const { updates } = await loadVolumeLimits(db, org.id, new Date(), ON);
      await consumeCounter(db, {
        key: updates.counter.key,
        windowMs: updates.counter.windowMs,
        max: Number.MAX_SAFE_INTEGER,
        amount: 100 * MB,
      });
      // Changed, same size: an update, which the used-up limit holds back.
      source.put("guide", "# Deploy guide\n\nRelease with the red lever.\n", "v2");
    } else {
      const [{ stored } = { stored: 0 }] = await db
        .select({ stored: schema.libraries.storedBytes })
        .from(schema.libraries)
        .where(eq(schema.libraries.id, lib.id))
        .then((r) => r.map((x) => ({ stored: x.stored })));
      await makeLibrary(db, org.id, { status: "ready", storedBytes: 100 * MB - stored });
      // Changed and grown: the full storage holds it back.
      source.put("guide", "# Deploy guide\n\nRelease with the red lever, then wait.\n", "v2");
    }
    vi.setSystemTime(Date.now() + 60 * 60_000);
    expect((await runSyncSlice(deps, { ...req, trigger: "scheduled" })).outcome).toBe("succeeded");
    const [held] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(held!.status).toBe("limit_reached");
    expect(held!.lastError).toMatch(limit === "updates" ? /did not index 1 document\b/ : /full/);

    const found = await call(principal, search, "search", {
      query: "blue lever",
      library: "handbook",
    });
    expect(found.isError).toBe(false);
    expect(found.text).toContain("handbook:guide.md");
    const grep = await call(principal, search, "grep", { pattern: "lever", library: "handbook" });
    expect(grep.text).toContain("Release with the blue lever.");
    expect(grep.text).not.toContain("red");
    const read = await call(principal, search, "read", { library: "handbook", path: "guide.md" });
    expect(read.isError).toBe(false);
    expect(read.text).toContain("Release with the blue lever.");
  });
});
