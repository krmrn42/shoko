/**
 * Security review H2: sign-up had no per-address or global limit, and dynamically
 * registered OAuth clients piled up forever.
 */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { CLIENT_IP_HEADER } from "@shoko/auth/client-ip";
import { SIGNUPS_PER_HOUR, SIGNUPS_PER_IP_PER_HOUR } from "@shoko/auth/limits";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { deleteUnusedOAuthClients } from "../src/maintenance/oauth-clients";
import { setupDashboardTest, WEB } from "../../web/test/helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeEach(async () => {
  h = await setupDashboardTest();
});

const signUp = (ip?: string) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        ...(ip ? { [CLIENT_IP_HEADER]: ip } : {}),
      },
      body: JSON.stringify({
        name: "x",
        email: `s-${crypto.randomUUID()}@example.test`,
        password: "a-long-test-password",
      }),
    }),
  );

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

  it(`stops everyone after ${SIGNUPS_PER_HOUR} sign-ups an hour`, async () => {
    await consumeCounter(h.db, {
      key: "signup-global",
      windowMs: 60 * 60_000,
      max: SIGNUPS_PER_HOUR,
      amount: SIGNUPS_PER_HOUR,
    });
    const refused = await signUp("192.0.2.7");
    expect(refused.status).toBe(429);
    expect(await refused.text()).toMatch(/too many sign-ups/);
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
