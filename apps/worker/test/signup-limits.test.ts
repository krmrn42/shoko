/**
 * Security review H2: sign-up had no per-address or global limit, and dynamically
 * registered OAuth clients piled up forever. Second review N6: the global brake counted
 * every attempt before validation and IPv6 clients per exact address, so ~40 addresses (or
 * one /64) could refuse sign-up to everyone for an hour.
 */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createAuth } from "@shoko/auth";
import { CLIENT_IP_HEADER, rateLimitKeyForIp } from "@shoko/auth/client-ip";
import {
  SIGNUPS_PER_HOUR,
  SIGNUPS_PER_IP_PER_HOUR,
  SIGNUPS_PER_IP_PER_HOUR_BRAKED,
} from "@shoko/auth/limits";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { consumeCounter, peekCounter } from "@shoko/db/counters";
import { deleteUnusedOAuthClients } from "../src/maintenance/oauth-clients";
import { setupDashboardTest, WEB } from "../../web/test/helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeEach(async () => {
  h = await setupDashboardTest();
});

const signUp = (ip?: string, body: { email?: string; password?: string } = {}, auth = h.auth) =>
  auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        ...(ip ? { [CLIENT_IP_HEADER]: ip } : {}),
      },
      body: JSON.stringify({
        name: "x",
        email: body.email ?? `s-${crypto.randomUUID()}@example.test`,
        password: body.password ?? "a-long-test-password",
      }),
    }),
  );

const globalCount = async () => (await peekCounter(h.db, "signup-global", 60 * 60_000)).count;

describe("sign-up limits", () => {
  it(`allows ${SIGNUPS_PER_IP_PER_HOUR} sign-ups an hour per client address`, async () => {
    for (let i = 0; i < SIGNUPS_PER_IP_PER_HOUR; i++) {
      expect((await signUp("203.0.113.9")).status).toBe(200);
    }
    const refused = await signUp("203.0.113.9");
    expect(refused.status).toBe(429);
    expect(await refused.text()).toMatch(/from your network/);
    expect((await signUp("198.51.100.1")).status).toBe(200);
  });

  it("counts an IPv6 client by its /64 (N6)", async () => {
    for (let i = 1; i <= SIGNUPS_PER_IP_PER_HOUR; i++) {
      expect((await signUp(`2001:db8::${i.toString(16)}`)).status).toBe(200);
    }
    expect((await signUp("2001:db8::ffff:1")).status).toBe(429);
    expect((await signUp("2001:db8:0:0:abcd::9")).status).toBe(429);
    // The next /64 is someone else.
    expect((await signUp("2001:db8:0:1::1")).status).toBe(200);
  });

  it("the reviewer's junk attempts from one /64 do not lock anyone else out (N6)", async () => {
    const known = await h.signUp("Junk");
    const before = await globalCount();
    const statuses = new Map<number, number>();
    for (let i = 0; i < 200; i++) {
      // Invalid (short password) or for an existing address, from 40 addresses of one /64.
      const ip = `2001:db8::${Math.floor(i / 5).toString(16)}`;
      const res =
        i % 2 === 0
          ? await signUp(ip, { email: "junk@example.test", password: "short" })
          : await signUp(ip, { email: known.email });
      statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
    }
    // Nothing counted towards the global brake: no account was created.
    expect(await globalCount()).toBe(before);
    expect(statuses.get(429) ?? 0).toBeGreaterThan(0);
    const legit = await signUp("203.0.113.7");
    expect(legit.status).toBe(200);
  });

  it("invalid attempts do not use up the client's own allowance either (N6)", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await signUp("192.0.2.40", { password: "short" })).status).toBe(400);
    }
    expect((await signUp("192.0.2.40")).status).toBe(200);
  });

  it(`after ${SIGNUPS_PER_HOUR} accounts an hour, the brake slows sign-up per address instead of refusing everyone (N6)`, async () => {
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "warn", {}, (line) => lines.push(line), { redact: false }),
      sendEmail: async () => undefined,
    });
    await consumeCounter(h.db, {
      key: "signup-global",
      windowMs: 60 * 60_000,
      max: SIGNUPS_PER_HOUR,
      amount: SIGNUPS_PER_HOUR,
    });
    for (const ip of ["192.0.2.7", "198.51.100.7", "2001:db8:5::1"]) {
      for (let i = 0; i < SIGNUPS_PER_IP_PER_HOUR_BRAKED; i++) {
        expect((await signUp(ip, {}, auth)).status).toBe(200);
      }
      const refused = await signUp(ip, {}, auth);
      expect(refused.status).toBe(429);
      expect(await refused.text()).toMatch(/from your network/);
    }
    // One alert line, however many sign-ups came while the brake was on.
    const alerts = lines.filter((l) => l.includes('"alert":"signup-brake"'));
    expect(alerts).toHaveLength(1);
    expect(JSON.parse(alerts[0]!)).toMatchObject({ severity: "ERROR" });
  });

  it("Better Auth's own limits (sign-in, reset, resend) also count an IPv6 client by its /64 (N6)", async () => {
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      sendEmail: async () => undefined,
      rateLimit: true,
    });
    const signIn = (ip: string) =>
      auth.handler(
        new Request(`${WEB}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: WEB, [CLIENT_IP_HEADER]: ip },
          body: JSON.stringify({ email: "nobody@example.test", password: "a-long-test-password" }),
        }),
      );
    // Better Auth allows 3 sign-in attempts per 10 s per client.
    const statuses = [];
    for (const ip of ["2001:db8:7::1", "2001:db8:7::2", "2001:db8:7::3", "2001:db8:7::4"]) {
      statuses.push((await signIn(ip)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect((await signIn("2001:db8:8::1")).status).toBe(401);
  });

  it("rateLimitKeyForIp", () => {
    expect(rateLimitKeyForIp("203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKeyForIp("2001:DB8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKeyForIp("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKeyForIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(rateLimitKeyForIp("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitKeyForIp("not an ip")).toBeNull();
    expect(rateLimitKeyForIp(null)).toBeNull();
  });
});

describe("unused OAuth clients", () => {
  it("deletes dynamically registered clients nobody approved within a day", async () => {
    const register = async (name: string) => {
      const res = await h.auth.handler(
        new Request(`${WEB}/api/auth/oauth2/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: name,
            redirect_uris: ["http://127.0.0.1:9/cb"],
            token_endpoint_auth_method: "none",
          }),
        }),
      );
      return ((await res.json()) as { client_id: string }).client_id;
    };
    const stale = await register("stale");
    const fresh = await register("fresh");
    const approved = await register("approved");
    const person = await h.signUp("Approver");
    await h.db.insert(schema.oauthConsents).values({
      id: crypto.randomUUID(),
      clientId: approved,
      userId: person.userId,
      referenceId: person.organizationId,
      scopes: ["libraries:read"],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await h.db
      .update(schema.oauthClients)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60_000) })
      .where(sql`${schema.oauthClients.clientId} in (${stale}, ${approved})`);

    expect(await deleteUnusedOAuthClients(h.db)).toBe(1);
    const left = await h.db.select({ id: schema.oauthClients.clientId }).from(schema.oauthClients);
    expect(left.map((c) => c.id).sort()).toEqual([approved, fresh].sort());
    const [gone] = await h.db
      .select()
      .from(schema.oauthClients)
      .where(eq(schema.oauthClients.clientId, stale));
    expect(gone).toBeUndefined();
  });
});
