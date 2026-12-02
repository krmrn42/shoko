/**
 * D31, issue #259: analytics is off unless web is given a PostHog project key, and the
 * server-side sender (for #78's milestone events) sends nothing without one.
 */
import { describe, expect, it, vi } from "vitest";
import { POSTHOG_EU_INGEST_HOST, serverAnalytics } from "../src/analytics";
import { parseConfig, SERVICE_ENV } from "../src/index";
import type { Logger } from "../src/logger";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  BETTER_AUTH_SECRET: "x".repeat(40),
  WORKER_SHARED_SECRET: "y".repeat(20),
};
const KEY = "phc_TestProjectKey0123456789";

describe("POSTHOG_PROJECT_KEY", () => {
  it("is off when unset or blank", () => {
    expect(parseConfig(base).analytics).toBeNull();
    expect(parseConfig({ ...base, POSTHOG_PROJECT_KEY: "  " }).analytics).toBeNull();
  });

  it("turns analytics on with a PostHog project token", () => {
    expect(parseConfig({ ...base, POSTHOG_PROJECT_KEY: KEY }).analytics).toEqual({
      projectKey: KEY,
    });
  });

  it("refuses anything that is not a project token (it is written into every page)", () => {
    for (const value of [
      "phx_personalApiKey0123",
      "phc_short",
      '"><script>',
      "phc_abc def0123456",
    ]) {
      expect(() => parseConfig({ ...base, POSTHOG_PROJECT_KEY: value }), value).toThrow(
        /POSTHOG_PROJECT_KEY: must be a PostHog project token/,
      );
    }
  });

  it("is read by web only", () => {
    expect(SERVICE_ENV.web).toContain("POSTHOG_PROJECT_KEY");
    expect(SERVICE_ENV.mcp).not.toContain("POSTHOG_PROJECT_KEY");
    expect(SERVICE_ENV.worker).not.toContain("POSTHOG_PROJECT_KEY");
    const worker = parseConfig(
      { ...base, POSTHOG_PROJECT_KEY: KEY, SHOKO_SERVICE: "worker" },
      { service: "worker" },
    );
    expect(worker.analytics).toBeNull();
  });
});

function recorder(response: () => Promise<Response> = async () => new Response("{}")) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return response();
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const silentLogger = () => {
  const warn = vi.fn();
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
  };
  return { logger, warn };
};

describe("serverAnalytics", () => {
  it("sends nothing without a key", async () => {
    const { calls, fetch } = recorder();
    for (const key of [undefined, null, ""]) {
      const analytics = serverAnalytics(key, { fetch });
      expect(analytics.enabled).toBe(false);
      await analytics.capture("library added", { source: "github" });
    }
    expect(calls).toEqual([]);
  });

  it("posts one event to PostHog EU with a fresh random distinct_id and no person profile", async () => {
    const { calls, fetch } = recorder();
    const analytics = serverAnalytics(KEY, { fetch });
    expect(analytics.enabled).toBe(true);
    await analytics.capture("library added", { source: "github", plan: "free" });
    await analytics.capture("library added", { source: "github", plan: "free" });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(`${POSTHOG_EU_INGEST_HOST}/i/v0/e/`);
    expect(POSTHOG_EU_INGEST_HOST).toBe("https://eu.i.posthog.com");
    expect(calls[0]!.init.method).toBe("POST");
    const [a, b] = calls.map((c) => JSON.parse(String(c.init.body)));
    expect(a).toMatchObject({
      api_key: KEY,
      event: "library added",
      properties: {
        source: "github",
        plan: "free",
        $process_person_profile: false,
        $geoip_disable: true,
      },
    });
    expect(a.distinct_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.distinct_id).not.toBe(a.distinct_id);
    expect(Date.parse(a.timestamp)).not.toBeNaN();
    // Nothing but the event, its time and the key: no cookie, no session, no address.
    expect(Object.keys(a).sort()).toEqual([
      "api_key",
      "distinct_id",
      "event",
      "properties",
      "timestamp",
    ]);
  });

  it("never throws: a refused or failed send is logged and the event is lost (D31)", async () => {
    const refused = recorder(async () => new Response("bad", { status: 400 }));
    const { logger, warn } = silentLogger();
    await expect(
      serverAnalytics(KEY, { fetch: refused.fetch, logger }).capture("first search"),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("analytics event not accepted", {
      event: "first search",
      status: 400,
    });

    const down = recorder(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(
      serverAnalytics(KEY, { fetch: down.fetch, logger }).capture("first search"),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenLastCalledWith("analytics event not sent", {
      event: "first search",
      error: expect.any(TypeError),
    });
    // Without a logger it is just as quiet.
    await expect(
      serverAnalytics(KEY, { fetch: down.fetch }).capture("first search"),
    ).resolves.toBeUndefined();
  });

  it("gives up after its timeout", async () => {
    const hanging = recorder(
      () =>
        new Promise<Response>(() => {
          /* never answers */
        }),
    );
    const { calls } = hanging;
    const fetch = (async (url: string, init: RequestInit) => {
      void hanging.fetch(url, init);
      return new Promise<Response>((_, reject) =>
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason)),
      );
    }) as unknown as typeof globalThis.fetch;
    const { logger, warn } = silentLogger();
    await serverAnalytics(KEY, { fetch, logger, timeoutMs: 20 }).capture("paying");
    expect(calls).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("analytics event not sent", expect.anything());
  });
});
