/**
 * Email verification: security review H2 and L3, and the second review's N1 (pre-account
 * takeover). Before N1, an unverified account could sign in; when the real owner of the
 * address later opened a verification link, the squatter's session, password and OAuth
 * grants survived on the now-verified account. Now no session exists before verification,
 * a never-verified account is replaced by the next sign-up for its address, and verifying revokes
 * whatever the account had.
 *
 * Third review (F1, F2): a squatter could shield their account from replacement by spending
 * the address's email budget with public resends, and the "contended" mark was a fixed
 * 24-hour window that later links outlived. Now every valid sign-up replaces a never-verified
 * account, a verification link verifies with the sign-up's password only in the browser that
 * signed up (its cookie), everyone else chooses a password, and sign-in answers an unverified
 * account as a wrong password whatever the password.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth } from "@shoko/auth";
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

/** Open a link in a browser holding `cookie` (none: another device). */
const open = (link: string, cookie?: string) =>
  h.auth.handler(new Request(link, { redirect: "manual", headers: cookie ? { cookie } : {} }));

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

const hasSession = (res: Response) =>
  res.headers.getSetCookie().some((c) => c.includes("session_token"));

const HOUR = 3600_000;

const userRow = async (email: string) =>
  (await h.db.select().from(schema.users).where(eq(schema.users.email, email)))[0];

