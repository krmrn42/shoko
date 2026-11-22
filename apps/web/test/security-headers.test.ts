/** Security review L2: headers on every web response. */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetConfigForTests } from "@shoko/config";
import { contentSecurityPolicy, securityHeaders } from "../lib/security-headers";
import { proxy } from "../proxy";

describe("contentSecurityPolicy", () => {
  it("allows scripts only by nonce in production, never unsafe-inline", () => {
    const csp = contentSecurityPolicy({ nonce: "abc123", isDev: false, https: true });
    const script = csp.split("; ").find((d) => d.startsWith("script-src "))!;
    expect(script).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("relaxes only what next dev needs, and upgrades only on https", () => {
    const dev = contentSecurityPolicy({ nonce: "n", isDev: true, https: false });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });
});

describe("securityHeaders", () => {
  it("adds HSTS only when the public URL is https", () => {
    const https = securityHeaders({ nonce: "n", isDev: false, https: true });
    expect(https["Strict-Transport-Security"]).toBe("max-age=63072000; includeSubDomains");
    expect(https["X-Content-Type-Options"]).toBe("nosniff");
    expect(https["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(https["Permissions-Policy"]).toContain("camera=()");
    expect(https["X-Frame-Options"]).toBe("DENY");
    const http = securityHeaders({ nonce: "n", isDev: false, https: false });
    expect(http["Strict-Transport-Security"]).toBeUndefined();
  });
});

describe("proxy", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, {
      DATABASE_URL: "postgres://unused/unused",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
      WORKER_SHARED_SECRET: "test-worker-secret-0001",
      WEB_PUBLIC_URL: "https://stillshoko.example",
    });
    resetConfigForTests();
  });
  afterEach(() => {
    process.env = { ...saved };
    resetConfigForTests();
  });

  it("puts a fresh nonce in the response CSP and hands it to Next.js", () => {
    const a = proxy(new NextRequest("https://stillshoko.example/app"));
    const b = proxy(new NextRequest("https://stillshoko.example/app"));
    const csp = a.headers.get("content-security-policy")!;
    const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
    expect(nonce.length).toBeGreaterThanOrEqual(22);
    expect(b.headers.get("content-security-policy")).not.toContain(nonce);
    expect(a.headers.get("strict-transport-security")).toContain("max-age=");
    // The request headers Next.js renders with (x-middleware-request-*).
    expect(a.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(a.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  });
});
