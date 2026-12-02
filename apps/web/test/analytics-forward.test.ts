/**
 * Issue #259: the forwarding path. The browser sends analytics only to our own origin
 * (`/ingest/e`), and web passes its events on to PostHog EU: to a fixed host, in a body web
 * builds itself for our own project only, with none of the visitor's cookies or credentials, with the visitor's address
 * as PostHog documents it, and with nothing of PostHog's back but the status and the body.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { CLIENT_IP_HEADER } from "@shoko/auth/client-ip";
import type { Logger } from "@shoko/config/logger";
import { createTokenBucket } from "@shoko/config/rate-limit";
import {
  ANALYTICS_RATE_LIMIT,
  forwardAnalytics,
  MAX_ANALYTICS_BODY_BYTES,
} from "../lib/analytics/forward";

const KEY = "phc_TestProjectKey0123456789";
const ON = { analytics: { projectKey: KEY } };
/** A fresh per-address limit for each call, so tests do not spend each other's. */
const fresh = () => createTokenBucket(ANALYTICS_RATE_LIMIT);
const OFF = { analytics: null };

interface Upstream {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Buffer;
}

function upstream(answer: () => Promise<Response> | Response = () => ok()) {
  const calls: Upstream[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: Buffer.from(init?.body as ArrayBuffer),
    });
    return answer();
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const ok = () =>
  new Response('{"status":"Ok"}', {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": "ph_tracker=1; Path=/",
      "Access-Control-Allow-Origin": "*",
      "X-Upstream": "posthog",
    },
  });

const logger = () => {
  const warn = vi.fn();
  const log: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => log,
  };
  return { log, warn };
};

const THEIRS = "phc_SomeoneElsesProject999";

const pageview = (token = KEY) => ({
  event: "$pageview",
  timestamp: "2026-12-01T10:00:00.000Z",
  properties: { token, distinct_id: "$posthog_cookieless", $pathname: "/pricing" },
});

/** What posthog-js sends with our settings: an array of events, gzipped. */
const batch = () => gzipSync(JSON.stringify([pageview()]));

/** The body PostHog gets: ours, whatever the browser sent. */
/** What PostHog gets, gzipped by web. */
const sentTo = (call: Upstream) => JSON.parse(gunzipSync(call.body).toString("utf8")) as unknown;

/** A browser's request to our forwarding path, as proxy.ts hands it on. */
function browserRequest(
  path = "/ingest/e/",
  init: { method?: string; body?: BodyInit | null; headers?: Record<string, string> } = {},
) {
  return new Request(`https://stillshoko.com${path}`, {
    method: init.method ?? "POST",
    body: init.method === "GET" ? null : (init.body ?? batch()),
    headers: {
      "Content-Type": "text/plain",
      "User-Agent": "Mozilla/5.0 Test",
      Cookie: "__Secure-better-auth.session_token=session-secret",
      Authorization: "Bearer shk_api_key_secret",
      "X-Forwarded-For": "6.6.6.6, 203.0.113.7",
      [CLIENT_IP_HEADER]: "203.0.113.7",
      "X-Nonce": "nonce",
      Host: "evil.example",
      "X-Forwarded-Host": "evil.example",
      Origin: "https://stillshoko.com",
      ...init.headers,
    },
  });
}