describe("no session before verification (N1)", () => {
  it("sign-up neither signs in nor creates a session; sign-in is refused until verified", async () => {
    const email = `fresh-${Date.now()}@example.test`;
    const res = await post("/sign-up/email", { name: "F", email, password: "a-long-password" });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.includes("session_token"))).toBe(false);
    const browser = cookieOf(res);
    const link = h.linkFor(email, "/verify-email");
    expect(link.startsWith(`${WEB}/api/auth/verify-email?token=`)).toBe(true);

    // F2: the right and a wrong password get the same answer as an unknown address.
    const right = await post("/sign-in/email", { email, password: "a-long-password" });
    const wrong = await post("/sign-in/email", { email, password: "not-the-password" });
    const unknown = await post("/sign-in/email", {
      email: `nobody-${Date.now()}@example.test`,
      password: "a-long-password",
    });
    const answers = await Promise.all(
      [right, wrong, unknown].map(async (r) => [r.status, await r.json()]),
    );
    expect(answers[0]).toEqual([
      401,
      expect.objectContaining({ code: "INVALID_EMAIL_OR_PASSWORD" }),
    ]);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    const user = (await userRow(email))!;
    expect(
      await h.db.select().from(schema.sessions).where(eq(schema.sessions.userId, user.id)),
    ).toEqual([]);
    // Nor can the server API create one (the session hook refuses).
    await expect(
      h.auth.api.signInEmail({ body: { email, password: "a-long-password" } }),
    ).rejects.toThrow();

    // Opening the link in the browser that signed up verifies and signs in.
    const verified = await open(link, browser);
    expect(verified.status).toBeLessThan(400);
    expect(hasSession(verified)).toBe(true);
    expect(await signInStatus(email, "a-long-password")).toBe(200);
    // The proof is spent.
    expect(
      await h.db.select().from(schema.signUpProofs).where(eq(schema.signUpProofs.userId, user.id)),
    ).toEqual([]);
  });

  it("the reviewer's budget shield (F1): resends cannot stop the owner's sign-up from replacing the squatter", async () => {
    const victim = `victim-shield-${Date.now()}@corp.example`;
    // 1. The squatter registers the address and spends its resend budget.
    const squatter = cookieOf(
      await post("/sign-up/email", { name: "V", email: victim, password: SQUATTER_PASSWORD }),
    );
    const squatterAccount = (await userRow(victim))!;
    const resends: number[] = [];
    for (let i = 0; i < 4; i++) {
      resends.push((await post("/send-verification-email", { email: victim })).status);
    }
    expect(resends).toEqual([200, 200, 200, 429]);
    const before = verificationLinks(victim).length;

    // 2. The owner signs up: the squatter's account is replaced, and the owner is emailed.
    const signUp = await post("/sign-up/email", {
      name: "V",
      email: victim,
      password: OWNER_PASSWORD,
    });
    expect(signUp.status).toBe(200);
    const owner = cookieOf(signUp);
    expect((await userRow(victim))!.id).not.toBe(squatterAccount.id);
    expect(verificationLinks(victim).length).toBe(before + 1);

    // 3. Whatever the owner opens: older links are dead; the newest verifies the owner's own
    //    password, in the owner's browser.
    for (const link of verificationLinks(victim).slice(0, -1)) {
      const res = await open(link, owner);
      expect(hasSession(res)).toBe(false);
    }
    expect((await userRow(victim))!.emailVerified).toBe(false);
    // The squatter's browser cannot use the owner's link either (and never gets it).
    const stolen = await open(verificationLinks(victim).pop()!, squatter);
    expect(hasSession(stolen)).toBe(false);
    expect((await userRow(victim))!.emailVerified).toBe(false);
    const res = await open(verificationLinks(victim).pop()!, owner);
    expect(hasSession(res)).toBe(true);
    expect(await signInStatus(victim, OWNER_PASSWORD)).toBe(200);
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
  });

  it("a sign-up over the address's email budget still replaces the account, silently", async () => {
    const victim = `budget-${Date.now()}@corp.example`;
    // The squatter spends the sign-up email budget (3 an hour) with sign-ups of their own.
    for (let i = 0; i < 4; i++) {
      await post("/sign-up/email", { name: "S", email: victim, password: SQUATTER_PASSWORD });
    }
    expect(verificationLinks(victim)).toHaveLength(3);
    const squatterAccount = (await userRow(victim))!;
    // The owner's sign-up: same answer, the account is replaced, no email.
    const signUp = await post("/sign-up/email", {
      name: "O",
      email: victim,
      password: OWNER_PASSWORD,
    });
    expect(signUp.status).toBe(200);
    expect((await userRow(victim))!.id).not.toBe(squatterAccount.id);
    expect(verificationLinks(victim)).toHaveLength(3);
    // Every link in the inbox belonged to a replaced account.
    for (const link of verificationLinks(victim)) {
      const res = await open(link, cookieOf(signUp));
      expect(hasSession(res)).toBe(false);
      expect(res.headers.get("location")).toContain("error=INVALID_TOKEN");
    }
    // The resend has its own budget, so the owner gets a link, which verifies in their browser.
    expect((await post("/send-verification-email", { email: victim })).status).toBe(200);
    expect(hasSession(await open(verificationLinks(victim).pop()!, cookieOf(signUp)))).toBe(true);
    expect(await signInStatus(victim, OWNER_PASSWORD)).toBe(200);
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
  });

  it("a squatter who signs up after the owner: the owner's click never activates the squatter's password", async () => {
    const victim = `owner-first-${Date.now()}@corp.example`;
    const owner = cookieOf(
      await post("/sign-up/email", { name: "O", email: victim, password: OWNER_PASSWORD }),
    );
    const ownerLink = verificationLinks(victim).pop()!;
    // F2's oracle is gone: the squatter's password answers the same before and after.
    const probe = async () => {
      const r = await post("/sign-in/email", { email: victim, password: SQUATTER_PASSWORD });
      return [r.status, await r.json()];
    };
    const beforeReplacing = await probe();
    await post("/sign-up/email", { name: "S", email: victim, password: SQUATTER_PASSWORD });
    expect(await probe()).toEqual(beforeReplacing);
    const squatterLink = verificationLinks(victim).pop()!;
    // The owner's link belonged to the replaced account.
    const stale = await open(ownerLink, owner);
    expect(stale.headers.get("location")).toContain("error=INVALID_TOKEN");
    expect(hasSession(stale)).toBe(false);
    // The squatter's link, opened by the owner, leads to choosing a password.
    const res = await open(squatterLink, owner);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/reset-password");
    expect(location.searchParams.get("reason")).toBe("verify-elsewhere");
    expect(hasSession(res)).toBe(false);
    expect((await userRow(victim))!.emailVerified).toBe(false);
    // Choosing it verifies the address with the owner's password and signs the owner in.
    const chosen = await post("/reset-password", {
      token: location.searchParams.get("token"),
      newPassword: "the-owners-chosen-password",
    });
    expect(chosen.status).toBe(200);
    expect(await chosen.json()).toMatchObject({ status: true, signedIn: true });
    expect(hasSession(chosen)).toBe(true);
    expect((await userRow(victim))!.emailVerified).toBe(true);
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
    expect(await signInStatus(victim, "the-owners-chosen-password")).toBe(200);
  });

  it("the reviewer's lapsed contention window (F2): a link resent after 24 hours still verifies nothing", async () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(t0);
      const victim = `victim-window-${t0}@corp.example`;
      const owner = cookieOf(
        await post("/sign-up/email", { name: "O", email: victim, password: OWNER_PASSWORD }),
      );
      await post("/sign-up/email", { name: "S", email: victim, password: SQUATTER_PASSWORD });
      vi.setSystemTime(t0 + 23 * HOUR + 50 * 60_000);
      expect((await post("/send-verification-email", { email: victim })).status).toBe(200);
      const fresh = verificationLinks(victim).pop()!;
      vi.setSystemTime(t0 + 24 * HOUR + 10 * 60_000);
      const res = await open(fresh, owner);
      expect(hasSession(res)).toBe(false);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/reset-password");
      expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
      expect((await userRow(victim))!.emailVerified).toBe(false);

      // Variant: the squatter replaces the owner's account again near the end of the day.
      const second = `victim-window2-${t0}@corp.example`;
      await post("/sign-up/email", { name: "S", email: second, password: SQUATTER_PASSWORD });
      await post("/sign-up/email", { name: "S", email: second, password: SQUATTER_PASSWORD });
      vi.setSystemTime(t0 + 47 * HOUR);
      const owner2 = cookieOf(
        await post("/sign-up/email", { name: "O", email: second, password: OWNER_PASSWORD }),
      );
      vi.setSystemTime(t0 + 47 * HOUR + 60_000);
      await post("/sign-up/email", { name: "S", email: second, password: SQUATTER_PASSWORD });
      vi.setSystemTime(t0 + 48 * HOUR + 60_000);
      const res2 = await open(verificationLinks(second).pop()!, owner2);
      expect(hasSession(res2)).toBe(false);
      expect(await signInStatus(second, SQUATTER_PASSWORD)).toBe(401);
      expect((await userRow(second))!.emailVerified).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the owner's own link opened on another device asks for a password, then signs in there", async () => {
    const email = `phone-${Date.now()}@example.test`;
    await post("/sign-up/email", {
      name: "P",
      email,
      password: OWNER_PASSWORD,
      callbackURL: "/accept-invitation/abc",
    });
    const res = await open(verificationLinks(email).pop()!);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/reset-password");
    expect(location.searchParams.get("next")).toBe("/accept-invitation/abc");
    expect((await userRow(email))!.emailVerified).toBe(false);
    const chosen = await post("/reset-password", {
      token: location.searchParams.get("token"),
      newPassword: "chosen-on-the-phone",
    });
    expect(await chosen.json()).toMatchObject({ signedIn: true });
    const session = await h.auth.api.getSession({
      headers: new Headers({ cookie: cookieOf(chosen) }),
    });
    expect(session?.user.email).toBe(email);
    expect(session?.user.emailVerified).toBe(true);
    expect(await signInStatus(email, OWNER_PASSWORD)).toBe(401);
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

    await h.verifyEmail(email);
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
});

