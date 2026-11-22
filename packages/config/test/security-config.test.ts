/** Configuration added by the security review fixes (kb/security-review.md). */
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  FREE_EMBED_RESERVE_BYTES,
  FREE_PERSON_DAILY_EMBED_BYTES,
  parseConfig,
} from "../src/index";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  BETTER_AUTH_SECRET: "x".repeat(40),
  WORKER_SHARED_SECRET: "y".repeat(20),
  TURBOPUFFER_API_KEY: "tpuf_test",
};
const production = {
  ...base,
  NODE_ENV: "production",
  EMBEDDING_PROVIDER: "voyage",
  VOYAGE_API_KEY: "pa-test",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

describe("L6: trusted proxy hops", () => {
  it("defaults to 0 (Cloud Run reached directly) and accepts 0 to 5", () => {
    expect(parseConfig(base).web.trustedProxyHops).toBe(0);
    expect(parseConfig({ ...base, TRUSTED_PROXY_HOPS: "1" }).web.trustedProxyHops).toBe(1);
    expect(() => parseConfig({ ...base, TRUSTED_PROXY_HOPS: "-1" })).toThrow(ConfigError);
    expect(() => parseConfig({ ...base, TRUSTED_PROXY_HOPS: "9" })).toThrow(ConfigError);
  });
});

describe("H2: free-plan budget and queue", () => {
  it("defaults the daily free embedding budget to 200 MB", () => {
    expect(parseConfig(base).freeDailyEmbedBytes).toBe(200_000_000);
    expect(parseConfig({ ...base, FREE_DAILY_EMBED_BYTES: "500000000" }).freeDailyEmbedBytes).toBe(
      500_000_000,
    );
    expect(() => parseConfig({ ...base, FREE_DAILY_EMBED_BYTES: "0" })).toThrow(ConfigError);
  });

  it("refuses a global budget one person's allowance and the reserve could use up (N3)", () => {
    const floor = FREE_PERSON_DAILY_EMBED_BYTES + FREE_EMBED_RESERVE_BYTES;
    expect(floor).toBe(175_000_000);
    expect(() => parseConfig({ ...base, FREE_DAILY_EMBED_BYTES: String(floor) })).toThrow(
      /FREE_DAILY_EMBED_BYTES: must be more than 175000000/,
    );
    expect(() => parseConfig({ ...base, FREE_DAILY_EMBED_BYTES: "1000" })).toThrow(ConfigError);
    expect(parseConfig({ ...base, FREE_DAILY_EMBED_BYTES: String(floor + 1) })).toBeTruthy();
  });

  it("reads the optional free-plan queue next to the normal one", () => {
    const tasks = {
      ...base,
      GCP_PROJECT_ID: "p",
      TASKS_QUEUE: "sync-jobs",
      TASKS_INVOKER_SA: "sa@p.iam.gserviceaccount.com",
    };
    expect(parseConfig(tasks).cloudTasks?.freeQueue ?? null).toBeNull();
    expect(
      parseConfig({ ...tasks, TASKS_QUEUE_FREE: "sync-jobs-free" }).cloudTasks?.freeQueue,
    ).toBe("sync-jobs-free");
  });
});

describe("I5: turbopuffer namespace prefix", () => {
  it("keeps production's lib_ and gives every other environment dev_lib_", () => {
    expect(parseConfig(production).turbopuffer?.namespacePrefix).toBe("lib_");
    expect(parseConfig(base).turbopuffer?.namespacePrefix).toBe("dev_lib_");
    expect(parseConfig({ ...base, NODE_ENV: "test" }).turbopuffer?.namespacePrefix).toBe(
      "dev_lib_",
    );
  });

  it("accepts an explicit prefix but refuses production's outside production", () => {
    expect(
      parseConfig({ ...base, TURBOPUFFER_NAMESPACE_PREFIX: "alice_" }).turbopuffer?.namespacePrefix,
    ).toBe("alice_");
    expect(() => parseConfig({ ...base, TURBOPUFFER_NAMESPACE_PREFIX: "lib_" })).toThrow(
      /production's prefix/,
    );
    expect(() => parseConfig({ ...base, TURBOPUFFER_NAMESPACE_PREFIX: "Bad Prefix" })).toThrow(
      ConfigError,
    );
  });
});