describe("forwardAnalytics", () => {
  it("answers 404 and sends nothing while analytics is off", async () => {
    const { calls, fetch } = upstream();
    const res = await forwardAnalytics(browserRequest(), ["e"], { config: OFF, fetch });
    expect(res.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it("passes our project's events to PostHog EU, with nothing of the visitor's but the address and browser", async () => {
    const { calls, fetch } = upstream();
    const res = await forwardAnalytics(
      browserRequest("/ingest/e?compression=gzip-js&ip=1&_=1733000000&ver=1.456.2&x=secret", {
        headers: { "Content-Encoding": "gzip" },
      }),
      ["e"],
      { config: ON, limiter: fresh(), fetch },
    );
    expect(calls).toHaveLength(1);
    const [call] = calls;
    // None of the browser's query: only that web's own body is gzipped.
    expect(call!.url).toBe("https://eu.i.posthog.com/e/?compression=gzip-js");
    expect(call!.method).toBe("POST");
    expect(call!.headers).toEqual({
      "content-type": "text/plain",
      "user-agent": "Mozilla/5.0 Test",
      // The one address proxy.ts trusts (L6), as PostHog's proxy guides forward it.
      "x-forwarded-for": "203.0.113.7",
    });
    expect(sentTo(call!)).toEqual({ api_key: KEY, batch: [pageview()] });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"status":"Ok"}');
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("x-upstream")).toBeNull();
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("sends no address when proxy.ts found none", async () => {
    const { calls, fetch } = upstream();
    const request = browserRequest();
    request.headers.delete(CLIENT_IP_HEADER);
    await forwardAnalytics(request, ["e"], { config: ON, limiter: fresh(), fetch });
    expect(calls[0]!.headers).not.toHaveProperty("x-forwarded-for");
  });

  it("forwards only the capture endpoint, and only POST", async () => {
    const { calls, fetch } = upstream();
    for (const path of [
      ["flags"],
      ["decide"],
      ["static", "array.js"],
      ["array", KEY, "config"],
      ["i", "v0", "e"],
      ["e", "x"],
      ["..", "e"],
      [],
    ]) {
      const res = await forwardAnalytics(browserRequest(`/ingest/${path.join("/")}`), path, {
        config: ON,
        limiter: fresh(),
        fetch,
      });
      expect(res.status, path.join("/")).toBe(404);
    }
    const get = await forwardAnalytics(browserRequest("/ingest/e/", { method: "GET" }), ["e"], {
      config: ON,
      limiter: fresh(),
      fetch,
    });
    expect(get.status).toBe(405);
    expect(calls).toEqual([]);
  });

  it("reads every body the SDK sends: one event, an array, a batch, gzipped or base64 in a form", async () => {
    const { calls, fetch } = upstream();
    const form = (json: unknown) =>
      `data=${encodeURIComponent(Buffer.from(JSON.stringify(json)).toString("base64"))}`;
    for (const [query, body, type] of [
      ["", JSON.stringify(pageview()), "text/plain"],
      ["", JSON.stringify([pageview(), pageview()]), "text/plain"],
      ["", JSON.stringify({ api_key: KEY, batch: [pageview()] }), "text/plain"],
      ["?compression=gzip-js", gzipSync(JSON.stringify([pageview()])), "text/plain"],
      ["?compression=base64", form([pageview()]), "application/x-www-form-urlencoded"],
    ] as const) {
      const res = await forwardAnalytics(
        browserRequest(`/ingest/e${query}`, { body, headers: { "Content-Type": type } }),
        ["e"],
        { config: ON, limiter: fresh(), fetch },
      );
      expect(res.status).toBe(200);
    }
    expect(calls.map((c) => (sentTo(c) as { batch: unknown[] }).batch.length)).toEqual([
      1, 2, 1, 1, 1,
    ]);
    for (const call of calls)
      expect(call.url).toBe("https://eu.i.posthog.com/e/?compression=gzip-js");
  });

  // Review of PR #274, Low 1: PostHog reads the project from the batch's `token` and from an
  // event's `token`, `$token` or `api_key` before `properties.token`. Each shape that named
  // another project reached PostHog with that project's token in it.
  it.each([
    ["a batch's own token", { token: THEIRS, batch: [pageview()] }],
    ["a batch's api_key", { api_key: THEIRS, batch: [pageview(THEIRS)] }],
    ["an event's token, in an array", [{ ...pageview(), token: THEIRS }]],
    ["an event's $token", { ...pageview(), $token: THEIRS }],
    ["an event's token", { ...pageview(), token: THEIRS }],
    ["an event's api_key", { ...pageview(), api_key: THEIRS }],
    ["its properties' token", pageview(THEIRS)],
  ])("is no relay to another project: %s becomes ours", async (_name, payload) => {
    const { calls, fetch } = upstream();
    const res = await forwardAnalytics(
      browserRequest("/ingest/e", { body: JSON.stringify(payload) }),
      ["e"],
      { config: ON, limiter: fresh(), fetch },
    );
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.toString("utf8")).not.toContain(THEIRS);
    expect(sentTo(calls[0]!)).toEqual({ api_key: KEY, batch: [pageview()] });
  });

  it("answers 400 and sends nothing for a body that holds no events", async () => {
    const { calls, fetch } = upstream();
    for (const body of [
      JSON.stringify({ api_key: KEY, batch: [] }),
      JSON.stringify([]),
      JSON.stringify({ batch: [{ properties: {} }] }),
      JSON.stringify([pageview(), "x"]),
      JSON.stringify(null),
      JSON.stringify("x"),
      "not json",
      gzipSync("not json"),
      "",
    ]) {
      const res = await forwardAnalytics(browserRequest("/ingest/e", { body }), ["e"], {
        config: ON,
        limiter: fresh(),
        fetch,
      });
      expect(res.status, String(body)).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("gives an event without properties our token", async () => {
    const { calls, fetch } = upstream();
    await forwardAnalytics(
      browserRequest("/ingest/e", { body: JSON.stringify({ event: "x", properties: [1] }) }),
      ["e"],
      { config: ON, limiter: fresh(), fetch },
    );
    expect(sentTo(calls[0]!)).toEqual({
      api_key: KEY,
      batch: [{ event: "x", properties: { token: KEY } }],
    });
  });

  it("refuses a body over its size limit", async () => {
    const { calls, fetch } = upstream();
    const big = Buffer.alloc(MAX_ANALYTICS_BODY_BYTES + 1, 0x20);
    const res = await forwardAnalytics(browserRequest("/ingest/e/", { body: big }), ["e"], {
      config: ON,
      limiter: fresh(),
      fetch,
    });
    expect(res.status).toBe(413);
    expect(calls).toEqual([]);
  });

  /** One event whose JSON is `bytes` long: a property of zeros, as compressible as it gets. */
  const eventOfSize = (bytes: number) => {
    const head = '{"event":"x","properties":{"a":"';
    const tail = '"}}';
    return head + "0".repeat(bytes - head.length - tail.length) + tail;
  };

  // Review of PR #274, round 2, Medium: a gzip of a few KB that inflates to MBs went upstream as
  // 8 MB of JSON, and held tens of MB while it did.
  it("refuses a gzip bomb without inflating it, and sends nothing", async () => {
    const { calls, fetch } = upstream();
    const bomb = gzipSync(eventOfSize(4 * 1024 * 1024), { level: 9 });
    expect(bomb.length).toBeLessThan(MAX_ANALYTICS_BODY_BYTES);
    const before = process.memoryUsage().arrayBuffers;
    const res = await forwardAnalytics(
      browserRequest("/ingest/e?compression=gzip-js", { body: bomb }),
      ["e"],
      { config: ON, limiter: fresh(), fetch },
    );
    expect(res.status).toBe(413);
    expect(calls).toEqual([]);
    // zlib stopped at the cap: nothing near the 4 MB was ever held.
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(2 * 1024 * 1024);
  });

  it("decodes up to its cap and no further", async () => {
    const { calls, fetch } = upstream();
    for (const [size, status] of [
      [MAX_ANALYTICS_BODY_BYTES, 200],
      [MAX_ANALYTICS_BODY_BYTES + 1, 413],
    ] as const) {
      const res = await forwardAnalytics(
        browserRequest("/ingest/e?compression=gzip-js", { body: gzipSync(eventOfSize(size)) }),
        ["e"],
        { config: ON, limiter: fresh(), fetch },
      );
      expect(res.status, String(size)).toBe(status);
    }
    expect(calls).toHaveLength(1);
  });

  it("sends PostHog about what the browser sent, gzipped again", async () => {
    const { calls, fetch } = upstream();
    const body = gzipSync(eventOfSize(MAX_ANALYTICS_BODY_BYTES));
    await forwardAnalytics(browserRequest("/ingest/e?compression=gzip-js", { body }), ["e"], {
      config: ON,
      limiter: fresh(),
      fetch,
    });
    // Our key and token add a few dozen bytes to a few hundred compressed ones.
    expect(calls[0]!.body.length).toBeLessThan(body.length + 200);
  });

  it("limits each network address to a burst, then answers 429 and sends nothing", async () => {
    const { calls, fetch } = upstream();
    const limiter = fresh();
    const from = (ip: string) =>
      forwardAnalytics(
        browserRequest("/ingest/e", {
          body: JSON.stringify(pageview()),
          headers: { [CLIENT_IP_HEADER]: ip },
        }),
        ["e"],
        { config: ON, limiter, fetch },
      );
    for (let i = 0; i < ANALYTICS_RATE_LIMIT.capacity; i++) {
      expect((await from("203.0.113.7")).status).toBe(200);
    }
    const refused = await from("203.0.113.7");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("2");
    expect(calls).toHaveLength(ANALYTICS_RATE_LIMIT.capacity);
    // Another network has its own budget; addresses in one IPv6 /64 share one.
    expect((await from("198.51.100.1")).status).toBe(200);
    for (let i = 0; i < ANALYTICS_RATE_LIMIT.capacity; i++) await from(`2001:db8::${i + 1}`);
    expect((await from("2001:db8::ffff")).status).toBe(429);
  });

  it("answers 502 when PostHog cannot be reached, and logs no URL", async () => {
    const { fetch } = upstream(() => {
      throw new TypeError("fetch failed");
    });
    const { log, warn } = logger();
    const res = await forwardAnalytics(browserRequest("/ingest/e/?compression=gzip-js"), ["e"], {
      config: ON,
      limiter: fresh(),
      fetch,
      logger: log,
    });
    expect(res.status).toBe(502);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/ingest|compression|posthog\.com/);
  });

  it("passes PostHog's own refusal on as it is", async () => {
    const { fetch } = upstream(
      () => new Response('{"type":"authentication_error"}', { status: 401 }),
    );
    const res = await forwardAnalytics(browserRequest(), ["e"], {
      config: ON,
      limiter: fresh(),
      fetch,
    });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('{"type":"authentication_error"}');
  });
});