describe("email verification (H2)", () => {
  it("invitations are accepted only by a verified, matching account", async () => {
    const owner = await h.signUp("Inviter");
    const victim = `victim-${Date.now()}@corp.example`;
    // A squatter registers the address first and never verifies it: no session at all.
    await post("/sign-up/email", { name: "Mallory", email: victim, password: SQUATTER_PASSWORD });
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
    const invite = await inviteMember(h.ctxFor(owner), { email: victim, role: "member" });
    // Someone else, verified, cannot take it.
    const other = await h.signUp("Other");
    const stolen = await post(
      "/organization/accept-invitation",
      { invitationId: invite.id },
      other.headers.get("cookie")!,
    );
    expect(stolen.status).toBe(403);
    // The inbox owner opens the squatter's link: no session; they choose their password
    // (F1), which verifies the address and signs them in; then the invitation is theirs.
    const opened = await open(verificationLinks(victim).pop()!);
    expect(hasSession(opened)).toBe(false);
    const token = new URL(opened.headers.get("location")!).searchParams.get("token");
    const chosen = await post("/reset-password", { token, newPassword: OWNER_PASSWORD });
    expect(await chosen.json()).toMatchObject({ signedIn: true });
    const ok = await post(
      "/organization/accept-invitation",
      { invitationId: invite.id },
      cookieOf(chosen),
    );
    expect(ok.status).toBe(200);
    expect(await signInStatus(victim, SQUATTER_PASSWORD)).toBe(401);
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
    // F1: each sets the same sign-up cookie (name and attributes; the value is random).
    const cookies = answers.map((r) =>
      r.headers.getSetCookie().map((c) => c.replace(/=[^;]*/, "=<secret>")),
    );
    expect(cookies[0]).toEqual([
      "shoko-sign-up=<secret>; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax",
    ]);
    expect(cookies[1]).toEqual(cookies[0]);
    expect(cookies[2]).toEqual(cookies[0]);
    // The owner of the verified address hears about it; nothing else happens to it.
    expect(h.outbox.filter((m) => m.to === verified.email).pop()?.subject).toMatch(
      /tried to create a Shoko account/,
    );
  });
});

describe("sign-up timing (F1)", () => {
  it("answers a new, a never-verified and a verified address in the same time", async () => {
    const outbox: unknown[] = [];
    const floored = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      sendEmail: async (m) => void outbox.push(m),
      signUpMinimumMs: 400,
    });
    const timed = async (email: string, ip: string) => {
      const started = performance.now();
      const res = await floored.handler(
        new Request(`${WEB}/api/auth/sign-up/email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: WEB, "x-shoko-client-ip": ip },
          body: JSON.stringify({ name: "x", email, password: "another-long-password" }),
        }),
      );
      expect(res.status).toBe(200);
      return performance.now() - started;
    };
    const times: number[][] = [[], [], []];
    for (let i = 0; i < 3; i++) {
      const verified = (await h.signUp(`Timed${i}`)).email;
      const pending = await h.signUpUnverified(`TimedPending${i}`);
      const fresh = `timed-${i}-${Date.now()}@example.test`;
      for (const [n, email] of [fresh, pending, verified].entries()) {
        times[n]!.push(await timed(email, `10.77.${i}.${n}`));
      }
    }
    for (const t of times.flat()) expect(t).toBeGreaterThanOrEqual(395);
    const medians = times.map((t) => t.sort((a, b) => a - b)[1]!);
    expect(Math.max(...medians) - Math.min(...medians)).toBeLessThan(60);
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
