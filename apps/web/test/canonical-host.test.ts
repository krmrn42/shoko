import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { resetConfigForTests } from "@shoko/config";
import { canonicalRedirectTarget } from "@shoko/config/canonical-host";
import { proxy } from "../proxy";

describe("canonical host redirect", () => {
  const apex = "https://stillshoko.com";
  const health = { exemptPaths: ["/api/health"] };

  it("sends www.<apex> to the apex, keeping path and query", () => {
    expect(canonicalRedirectTarget("www.stillshoko.com", "/docs/tools?x=1&y=%20", apex)).toBe(
      "https://stillshoko.com/docs/tools?x=1&y=%20",
    );
    expect(canonicalRedirectTarget("WWW.StillShoko.com:443", "/", apex)).toBe(
      "https://stillshoko.com/",
    );
  });

  it("sends both run.app hosts to the public URL once it is the custom domain", () => {
    expect(
      canonicalRedirectTarget("web-671821410117.us-central1.run.app", "/sign-in?next=/app", apex),
    ).toBe("https://stillshoko.com/sign-in?next=/app");
    expect(canonicalRedirectTarget("web-uzojwtz6ka-uc.a.run.app", "/api/auth/ok", apex)).toBe(
      "https://stillshoko.com/api/auth/ok",
    );
  });

  it("answers health checks on any host", () => {
    expect(
      canonicalRedirectTarget("web-671821410117.us-central1.run.app", "/api/health", apex, health),
    ).toBeNull();
    expect(
      canonicalRedirectTarget(
        "web-671821410117.us-central1.run.app",
        "/api/health?x=1",
        apex,
        health,
      ),
    ).toBeNull();
    expect(
      canonicalRedirectTarget("web-671821410117.us-central1.run.app", "/api/healthz", apex, health),
    ).toBe("https://stillshoko.com/api/healthz");
  });

  it("leaves the public host, plain-http URLs and requests without a host alone", () => {
    expect(canonicalRedirectTarget("stillshoko.com", "/", apex)).toBeNull();
    expect(canonicalRedirectTarget("stillshoko.com.", "/", apex)).toBeNull();
    const runApp = "https://web-671821410117.us-central1.run.app";
    expect(canonicalRedirectTarget("web-671821410117.us-central1.run.app", "/", runApp)).toBeNull();
    expect(canonicalRedirectTarget("localhost:3100", "/", "http://localhost:3100")).toBeNull();
    expect(canonicalRedirectTarget("127.0.0.1:3100", "/", "http://localhost:3100")).toBeNull();
    expect(canonicalRedirectTarget(null, "/", apex)).toBeNull();
  });

  it("does nothing when the configured URL is itself the www host", () => {
    expect(
      canonicalRedirectTarget("www.stillshoko.com", "/", "https://www.stillshoko.com"),
    ).toBeNull();
  });

  it("answers a permanent redirect from the proxy, driven by WEB_PUBLIC_URL", () => {
    // The proxy reads the whole configuration: give it a complete one, so the test does not
    // depend on a developer's .env files (CI has none).
    const env: Record<string, string> = {
      WEB_PUBLIC_URL: apex,
      DATABASE_URL: "postgres://shoko@localhost:5432/unused",
      BETTER_AUTH_SECRET: "x".repeat(40),
      WORKER_SHARED_SECRET: "s".repeat(24),
    };
    const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    resetConfigForTests();
    try {
      const res = proxy(
        new NextRequest("https://www.stillshoko.com/api/auth/oauth2/token?a=b", {
          method: "POST",
          headers: { host: "www.stillshoko.com" },
        }),
      );
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe("https://stillshoko.com/api/auth/oauth2/token?a=b");
      const pass = proxy(
        new NextRequest("https://stillshoko.com/pricing", { headers: { host: "stillshoko.com" } }),
      );
      expect(pass.headers.get("location")).toBeNull();
      expect(pass.headers.get("x-middleware-next")).toBe("1");
      const runApp = proxy(
        new NextRequest("https://web-671821410117.us-central1.run.app/sign-in", {
          headers: { host: "web-671821410117.us-central1.run.app" },
        }),
      );
      expect(runApp.status).toBe(308);
      expect(runApp.headers.get("location")).toBe("https://stillshoko.com/sign-in");
      const healthCheck = proxy(
        new NextRequest("https://web-671821410117.us-central1.run.app/api/health", {
          headers: { host: "web-671821410117.us-central1.run.app" },
        }),
      );
      expect(healthCheck.headers.get("location")).toBeNull();
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetConfigForTests();
    }
  });
});
