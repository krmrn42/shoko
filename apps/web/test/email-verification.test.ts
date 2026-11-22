/**
 * Security review H2 (email verification) and L3 (sign-up does not reveal registered
 * addresses). Before the fix, sign-up signed in at once, nothing needed a verified address,
 * an unverified squatter could accept an invitation sent to the address it registered, and
 * sign-up for an existing address answered "User already exists".
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { parseConfig } from "@shoko/config";
import { sendEmail } from "@shoko/auth/email";
import { createAgent, createApiKey } from "../lib/dashboard/agents";
import { resendVerification } from "../lib/dashboard/account";
import { createLibrary, listLibraries } from "../lib/dashboard/libraries";
import { inviteMember } from "../lib/dashboard/members";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

const post = (path: string, body: unknown, cookie?: string) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );

describe("email verification (H2)", () => {
  it("an unverified account can browse but not add libraries, invite or create agents", async () => {
    const person = await h.signUp("Unverified", { verified: false });
    const ctx = h.ctxFor(person);
    await expect(listLibraries(ctx)).resolves.toEqual([]);
    const verify = /Verify your email address first/;
    await expect(
      createLibrary(ctx, { sourceType: "github_public", values: { repo: "o/a" } }),
    ).rejects.toThrow(verify);
    await expect(inviteMember(ctx, { email: "x@example.test", role: "member" })).rejects.toThrow(
      verify,
    );
    await expect(createAgent(ctx, { name: "bot" })).rejects.toThrow(verify);
    // Better Auth's own invite endpoint refuses too.
    const direct = await post(
      "/organization/invite-member",
      { email: "y@example.test", role: "member", organizationId: person.organizationId },
      person.headers.get("cookie")!,
    );
    expect(direct.status).toBe(403);

    await h.verifyEmail(person.email);
    await expect(
      createLibrary(ctx, { sourceType: "github_public", values: { repo: "o/a" } }),
    ).resolves.toMatchObject({ queued: true });
    const agent = await createAgent(ctx, { name: "bot" });
    await expect(createApiKey(ctx, agent.id)).resolves.toMatchObject({ key: /^shk_/ });
  });

  it("sign-up neither signs in nor creates a session before verification", async () => {
    const email = `fresh-${Date.now()}@example.test`;
    const res = await post("/sign-up/email", { name: "F", email, password: "a-long-password" });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(false);
    const link = h.linkFor(email, "/verify-email");
    expect(link.startsWith(`${WEB}/api/auth/verify-email?token=`)).toBe(true);
  });

  it("invitations are accepted only by a verified, matching account", async () => {
    const owner = await h.signUp("Inviter");
    const victim = `victim-${Date.now()}@corp.example`;
    // A squatter registers the address first and never verifies it.
    await post("/sign-up/email", {
      name: "Mallory",
      email: victim,
      password: "a-long-test-password",
    });
    const squatter = await h.signIn(victim);
    const invite = await inviteMember(h.ctxFor(owner), { email: victim, role: "member" });
    const accepted = await post(
      "/organization/accept-invitation",
      { invitationId: invite.id },
      squatter,
    );
    expect(accepted.status).toBe(403);
    // Someone else, verified, cannot take it either.
    const other = await h.signUp("Other");
    const stolen = await post(
      "/organization/accept-invitation",
      { invitationId: invite.id },
      other.headers.get("cookie")!,
    );
    expect(stolen.status).toBe(403);
    // Once the address is verified (the link went to that inbox), the matching account can.
    const cookie = await h.verifyEmail(victim);
    const ok = await post("/organization/accept-invitation", { invitationId: invite.id }, cookie);
    expect(ok.status).toBe(200);
  });

  it("resending the link is limited per person and per address", async () => {
    const person = await h.signUp("Resend", { verified: false });
    const before = h.outbox.length;
    await resendVerification(h.ctxFor(person));
    expect(h.outbox.length).toBe(before + 1);
    await expect(resendVerification(h.ctxFor(person))).rejects.toThrow(/send it again in \d+ s/);
    // Better Auth's public endpoint: three emails per address per hour.
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await post("/send-verification-email", { email: person.email })).status);
    }
    expect(statuses.slice(0, 2)).toEqual([200, 200]);
    expect(statuses[3]).toBe(429);
  });
});

describe("sign-up does not reveal registered addresses (L3)", () => {
  it("answers the same for a new and an existing address", async () => {
    const existing = await h.signUp("Known");
    const fresh = `new-${Date.now()}@example.test`;
    const a = await post("/sign-up/email", {
      name: "x",
      email: existing.email,
      password: "another-long-password",
    });
    const b = await post("/sign-up/email", { name: "x", email: fresh, password: "a-long-pass1" });
    expect(a.status).toBe(b.status);
    const shape = (j: { token: unknown; user: Record<string, unknown> }) => ({
      token: j.token,
      keys: Object.keys(j.user).sort(),
      emailVerified: j.user.emailVerified,
    });
    expect(shape(await a.json())).toEqual(shape(await b.json()));
    // The owner of the existing address hears about it; nothing else happens.
    expect(h.outbox.filter((m) => m.to === existing.email).pop()?.subject).toMatch(
      /tried to create a Shoko account/,
    );
  });
});

describe("console email fallback", () => {
  afterEach(() => vi.restoreAllMocks());
  const base = {
    DATABASE_URL: "postgres://u:p@localhost/db",
    BETTER_AUTH_SECRET: "x".repeat(40),
    WORKER_SHARED_SECRET: "y".repeat(20),
  };
  const message = {
    to: "alice@corp.example",
    subject: "Verify your email for Shoko",
    text: "Open https://stillshoko.com/api/auth/verify-email?token=secret-token",
  };

  it("in production, web refuses to start without email, and sending without it fails silently for no one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const prod = {
      ...base,
      NODE_ENV: "production",
      WEB_PUBLIC_URL: "https://stillshoko.com",
      EMBEDDING_PROVIDER: "voyage",
      VOYAGE_API_KEY: "pa-x",
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    };
    expect(() => parseConfig(prod)).toThrow(/RESEND_API_KEY/);
    // Should a configuration without email reach sendEmail anyway, it throws: nothing is
    // pretended sent, and nothing of the message is logged.
    const config = {
      ...parseConfig({ ...prod, RESEND_API_KEY: "re_x" }),
      email: null,
      emailConsoleFallback: false,
    };
    await expect(sendEmail(config, message)).rejects.toThrow(/not configured/);
    const logged = JSON.stringify([...warn.mock.calls, ...info.mock.calls]);
    expect(logged).not.toContain("alice");
    expect(logged).not.toContain("secret-token");
  });

  it("logs the whole message locally, so developers can open links", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await sendEmail(parseConfig(base), message);
    expect(JSON.stringify(info.mock.calls)).toContain("secret-token");
  });
});
