/** Security review L6: which address the rate limiter keys on. */
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_IP_HEADER, clientIpFromForwardedFor } from "@shoko/auth/client-ip";
import { resetConfigForTests } from "@shoko/config";
import { schema } from "@shoko/db";
import { proxy } from "../proxy";
import { setupDashboardTest, WEB } from "./helpers";

describe("clientIpFromForwardedFor", () => {
  it.each([
    // Cloud Run reached directly (0 hops): Google's entry is the last one.
    ["203.0.113.9", 0, "203.0.113.9"],
    ["1.2.3.4, 203.0.113.9", 0, "203.0.113.9"], // spoofed value first
    ["1.2.3.4,5.6.7.8 , 203.0.113.9", 0, "203.0.113.9"],
    ["2001:DB8::1", 0, "2001:db8::1"],
    // Behind one load balancer: client, then the balancer.
    ["1.2.3.4, 203.0.113.9, 35.191.0.1", 1, "203.0.113.9"],
    ["203.0.113.9, 35.191.0.1", 1, "203.0.113.9"],
    // Nothing trustworthy.
    ["35.191.0.1", 1, null],
    ["", 0, null],
    ["not-an-ip", 0, null],
    ["1.2.3.4, evil", 0, null],
  ])("%j with %i hops -> %j", (header, hops, expected) => {
    expect(clientIpFromForwardedFor(header, hops)).toBe(expected);
  });
});

describe("proxy", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, {
      DATABASE_URL: "postgres://unused/unused",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
      WORKER_SHARED_SECRET: "test-worker-secret-0001",
    });
    resetConfigForTests();
  });
  afterEach(() => {
    process.env = { ...saved };
    resetConfigForTests();
  });

  const forwarded = (headers: Record<string, string>) =>
    proxy(new NextRequest("http://localhost:3100/api/auth/sign-in/email", { headers })).headers.get(
      `x-middleware-request-${CLIENT_IP_HEADER}`,
    );

  it("keys on Google's entry and ignores a client-supplied client-ip header", () => {
    expect(
      forwarded({ "x-forwarded-for": "1.2.3.4, 203.0.113.9", [CLIENT_IP_HEADER]: "9.9.9.9" }),
    ).toBe("203.0.113.9");
    // No forwarded header: the spoofed one is dropped, not passed on.
    expect(forwarded({ [CLIENT_IP_HEADER]: "9.9.9.9" })).toBeNull();
  });

  it("follows TRUSTED_PROXY_HOPS", () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    resetConfigForTests();
    expect(forwarded({ "x-forwarded-for": "1.2.3.4, 203.0.113.9, 35.191.0.1" })).toBe(
      "203.0.113.9",
    );
  });
});

describe("Better Auth", () => {
  it("records only the proxy's client-ip header, not X-Forwarded-For", async () => {
    const h = await setupDashboardTest();
    const person = await h.signUp("Ip");
    await h.auth.handler(
      new Request(`${WEB}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB,
          "x-forwarded-for": "6.6.6.6",
          [CLIENT_IP_HEADER]: "203.0.113.9",
        },
        body: JSON.stringify({ email: person.email, password: "a-long-test-password" }),
      }),
    );
    const sessions = await h.db
      .select({ ip: schema.sessions.ipAddress })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, person.userId));
    expect(sessions.map((s) => s.ip)).toContain("203.0.113.9");
    expect(sessions.map((s) => s.ip)).not.toContain("6.6.6.6");
  });
});
