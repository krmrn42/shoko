import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { resetConfigForTests } from "@shoko/config";
import { wwwRedirectTarget } from "../lib/www-redirect";
import { proxy } from "../proxy";

describe("www to apex redirect", () => {
  const apex = "https://stillshoko.com";

  it("sends www.<apex> to the apex, keeping path and query", () => {
    expect(wwwRedirectTarget("www.stillshoko.com", "/docs/tools?x=1&y=%20", apex)).toBe(
      "https://stillshoko.com/docs/tools?x=1&y=%20",
    );
    expect(wwwRedirectTarget("WWW.StillShoko.com:443", "/", apex)).toBe("https://stillshoko.com/");
  });

  it("leaves the apex, run.app hosts and localhost alone", () => {
    expect(wwwRedirectTarget("stillshoko.com", "/", apex)).toBeNull();
    expect(wwwRedirectTarget("web-671821410117.us-central1.run.app", "/", apex)).toBeNull();
    const runApp = "https://web-671821410117.us-central1.run.app";
    expect(wwwRedirectTarget("web-671821410117.us-central1.run.app", "/", runApp)).toBeNull();
    expect(wwwRedirectTarget("web-abc123-uc.a.run.app", "/pricing", runApp)).toBeNull();
    expect(wwwRedirectTarget("localhost:3100", "/", "http://localhost:3100")).toBeNull();
    expect(wwwRedirectTarget(null, "/", apex)).toBeNull();
  });

  it("does nothing when the configured URL is itself the www host", () => {
    expect(wwwRedirectTarget("www.stillshoko.com", "/", "https://www.stillshoko.com")).toBeNull();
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
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetConfigForTests();
    }
  });
});
