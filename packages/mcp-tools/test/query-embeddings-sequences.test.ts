/**
 * Issue #354, the invariant of the daily bound, over every sequence of up to 3 events
 * (`shoko-testing`: a limit several inputs move). Real Postgres, embedders that count what
 * they receive, three limiters standing for three mcp instances on one database.
 *
 * After every step, for every (organization, UTC day):
 * - the counter equals the sum of `queryTokenCount` over that day's successful sends, and
 *   is within the bound;
 * - a step that was refused or failed left every counter as it was;
 * - an embedder received a query only on a step whose count was taken (refused steps send
 *   nothing; a failed send's count is given back).
 */
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { setupTestDatabase } from "@shoko/db/testing";
import {
  createFakeEmbedder,
  EmbeddingRateLimitedError,
  QueryEmbeddingLimitError,
  type Embedder,
} from "@shoko/search";
import {
  createQueryEmbeddingLimiter,
  queryTokenCount,
  type QueryEmbeddingLimiter,
} from "../src/index";

const t = await setupTestDatabase();
afterAll(() => t.close());

const QUERY = "pnpm install";
const COST = queryTokenCount(QUERY);
/** Two sends a day: the third success of a day is refused by the bound. */
const BOUND = 2 * COST;
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const DAY_MS = 24 * 60 * 60_000;
const RETRY_AFTER_MS = 30_000;

type Behaviour = "ok" | "fail" | "429";

function embedder(
  behaviour: Behaviour,
  received: string[],
  retryAfterMs = RETRY_AFTER_MS,
): Embedder {
  const fake = createFakeEmbedder();
  return {
    ...fake,
    embed: async (texts, kind) => {
      received.push(...texts);
      if (behaviour === "fail") throw new Error("socket hang up");
      if (behaviour === "429") {
        throw new EmbeddingRateLimitedError("Voyage embeddings failed (429)", retryAfterMs);
      }
      return fake.embed(texts, kind);
    },
  };
}

type Event =
  | { name: string; org: "A" | "B"; instance: 0 | 1 | 2; behaviour: Behaviour }
  | { name: string; clock: "minute" | "day" };

const EVENTS: Event[] = [
  { name: "A embeds on instance 1", org: "A", instance: 0, behaviour: "ok" },
  { name: "A embeds on instance 2", org: "A", instance: 1, behaviour: "ok" },
  { name: "A's embedding fails", org: "A", instance: 0, behaviour: "fail" },
  { name: "A's embedding gets a 429", org: "A", instance: 1, behaviour: "429" },
  // Instance 3's minute is held by a 429 at the start of every sequence (for 60 s).
  { name: "A on instance 3, whose minute refuses", org: "A", instance: 2, behaviour: "ok" },
  { name: "B embeds", org: "B", instance: 0, behaviour: "ok" },
  { name: "clock +60 s", clock: "minute" },
  { name: "clock to the next UTC day", clock: "day" },
];

function sequences(maxLength: number): Event[][] {
  const out: Event[][] = [];
  const walk = (prefix: Event[]) => {
    if (prefix.length > 0) out.push(prefix);
    if (prefix.length === maxLength) return;
    for (const e of EVENTS) walk([...prefix, e]);
  };
  walk([]);
  return out;
}

async function counters(): Promise<Map<string, number>> {
  const { rows } = await t.db.execute<{ key: string; count: string }>(
    sql`SELECT key, count FROM counters WHERE key LIKE 'query-embed-tokens:%'`,
  );
  return new Map(rows.filter((r) => Number(r.count) !== 0).map((r) => [r.key, Number(r.count)]));
}

const keyOf = (org: string, at: number) =>
  `query-embed-tokens:${new Date(at).toISOString().slice(0, 10)}:${org}`;

describe("the daily bound's invariant", () => {
  it("holds after every step of every sequence of up to 3 events", async () => {
    const all = sequences(3);
    expect(all).toHaveLength(8 + 8 ** 2 + 8 ** 3);
    for (const sequence of all) {
      const label = sequence.map((e) => e.name).join(" → ");
      await t.db.execute(sql`DELETE FROM counters`);
      let now = T0;
      const limiters: QueryEmbeddingLimiter[] = [0, 1, 2].map(() =>
        createQueryEmbeddingLimiter({ dailyTokens: BOUND, now: () => now }),
      );
      // Hold instance 3's minute: a 429 blocks it for 60 s (its count is given back).
      const setup: string[] = [];
      await expect(
        limiters[2]!.embed({
          db: t.db,
          organizationId: "A",
          embedder: embedder("429", setup, 60_000),
          query: QUERY,
        }),
      ).rejects.toBeInstanceOf(EmbeddingRateLimitedError);
      expect(await counters(), label).toEqual(new Map());

      // The model: successful sends per (organization, day), and each instance's hold.
      const sent = new Map<string, number>();
      const heldUntil = [0, 0, now + 60_000];

      for (const [i, event] of sequence.entries()) {
        const step = `${label} (step ${i + 1})`;
        const before = await counters();
        if ("clock" in event) {
          now = event.clock === "minute" ? now + 60_000 : Math.floor(now / DAY_MS + 1) * DAY_MS;
          expect(await counters(), step).toEqual(before);
          continue;
        }
        const received: string[] = [];
        const key = keyOf(event.org, now);
        const overBound = (sent.get(key) ?? 0) + COST > BOUND;
        const held = now < heldUntil[event.instance]!;
        const result = await limiters[event.instance]!.embed({
          db: t.db,
          organizationId: event.org,
          embedder: embedder(event.behaviour, received),
          query: QUERY,
        }).then(
          (vector) => ({ vector }),
          (error: unknown) => ({ error }),
        );

        if (overBound || held) {
          // Refused before anything was sent, by the day first, then by the minute.
          expect("error" in result && result.error, step).toBeInstanceOf(QueryEmbeddingLimitError);
          expect((result as { error: QueryEmbeddingLimitError }).error.reason, step).toMatch(
            overBound ? /semantic search allowance/ : /busy/,
          );
          expect(received, step).toEqual([]);
          expect(await counters(), step).toEqual(before);
        } else if (event.behaviour === "ok") {
          expect("vector" in result, step).toBe(true);
          expect(received, step).toEqual([QUERY]);
          sent.set(key, (sent.get(key) ?? 0) + COST);
        } else {
          // Sent, failed, given back.
          expect("error" in result && result.error, step).not.toBeInstanceOf(
            QueryEmbeddingLimitError,
          );
          expect(received, step).toEqual([QUERY]);
          expect(await counters(), step).toEqual(before);
          if (event.behaviour === "429") heldUntil[event.instance] = now + RETRY_AFTER_MS;
        }

        const after = await counters();
        expect(after, step).toEqual(sent);
        for (const count of after.values()) expect(count, step).toBeLessThanOrEqual(BOUND);
      }
    }
  });
});
