/**
 * Email verification: security review H2 and L3, and the second review's N1 (pre-account
 * takeover). Before N1, an unverified account could sign in; when the real owner of the
 * address later opened a verification link, the squatter's session, password and OAuth
 * grants survived on the now-verified account. Now no session exists before verification,
 * a never-verified account is replaced by the next sign-up for its address, an address
 * signed up more than once is verified only through a reset link, and verifying revokes
 * whatever the account had.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { parseConfig } from "@shoko/config";
import { sendEmail } from "@shoko/auth/email";
import { schema } from "@shoko/db";
import { createAgent, createApiKey } from "../lib/dashboard/agents";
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

const SQUATTER_PASSWORD = "squatters-own-password";
const OWNER_PASSWORD = "the-owners-own-password";

const signInStatus = async (email: string, password: string) =>
  (await post("/sign-in/email", { email, password })).status;

/** Every verification link sent to `email`, oldest first. */
const verificationLinks = (email: string) =>
  h.outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? []);

const open = (link: string) => h.auth.handler(new Request(link, { redirect: "manual" }));

const userRow = async (email: string) =>
  (await h.db.select().from(schema.users).where(eq(schema.users.email, email)))[0];

async function resetPassword(email: string, newPassword: string) {
  expect((await post("/request-password-reset", { email })).status).toBe(200);
  const link = h.outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/reset-password\?token=\S+/g) ?? [])
    .pop()!;
  const token = new URL(link).searchParams.get("token")!;
  const res = await post("/reset-password", { token, newPassword });
  expect(res.status).toBe(200);
}

