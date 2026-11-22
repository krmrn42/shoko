import { describe, expect, it } from "vitest";
import { ConnectorError } from "../src/errors";
import { HttpClient, parseRetryAfter } from "../src/http";
import { normalizeAtlassianSite } from "../src/site-url";
import { fakeSleep, json, mockFetch, on } from "./helpers";

describe("HttpClient", () => {
  it("retries 429 after Retry-After and 5xx with backoff, then succeeds", async () => {
    let n = 0;
    const { fetch } = mockFetch(
      on("GET", "/x", () => {
        n++;
        if (n === 1) return json({}, 429, { "retry-after": "2" });
        if (n === 2) return json({}, 503);
        return json({ ok: true });
      }),
    );
    const s = fakeSleep();
    const http = new HttpClient({ service: "Test", fetch, sleep: s.sleep });
    const res = await http.request("https://api.example.com/x");
    expect(await res.json()).toEqual({ ok: true });
    expect(s.waits[0]).toBe(2000);
    expect(s.waits).toHaveLength(2);
  });

  it("gives up with a rate_limited error when asked to wait too long", async () => {
    const { fetch } = mockFetch(on("GET", "/x", () => json({}, 429, { "retry-after": "3600" })));
    const http = new HttpClient({ service: "Test", fetch, sleep: fakeSleep().sleep, now: () => 0 });
    const error = await http.request("https://api.example.com/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).kind).toBe("rate_limited");
    expect((error as ConnectorError).retryAt?.getTime()).toBe(3_600_000);
    expect((error as ConnectorError).retryable).toBe(true);
  });

  it("returns non-retryable statuses to the caller and reports network failures", async () => {
    const { fetch } = mockFetch(on("GET", "/missing", () => json({}, 404)));
    const http = new HttpClient({ service: "Test", fetch, sleep: fakeSleep().sleep });
    expect((await http.request("https://api.example.com/missing")).status).toBe(404);

    const failing = new HttpClient({
      service: "Test",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
      sleep: fakeSleep().sleep,
      maxRetries: 2,
    });
    await expect(failing.request("https://api.example.com/x")).rejects.toMatchObject({
      kind: "unavailable",
    });
  });

  it("refuses redirects unless the target is allowed, and never to http", async () => {
    const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
    const { fetch } = mockFetch(
      on("GET", "/a", () => redirect("https://169.254.169.254/latest/meta-data")),
      on("GET", "/b", () => redirect("https://codeload.example.com/file")),
      on("GET", "/c", () => redirect("http://codeload.example.com/file")),
      on("GET", "/file", () => json({ followed: true })),
    );
    const http = new HttpClient({
      service: "Test",
      fetch,
      allowRedirect: (u) => u.hostname === "codeload.example.com",
    });
    await expect(http.request("https://api.example.com/a")).rejects.toMatchObject({
      kind: "config",
    });
    expect(await (await http.request("https://api.example.com/b")).json()).toEqual({
      followed: true,
    });
    await expect(http.request("https://api.example.com/c")).rejects.toMatchObject({
      kind: "config",
    });
  });

  it("spaces requests by the minimum interval", async () => {
    const { fetch } = mockFetch(on("GET", "/x", () => json({})));
    const s = fakeSleep();
    let t = 1000;
    const http = new HttpClient({
      service: "Test",
      fetch,
      sleep: s.sleep,
      now: () => t,
      minIntervalMs: 350,
    });
    await Promise.all([1, 2, 3].map(() => http.request("https://api.example.com/x")));
    expect(s.waits).toEqual([350, 700]);
    t = 5000;
    await http.request("https://api.example.com/x");
    expect(s.waits).toEqual([350, 700]);
  });

  it("parses Retry-After as seconds or a date", () => {
    expect(parseRetryAfter("5", 0)).toBe(5000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4000)).toBe(6000);
    expect(parseRetryAfter(null, 0)).toBeNull();
  });
});

describe("Atlassian site URL (SSRF guard)", () => {
  it("keeps only the origin of an atlassian.net site", () => {
    expect(normalizeAtlassianSite("https://acme.atlassian.net/wiki/spaces/ENG")).toBe(
      "https://acme.atlassian.net",
    );
    expect(normalizeAtlassianSite("acme.atlassian.net")).toBe("https://acme.atlassian.net");
    expect(normalizeAtlassianSite(" https://ACME.atlassian.net/ ")).toBe(
      "https://acme.atlassian.net",
    );
  });

  it.each([
    ["", /missing/],
    ["http://acme.atlassian.net", /https/],
    ["https://evil.com", /atlassian\.net/],
    ["https://acme.atlassian.net.evil.com", /atlassian\.net/],
    ["https://127.0.0.1", /atlassian\.net/],
    ["https://user:pw@acme.atlassian.net", /password/],
    ["https://acme.atlassian.net:8443", /port/],
    ["not a url at all", /not a web address|atlassian\.net/],
  ])("rejects %j with an actionable message", (input, message) => {
    expect(() => normalizeAtlassianSite(input)).toThrow(message);
  });
});
