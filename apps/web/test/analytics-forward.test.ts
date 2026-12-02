/**
 * Issue #259: the forwarding path. The browser sends analytics only to our own origin
 * (`/ingest/e/`), and web passes the request on to PostHog EU: to a fixed host, for our own
 * project only, with none of the visitor's cookies or credentials, with the visitor's address
 * as PostHog documents it, and with nothing of PostHog's back but the status and the body.
 */
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { CLIENT_IP_HEADER } from "@shoko/auth/client-ip";
import type { Logger } from "@shoko/config/logger";
import { forwardAnalytics, MAX_ANALYTICS_BODY_BYTES } from "../lib/analytics/forward";

const KEY = "phc_TestProjectKey0123456789";
const ON = { analytics: { projectKey: KEY } };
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

const batch = (apiKey = KEY) =>
  gzipSync(
    JSON.stringify({
      api_key: apiKey,
      batch: [{ event: "$pageview", properties: { token: apiKey } }],
    }),
  );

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
    const body = batch();
    const res = await forwardAnalytics(browserRequest("/ingest/e/", { body }), ["e"], {
      config: ON,
      fetch,
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe("https://eu.i.posthog.com/e/");
    expect(call!.method).toBe("POST");
    expect(call!.headers).toEqual({
      "content-type": "text/plain",
      "user-agent": "Mozilla/5.0 Test",
      // The one address proxy.ts trusts (L6), as PostHog's proxy guides forward it.
      "x-forwarded-for": "203.0.113.7",
    });
    expect(call!.body.equals(body)).toBe(true);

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
    await forwardAnalytics(request, ["e"], { config: ON, fetch });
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
        fetch,
      });
      expect(res.status, path.join("/")).toBe(404);
    }
    const get = await forwardAnalytics(browserRequest("/ingest/e/", { method: "GET" }), ["e"], {
      config: ON,
      fetch,
    });
    expect(get.status).toBe(405);
    expect(calls).toEqual([]);
  });

  it("keeps only the compression parameter of the query", async () => {
    const { calls, fetch } = upstream();
    const form = `data=${encodeURIComponent(
      Buffer.from(JSON.stringify({ api_key: KEY, batch: [] })).toString("base64"),
    )}`;
    await forwardAnalytics(
      browserRequest("/ingest/e/?compression=base64&ip=1&_=1733000000&ver=1.456.2&x=secret", {
        body: form,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      }),
      ["e"],
      { config: ON, fetch },
    );
    expect(calls[0]!.url).toBe("https://eu.i.posthog.com/e/?compression=base64");
    expect(calls[0]!.headers["content-type"]).toBe("application/x-www-form-urlencoded");
  });

  it("refuses events for any other project, so it is no relay", async () => {
    const { calls, fetch } = upstream();
    for (const body of [
      batch("phc_SomeoneElsesProject000"),
      JSON.stringify({ api_key: "phc_SomeoneElsesProject000", batch: [] }),
      JSON.stringify({ event: "x", properties: { token: "phc_SomeoneElsesProject000" } }),
      JSON.stringify({ batch: [] }),
      "not json",
      gzipSync("not json"),
      "",
    ]) {
      const res = await forwardAnalytics(browserRequest("/ingest/e/", { body }), ["e"], {
        config: ON,
        fetch,
      });
      expect(res.status).toBe(400);
    }
    expect(calls).toEqual([]);
    // A single event carrying our token in its properties is ours.
    const single = JSON.stringify({ event: "x", properties: { token: KEY } });
    const res = await forwardAnalytics(browserRequest("/ingest/e/", { body: single }), ["e"], {
      config: ON,
      fetch,
    });
    expect(res.status).toBe(200);
  });

  it("refuses a body over its size limit", async () => {
    const { calls, fetch } = upstream();
    const big = Buffer.alloc(MAX_ANALYTICS_BODY_BYTES + 1, 0x20);
    const res = await forwardAnalytics(browserRequest("/ingest/e/", { body: big }), ["e"], {
      config: ON,
      fetch,
    });
    expect(res.status).toBe(413);
    expect(calls).toEqual([]);
  });

  it("answers 502 when PostHog cannot be reached, and logs no URL", async () => {
    const { fetch } = upstream(() => {
      throw new TypeError("fetch failed");
    });
    const { log, warn } = logger();
    const res = await forwardAnalytics(browserRequest("/ingest/e/?compression=gzip-js"), ["e"], {
      config: ON,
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
    const res = await forwardAnalytics(browserRequest(), ["e"], { config: ON, fetch });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('{"type":"authentication_error"}');
  });
});
