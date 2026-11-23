/**
 * apps/web/proxy.ts is the only proxy and does three jobs: www -> apex (release), the
 * per-request CSP nonce and security headers (L2), and the client-IP header Better Auth's
 * rate limiter keys on (L6).
 */
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_IP_HEADER } from "@shoko/auth/client-ip";
import { resetConfigForTests } from "@shoko/config";
import { proxy } from "../proxy";

const forwarded = (res: Response, name: string) =>
  res.headers.get(`x-middleware-request-${name.toLowerCase()}`);

beforeEach(() => {
  vi.stubEnv("SHOKO_SERVICE", "web");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("WEB_PUBLIC_URL", "https://stillshoko.com");
  vi.stubEnv("MCP_PUBLIC_URL", "https://mcp.stillshoko.com");
  vi.stubEnv("DATABASE_URL", "postgres://u:p@db.example/neondb");
  vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(40));
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("WORKER_SHARED_SECRET", "w".repeat(20));
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMBEDDING_PROVIDER", "voyage");
  vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
  resetConfigForTests();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetConfigForTests();
});

describe("proxy", () => {
  it("sends www to the apex with 308, keeping path and query, with security headers", () => {
    const res = proxy(
      new NextRequest("https://www.stillshoko.com/docs/quickstart?x=1", {
        headers: { host: "www.stillshoko.com" },
      }),
    );
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://stillshoko.com/docs/quickstart?x=1");
    expect(res.headers.get("strict-transport-security")).toMatch(/max-age=/);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  it("serves the apex with a fresh nonce in the CSP, on the response and to Next.js", () => {
    const req = () =>
      new NextRequest("https://stillshoko.com/pricing", { headers: { host: "stillshoko.com" } });
    const a = proxy(req());
    const b = proxy(req());
    expect(a.status).toBe(200);
    const csp = a.headers.get("content-security-policy")!;
    const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(forwarded(a, "x-nonce")).toBe(nonce);
    expect(forwarded(a, "content-security-policy")).toBe(csp);
    expect(b.headers.get("content-security-policy")).not.toBe(csp);
  });

  it("sets the client address from Google's X-Forwarded-For entry and drops a supplied one", () => {
    const res = proxy(
      new NextRequest("https://stillshoko.com/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          host: "stillshoko.com",
          "x-forwarded-for": "6.6.6.6, 203.0.113.7",
          [CLIENT_IP_HEADER]: "1.2.3.4",
        },
      }),
    );
    expect(forwarded(res, CLIENT_IP_HEADER)).toBe("203.0.113.7");
  });

  it("never passes a URL that carries a credential on as a referrer (R5, D24, D25)", () => {
    const policy = (path: string) =>
      proxy(
        new NextRequest(`https://stillshoko.com${path}`, { headers: { host: "stillshoko.com" } }),
      ).headers.get("referrer-policy");
    // An authorization code and state arrive in the query of a provider's redirect.
    expect(policy("/api/connections/fake/callback?code=fkc_x&state=y")).toBe("no-referrer");
    expect(policy("/api/connections/linear/callback?error=access_denied")).toBe("no-referrer");
    expect(policy("/api/github/callback?code=x&state=y")).toBe("no-referrer");
    expect(policy("/reset-password?token=abc")).toBe("no-referrer");
    expect(policy("/accept-invitation/inv_1")).toBe("no-referrer");
    // Everything else keeps the default, the start route and look-alike paths included.
    for (const path of [
      "/api/connections/fake/start",
      "/api/connections/fake/callback/extra",
      "/api/connections/callback",
      "/app/libraries/new",
    ]) {
      expect(policy(path), path).toBe("strict-origin-when-cross-origin");
    }
  });

  // Reviewer L3 (PR #45): Cloud Run's request log keeps URLs; infra/logging.tf drops the
  // entries of the same URLs this proxy never passes on as a referrer.
  it("infra/logging.tf drops the request-log entries of every URL that carries a credential", () => {
    const tf = readFileSync(new URL("../../../infra/logging.tf", import.meta.url), "utf8");
    const filter = tf.slice(
      tf.indexOf('for field in ["httpRequest.requestUrl", "httpRequest.referer"]'),
    );
    const substrings = [...filter.matchAll(/\$\{field\}:\\"([^"\\]+)\\"/g)].map((m) => m[1]!);
    const patterns = [...filter.matchAll(/\$\{field\}=~\\"([^"\\]+)\\"/g)].map(
      (m) => new RegExp(m[1]!),
    );
    expect(substrings).toEqual(["token=", "/accept-invitation/", "/api/github/callback"]);
    expect(patterns).toHaveLength(1);
    const dropped = (url: string) =>
      substrings.some((s) => url.includes(s)) || patterns.some((p) => p.test(url));
    for (const url of [
      "https://stillshoko.com/api/connections/linear/callback?code=abc&state=def",
      "https://stillshoko.com/api/connections/atlassian/callback?error=access_denied&state=def",
      "https://stillshoko.com/api/connections/fake/callback",
      "https://stillshoko.com/api/github/callback?code=abc&state=def",
      "https://stillshoko.com/reset-password?token=abc",
      "https://stillshoko.com/accept-invitation/inv_1",
    ]) {
      expect(dropped(url), url).toBe(true);
    }
    // Ordinary requests, the start route among them, are still logged.
    for (const url of [
      "https://stillshoko.com/api/connections/linear/start?connection=c-1",
      "https://stillshoko.com/app/libraries/new/connection?flow=f-1",
      "https://stillshoko.com/app/libraries",
    ]) {
      expect(dropped(url), url).toBe(false);
    }
  });

  it("does not redirect run.app or localhost hosts", () => {
    vi.stubEnv("WEB_PUBLIC_URL", "https://web-671821410117.us-central1.run.app");
    resetConfigForTests();
    const res = proxy(
      new NextRequest("https://web-671821410117.us-central1.run.app/", {
        headers: { host: "web-671821410117.us-central1.run.app" },
      }),
    );
    expect(res.status).toBe(200);
  });
});