describe("no session before verification (N1)", () => {
  it("sign-up neither signs in nor creates a session; sign-in is refused until verified", async () => {
    const email = `fresh-${Date.now()}@example.test`;
    const res = await post("/sign-up/email", { name: "F", email, password: "a-long-password" });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(false);
    const link = h.linkFor(email, "/verify-email");
    expect(link.startsWith(`${WEB}/api/auth/verify-email?token=`)).toBe(true);

    const signIn = await post("/sign-in/email", { email, password: "a-long-password" });
    expect(signIn.status).toBe(403);
    expect(((await signIn.json()) as { code: string }).code).toBe("EMAIL_NOT_VERIFIED");
    // A wrong password says nothing about verification.
    expect(await signInStatus(email, "not-the-password")).toBe(401);
    const user = (await userRow(email))!;
    expect(
      await h.db.select().from(schema.sessions).where(eq(schema.sessions.userId, user.id)),
    ).toEqual([]);
    // Nor can the server API create one (the session hook refuses).
    await expect(
      h.auth.api.signInEmail({ body: { email, password: "a-long-password" } }),
    ).rejects.toThrow();

    // Opening the link verifies and signs in.
    const verified = await open(link);
    expect(verified.status).toBeLessThan(400);
    expect(verified.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(true);
    expect(await signInStatus(email, "a-long-password")).toBe(200);
  });

  it("the reviewer's pre-account takeover no longer works (squatter first)", async () => {
    const victim = `victim-${Date.now()}@corp.example`;
    // 1. The squatter registers the victim's address with the squatter's password...
    expect(
      (await post("/sign-up/email", { name: "V", email: victim, password: SQUATTER_PASSWORD }))
        .status,
    ).toBe(200);
    // 2. ...and cannot sign in: there is no session to keep.
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(403);
    const squatterAccount = (await userRow(victim))!;
    const squatterLink = verificationLinks(victim).pop()!;

    // 3. The victim signs up with their own password: the squatter's account is replaced.
    expect(
      (await post("/sign-up/email", { name: "V", email: victim, password: OWNER_PASSWORD })).status,
    ).toBe(200);
    const ownerAccount = (await userRow(victim))!;
    expect(ownerAccount.id).not.toBe(squatterAccount.id);
    // The squatter's link belonged to the replaced account and no longer works.
    const stale = await open(squatterLink);
    expect(stale.headers.get("location")).toContain("error=INVALID_TOKEN");
    expect(stale.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(false);
    expect((await userRow(victim))!.emailVerified).toBe(false);

    // 4. The squatter asks for a fresh link to land in the victim's inbox (as in the PoC).
    expect((await post("/send-verification-email", { email: victim })).status).toBe(200);

    // 5. The address was signed up twice, so no link can verify it: whichever the victim
    //    opens leads to choosing a password with a reset link.
    for (const link of verificationLinks(victim).slice(1)) {
      const res = await open(link);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(`${WEB}/forgot-password?reason=repeated-sign-up`);
      expect(res.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(false);
    }
    expect((await userRow(victim))!.emailVerified).toBe(false);

    // 6. The victim resets the password from their inbox; that verifies the address.
    await resetPassword(victim, "victims-final-password");
    expect((await userRow(victim))!.emailVerified).toBe(true);
    expect(await signInStatus(victim, "victims-final-password")).toBe(200);
    // The squatter's password never worked on the verified account, nor does the earlier one.
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
    expect(await signInStatus(victim, OWNER_PASSWORD)).toBe(401);
  });

  it("a squatter who signs up again after the owner cannot get the owner's account verified with their password", async () => {
    const victim = `owner-first-${Date.now()}@corp.example`;
    await post("/sign-up/email", { name: "O", email: victim, password: OWNER_PASSWORD });
    const ownerLink = verificationLinks(victim).pop()!;
    // The squatter signs up again before the owner opens the link.
    await post("/sign-up/email", { name: "S", email: victim, password: SQUATTER_PASSWORD });
    const squatterLink = verificationLinks(victim).pop()!;
    // The owner's link belonged to the replaced account; the squatter's leads to a reset.
    const stale = await open(ownerLink);
    expect(stale.headers.get("location")).toContain("error=INVALID_TOKEN");
    expect(stale.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(false);
    expect((await userRow(victim))!.emailVerified).toBe(false);
    const res = await open(squatterLink);
    expect(res.headers.get("location")).toBe(`${WEB}/forgot-password?reason=repeated-sign-up`);
    expect((await userRow(victim))!.emailVerified).toBe(false);
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(403);
  });

  it("a verified account is never replaced and keeps its password and sessions", async () => {
    const person = await h.signUp("Verified");
    const before = (await userRow(person.email))!;
    const res = await post("/sign-up/email", {
      name: "Mallory",
      email: person.email,
      password: SQUATTER_PASSWORD,
    });
    expect(res.status).toBe(200);
    const after = (await userRow(person.email))!;
    expect(after.id).toBe(before.id);
    expect(after.emailVerified).toBe(true);
    expect(await signInStatus(person.email, SQUATTER_PASSWORD)).toBe(401);
    expect(await signInStatus(person.email, "a-long-test-password")).toBe(200);
    expect(await h.auth.api.getSession({ headers: person.headers })).not.toBeNull();
    expect(h.outbox.filter((m) => m.to === person.email).pop()?.subject).toMatch(
      /tried to create a Shoko account/,
    );
  });

  it("verifying signs out every other session, disconnects OAuth clients and revokes keys", async () => {
    // An account from before N1 could hold all of these while unverified; put them in place.
    const email = await h.signUpUnverified("Legacy");
    const user = (await userRow(email))!;
    const org = (
      await h.db
        .select({ id: schema.members.organizationId })
        .from(schema.members)
        .where(eq(schema.members.userId, user.id))
    )[0]!.id;
    await h.db.insert(schema.sessions).values({
      id: crypto.randomUUID(),
      token: `legacy-${crypto.randomUUID()}`,
      userId: user.id,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const client = crypto.randomUUID();
    await h.db.insert(schema.oauthClients).values({
      id: crypto.randomUUID(),
      clientId: client,
      redirectUris: ["http://127.0.0.1:9/cb"],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await h.db.insert(schema.oauthConsents).values({
      id: crypto.randomUUID(),
      clientId: client,
      userId: user.id,
      referenceId: org,
      scopes: ["libraries:read"],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const [agent] = await h.db
      .insert(schema.agentIdentities)
      .values({ organizationId: org, name: "legacy", createdByUserId: user.id })
      .returning();
    await h.db.insert(schema.agentApiKeys).values({
      organizationId: org,
      agentIdentityId: agent!.id,
      keyHash: `hash-${crypto.randomUUID()}`,
      start: "shk_x",
      last4: "abcd",
      createdByUserId: user.id,
    });

    const res = await open(h.linkFor(email, "/verify-email"));
    expect(res.status).toBeLessThan(400);
    const sessions = await h.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, user.id));
    // Only the session just created for the person who opened the link.
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.token.startsWith("legacy-")).toBe(false);
    expect(
      await h.db
        .select()
        .from(schema.oauthConsents)
        .where(eq(schema.oauthConsents.userId, user.id)),
    ).toEqual([]);
    expect(
      await h.db
        .select()
        .from(schema.agentApiKeys)
        .where(
          and(
            eq(schema.agentApiKeys.createdByUserId, user.id),
            isNull(schema.agentApiKeys.revokedAt),
          ),
        ),
    ).toEqual([]);
  });

  it("a never-verified account is not replaced once its address's email budget is spent", async () => {
    const email = await h.signUpUnverified("Budget", SQUATTER_PASSWORD);
    const first = (await userRow(email))!;
    // Three more sign-ups an hour may each send this address a new link; then none.
    for (let i = 0; i < 4; i++) {
      await post("/sign-up/email", { name: "B", email, password: `${OWNER_PASSWORD}-${i}` });
    }
    const last = (await userRow(email))!;
    expect(last.id).not.toBe(first.id);
    const links = verificationLinks(email);
    expect(links.length).toBe(4);
  });
});

describe("email verification (H2)", () => {
  it("invitations are accepted only by a verified, matching account", async () => {
    const owner = await h.signUp("Inviter");
    const victim = `victim-${Date.now()}@corp.example`;
    // A squatter registers the address first and never verifies it: no session at all.
    await post("/sign-up/email", { name: "Mallory", email: victim, password: SQUATTER_PASSWORD });
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(403);
    const invite = await inviteMember(h.ctxFor(owner), { email: victim, role: "member" });
    // Someone else, verified, cannot take it.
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

  it("a verified account can add libraries, invite and create agents and keys", async () => {
    const person = await h.signUp("Verified");
    const ctx = h.ctxFor(person);
    const agent = await createAgent(ctx, { name: "bot" });
    await expect(createApiKey(ctx, agent.id)).resolves.toMatchObject({ key: /^shk_/ });
    await expect(
      inviteMember(ctx, { email: "x@example.test", role: "member" }),
    ).resolves.toMatchObject({ link: expect.stringContaining("/accept-invitation/") });
  });

  it("the public resend is limited per address", async () => {
    const email = await h.signUpUnverified("Resend");
    // Better Auth's public endpoint: three emails per address per hour.
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await post("/send-verification-email", { email })).status);
    }
    expect(statuses.slice(0, 2)).toEqual([200, 200]);
    expect(statuses[3]).toBe(429);
  });
});

describe("sign-up does not reveal registered addresses (L3, N1)", () => {
  it("answers the same for a new, a never-verified and a verified address", async () => {
    const verified = await h.signUp("Known");
    const unverified = await h.signUpUnverified("Pending");
    const fresh = `new-${Date.now()}@example.test`;
    const answers = await Promise.all(
      [verified.email, unverified, fresh].map((email) =>
        post("/sign-up/email", { name: "x", email, password: "another-long-password" }),
      ),
    );
    const shape = (j: { token: unknown; user: Record<string, unknown> }) => ({
      token: j.token,
      keys: Object.keys(j.user).sort(),
      emailVerified: j.user.emailVerified,
    });
    const shapes = await Promise.all(answers.map(async (r) => [r.status, shape(await r.json())]));
    expect(shapes[1]).toEqual(shapes[0]);
    expect(shapes[2]).toEqual(shapes[0]);
    // The owner of the verified address hears about it; nothing else happens to it.
    expect(h.outbox.filter((m) => m.to === verified.email).pop()?.subject).toMatch(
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
