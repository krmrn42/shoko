/**
 * Issue #376: the MCP service paces a team's calls past its plan's daily throughput, and
 * logs paced calls as counts, with no organization and no arguments. Through the real app,
 * an agent API key and real Postgres. Also: the plan the pacing reads is the one billing
 * says is in force (`isPaidRow`), for every plan and subscription state.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAgentApiKey } from "@shoko/auth";
import { isPaidRow } from "@shoko/billing";
import { parseConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { createThroughputLimiter } from "@shoko/mcp-tools";
import { createSearchService, embedderResolver } from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { createMcpApp } from "../src/app";

const MCP = "http://localhost:3996";
const t = await setupTestDatabase();
await t.truncateAll();
afterAll(() => t.close());
// Midday, the first second of a minute: the day and the minute's pace are the same for every call.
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
const lines: Array<Record<string, unknown>> = [];
const app = createMcpApp({
  config,
  db: t.db,
  logger: createLogger("mcp", "warn", {}, (line) => lines.push(JSON.parse(line))),
  search: createSearchService({
    client: createMemoryTurbopuffer(),
    embedderFor: embedderResolver({ provider: "fake", model: "fake", dimensions: 512 }),
  }),
  rateLimiter: null,
});
const f = fixtures(t.db);

let key: string;
let organizationId: string;
beforeAll(async () => {
  const org = await f.organization("Paced Org");
  organizationId = org.id;
  const agent = await f.agent(org.id, "busy-bot");
  ({ key } = await createAgentApiKey(t.db, config.auth.apiKeyPepper, {
    organizationId: org.id,
    agentIdentityId: agent.id,
  }));
  await t.db
    .insert(schema.planLimits)
    .values({ plan: "free", dailyOperations: 1, pacedOperationsPerMinute: 1 });
});

async function glob(pattern: string) {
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
      params: { name: "glob", arguments: { pattern } },
    }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  return { texts: body.result.content.map((c) => c.text), isError: body.result.isError === true };
}

describe("past the plan's daily throughput", () => {
  it("paces the team's calls with a note, and logs counts without the organization", async () => {
    const first = await glob("**/heron-*.md");
    expect(first.texts.join("\n")).not.toContain("throughput");
    const paced = await glob("**/heron-*.md");
    expect(paced.isError).toBe(false);
    expect(paced.texts.at(-1)).toMatch(
      /^Shoko: your team has passed its daily throughput of 1 operations \(tool calls\), so its calls are slowed to 1 a minute until 00:00 UTC, in 12 h\./,
    );
    const waiting = await glob("**/heron-*.md");
    expect(waiting.isError).toBe(true);
    expect(waiting.texts).toHaveLength(1);
    expect(waiting.texts[0]).toMatch(/This call did not run: retry it in 60 s\.$/);

    const logged = lines.filter((l) => l.message === "tool calls paced");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      severity: "WARN",
      service: "mcp",
      paced: { ran: 1, waited: 0 },
    });
    const all = JSON.stringify(lines);
    expect(all).not.toContain("heron");
    expect(all).not.toContain(organizationId);
  });
});

describe("the plan in force", () => {
  const plans = schema.plan.enumValues;
  const states = schema.subscriptionState.enumValues;
  const cases = [null, ...plans.flatMap((plan) => states.map((state) => ({ plan, state })))];
  it.each(cases.map((c) => [c ? `${c.plan}, ${c.state}` : "no subscription", c] as const))(
    "%s: paced by the free plan's N exactly when billing says it is not paid",
    async (_label, subscription) => {
      await t.db
        .insert(schema.planLimits)
        .values({ plan: "free", dailyOperations: 1, pacedOperationsPerMinute: 300 })
        .onConflictDoUpdate({
          target: schema.planLimits.plan,
          set: { dailyOperations: 1, pacedOperationsPerMinute: 300 },
        });
      const org = await f.organization("Plan Org");
      if (subscription) {
        await t.db.insert(schema.subscriptions).values({ organizationId: org.id, ...subscription });
      }
      const limiter = createThroughputLimiter();
      await limiter.admit(t.db, org.id);
      const second = await limiter.admit(t.db, org.id);
      const paced = second.run && second.note !== null;
      expect(paced).toBe(!isPaidRow(subscription));
    },
  );
});
