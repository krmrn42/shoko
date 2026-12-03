/**
 * Issue #354: the MCP service logs refused query embeddings as counts by reason, with no
 * query text and no organization, so `watch` can see saturation. Through the real app, an
 * agent API key, real Postgres, the in-memory turbopuffer and the fake embedder.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAgentApiKey } from "@shoko/auth";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { consumeCounter } from "@shoko/db/counters";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { QUERY_EMBED_DAILY_TOKENS } from "@shoko/mcp-tools";
import {
  createFakeEmbedder,
  createLibraryIndex,
  createSearchService,
  embedderResolver,
} from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { createMcpApp } from "../src/app";

const MCP = "http://localhost:3997";
const t = await setupTestDatabase();
await t.truncateAll();
afterAll(() => t.close());
// The daily bound is per UTC day: run at midday so the counter and the limiter agree.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
afterAll(() => vi.useRealTimers());
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  MCP_PUBLIC_URL: MCP,
});
const tp = createMemoryTurbopuffer();
const lines: Array<Record<string, unknown>> = [];
const app = createMcpApp({
  config,
  db: t.db,
  logger: createLogger("mcp", "warn", {}, (line) => lines.push(JSON.parse(line))),
  search: createSearchService({
    client: tp,
    embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
  }),
  rateLimiter: null,
});
const f = fixtures(t.db);

let key: string;
let organizationId: string;
beforeAll(async () => {
  const org = await f.organization("Refusals Org");
  organizationId = org.id;
  const agent = await f.agent(org.id, "search-bot");
  const library = await f.library(org.id, "handbook");
  const group = await f.group(org.id, "bots");
  await f.addToGroup(org.id, group.id, "agent", agent.id);
  await f.grant(org.id, group.id, library.id);
  await createLibraryIndex({ client: tp, embedder: createFakeEmbedder() }).upsertDocuments(
    library.id,
    [{ sourceId: "s", path: "docs/setup.md", content: "Install with pnpm install.\n" }],
  );
  ({ key } = await createAgentApiKey(t.db, config.auth.apiKeyPepper, {
    organizationId: org.id,
    agentIdentityId: agent.id,
  }));
});

async function search(query: string) {
  const res = await app.request(`${MCP}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "search", arguments: { query } },
    }),
  });
  const body = (await res.json()) as { result: { content: Array<{ text: string }> } };
  return body.result.content[0]!.text;
}

describe("refused query embeddings", () => {
  it("are logged as counts by reason, without the query or the organization", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await consumeCounter(t.db, {
      key: `query-embed-tokens:${day}:${organizationId}`,
      windowMs: 26 * 60 * 60_000,
      max: QUERY_EMBED_DAILY_TOKENS,
      amount: QUERY_EMBED_DAILY_TOKENS,
    });
    expect(await search("secret plans for heron")).toContain("semantic search allowance");
    expect(await search("secret plans for heron")).toContain("semantic search allowance");

    const refused = lines.filter((l) => l.message === "query embeddings refused");
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({
      severity: "WARN",
      service: "mcp",
      refused: { daily: 1, organization: 0, busy: 0 },
    });
    const all = JSON.stringify(lines);
    expect(all).not.toContain("heron");
    expect(all).not.toContain(organizationId);
  });
});
