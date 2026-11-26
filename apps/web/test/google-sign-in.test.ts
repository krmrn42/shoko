/**
 * Sign in and sign up with Google (issue #62), through Better Auth's real endpoints against
 * the fake Google (`@shoko/auth/testing`): the same code production runs after the redirect
 * to Google. One test (or group) per acceptance criterion and per rule of the gate.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createAuth, type Auth } from "@shoko/auth";
import {
  GOOGLE_SIGN_IN_ERRORS,
  admitIdentity,
  pointGoogleAtFake,
  type IdentityToAdmit,
} from "@shoko/auth/google";
import {
  SIGNUPS_PER_HOUR,
  SIGNUPS_PER_IP_PER_HOUR,
  recordRejectedAddress,
} from "@shoko/auth/limits";
import { FakeGoogle, type FakeGoogleAccount, type FakeGoogleChoice } from "@shoko/auth/testing";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { fixtures } from "@shoko/db/testing";
import { changePassword, setPassword, signInMethods } from "../lib/dashboard/account";
import { ActionError, ValidationError } from "../lib/dashboard/context";
import { deleteAccount } from "../lib/dashboard/organization";
import { googleSignInError, withoutGoogleError } from "../lib/google-sign-in";
import { setupDashboardTest, WEB } from "./helpers";

const FAKE = "http://localhost:4199";
const CLIENT = { id: "shoko-test.apps.googleusercontent.com", secret: "fake-google-secret-0001" };
const REDIRECT = `${WEB}/api/auth/callback/google`;

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
let google: FakeGoogle;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  h = await setupDashboardTest({
    GOOGLE_CLIENT_ID: CLIENT.id,
    GOOGLE_CLIENT_SECRET: CLIENT.secret,
    FAKE_GOOGLE_URL: FAKE,
  });
  google = new FakeGoogle({
    baseUrl: FAKE,
    clientId: CLIENT.id,
    clientSecret: CLIENT.secret,
    redirectUri: REDIRECT,
  });
  // The only outside service: Better Auth's code exchange goes to the fake, nothing else out.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(FAKE)) throw new Error(`unexpected request to ${request.url}`);
    return google.handle(request);
  });
});
afterAll(() => vi.stubGlobal("fetch", realFetch));
beforeEach(async () => {
  await h.db.execute(sql`delete from counters`);
  h.outbox.length = 0;
});

/** A browser: its cookies, and the address its requests come from. */
class Browser {
  private readonly jar = new Map<string, string>();
  /** Names of the cookies this browser holds. */
  get cookieNames(): string[] {
    return [...this.jar.keys()].sort();
  }
  constructor(
    readonly ip = `10.62.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  ) {}

  get cookie(): string {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  get headers(): Headers {
    return new Headers({ cookie: this.cookie, origin: WEB });
  }
  /** The Better Auth instance this browser talks to (the shared one unless set). */
  auth: Auth | undefined;
  async send(url: string | URL, init: RequestInit = {}): Promise<Response> {
    const res = await (this.auth ?? h.auth).handler(
      new Request(new URL(url, WEB), {
        redirect: "manual",
        ...init,
        headers: {
          Origin: WEB,
          "x-shoko-client-ip": this.ip,
          ...(this.jar.size ? { cookie: this.cookie } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
      }),
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)];
      if (value === "" || /max-age=0/i.test(line)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return res;
  }

  /** Press "Continue with Google": returns Google's URL the browser is sent to. */
  async start(options: { next?: string; body?: Record<string, unknown> } = {}): Promise<string> {
    const res = await this.send("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "google",
        callbackURL: options.next ?? "/app",
        errorCallbackURL: "/sign-in",
        ...options.body,
      }),
    });
    if (!res.ok) throw new Error(`sign-in/social failed: ${res.status} ${await res.text()}`);
    const { url } = (await res.json()) as { url: string };
    return url;
  }

  /** The whole journey: to Google, `choice` there, back to Shoko. Returns where it lands. */
  async google(
    choice: FakeGoogleChoice,
    options: { next?: string; body?: Record<string, unknown> } = {},
  ): Promise<URL> {
    const back = google.choose(await this.start(options), choice);
    const res = await this.send(back);
    expect(res.status).toBe(302);
    return new URL(res.headers.get("location")!, WEB);
  }

  session() {
    return h.auth.api.getSession({ headers: this.headers });
  }
}

/** What the sign-in page says for an error code. */
const said = (code: string | null) => {
  const error = googleSignInError(code);
  return error ? `${error.title} ${error.detail}` : null;
};

const person = (name: string, extra: Partial<FakeGoogleAccount> = {}): FakeGoogleAccount => ({
  name,
  email: `${name.toLowerCase().replace(/\W+/g, ".")}-${randomBytes(3).toString("hex")}@gmail.test`,
  ...extra,
});

const usersWith = (email: string) =>
  h.db.select().from(schema.users).where(eq(schema.users.email, email.toLowerCase()));
const accountsOf = (userId: string) =>
  h.db.select().from(schema.accounts).where(eq(schema.accounts.userId, userId));
const count = async (table: string) =>
  Number((await h.db.execute(sql.raw(`select count(*)::int as n from ${table}`))).rows[0]!.n);
const everything = async () => ({
  users: await count("users"),
  accounts: await count("accounts"),
  sessions: await count("sessions"),
  organizations: await count("organizations"),
  members: await count("members"),
});

describe("the request Shoko sends to Google", () => {
  it("asks for openid, email and profile only, with PKCE, the account chooser and the registered redirect URI", async () => {
    const url = new URL(await new Browser().start());
    expect(`${url.origin}${url.pathname}`).toBe(`${FAKE}/o/oauth2/v2/auth`);
    expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual([
      "email",
      "openid",
      "profile",
    ]);
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(url.searchParams.get("client_id")).toBe(CLIENT.id);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.has("include_granted_scopes")).toBe(false);
    expect(url.searchParams.has("access_type")).toBe(false);
  });

  // What the privacy page must be able to say about cookies.
  it("sets one short-lived cookie for the trip to Google, gone once the person is signed in", async () => {
    const browser = new Browser();
    const url = await browser.start();
    expect(browser.cookieNames).toEqual(["better-auth.state"]);
    await browser.send(google.choose(url, { account: person("Cookie") }));
    expect(browser.cookieNames).toEqual(["better-auth.session_token"]);
  });

  it("does not accept a Google ID token posted by a client: the redirect is the only way in", async () => {
    const res = await new Browser().send("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google", idToken: { token: "a.b.c" } }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("ID_TOKEN_NOT_SUPPORTED");
  });
});

describe("a new person through Google", () => {
  it("gets a verified account with its own organization, a session in it, and no email", async () => {
    const ada = person("Ada Lovelace", { picture: "https://lh3.googleusercontent.test/a/ada" });
    const browser = new Browser();
    const landed = await browser.google({ account: ada });
    expect(landed.pathname).toBe("/app");
    expect(landed.search).toBe("");

    const [user] = await usersWith(ada.email);
    expect(user).toMatchObject({ name: "Ada Lovelace", emailVerified: true, image: ada.picture });
    const accounts = await accountsOf(user!.id);
    expect(accounts).toHaveLength(1);
    // No password, and nothing of Google's but the account id.
    expect(accounts[0]).toMatchObject({
      providerId: "google",
      password: null,
      accessToken: null,
      refreshToken: null,
      idToken: null,
      scope: null,
    });
    expect(accounts[0]!.accountId).toMatch(/^fake-/);

    // The same organization an email sign-up gets: owner, counted against the creator's
    // limit, with an Everyone group that holds them.
    const members = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.userId, user!.id));
    expect(members).toHaveLength(1);
    expect(members[0]!.role).toBe("owner");
    const organizationId = members[0]!.organizationId;
    const [org] = await h.db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    expect(org!.name).toBe("Ada Lovelace");
    const [state] = await h.db
      .select()
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.organizationId, organizationId));
    expect(state!.createdByUserId).toBe(user!.id);
    const groups = await h.db
      .select({ name: schema.groups.name, member: schema.groupMembers.principalId })
      .from(schema.groups)
      .innerJoin(schema.groupMembers, eq(schema.groupMembers.groupId, schema.groups.id))
      .where(eq(schema.groups.organizationId, organizationId));
    expect(groups).toEqual([{ name: "Everyone", member: user!.id }]);

    const session = await browser.session();
    expect(session!.user.id).toBe(user!.id);
    expect(session!.session.activeOrganizationId).toBe(organizationId);
    expect(h.outbox).toEqual([]);
  });

  it("comes back to the same account on the next sign-in, taking no sign-up slot", async () => {
    const grace = person("Grace");
    const first = new Browser("10.62.1.1");
    await first.google({ account: grace });
    const [user] = await usersWith(grace.email);
    const before = await everything();
    for (let i = 0; i < SIGNUPS_PER_IP_PER_HOUR + 2; i++) {
      const again = new Browser("10.62.1.1");
      expect((await again.google({ account: grace })).pathname).toBe("/app");
      expect((await again.session())!.user.id).toBe(user!.id);
    }
    const after = await everything();
    expect({ ...after, sessions: 0 }).toEqual({ ...before, sessions: 0 });
  });
});

describe("an existing email-and-password account with the same address", () => {
  it("is the account Google opens: linked, no second user, and the password still works", async () => {
    const existing = await h.signUp("Linus");
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({ account: { name: "Linus T", email: existing.email } });
    expect(landed.pathname).toBe("/app");
    const session = await browser.session();
    expect(session!.user.id).toBe(existing.userId);
    expect(session!.session.activeOrganizationId).toBe(existing.organizationId);
    expect(await usersWith(existing.email)).toHaveLength(1);
    const after = await everything();
    expect(after).toEqual({
      ...before,
      accounts: before.accounts + 1,
      sessions: before.sessions + 1,
    });
    const providers = (await accountsOf(existing.userId)).map((a) => a.providerId).sort();
    expect(providers).toEqual(["credential", "google"]);
    // The name they chose stays; Google's does not overwrite it.
    expect((await usersWith(existing.email))[0]!.name).toBe("Linus");
    await expect(h.signIn(existing.email)).resolves.toContain("session_token");
    expect(await signInMethods(h.db, existing.userId)).toEqual({ password: true, google: true });
    expect(
      h.outbox.filter((m) => m.to === existing.email && !m.text.includes("/verify-email")),
    ).toEqual([]);
  });

  it("matches the address whatever its case at Google", async () => {
    const existing = await h.signUp("Casey");
    const browser = new Browser();
    await browser.google({ account: { name: "Casey", email: existing.email.toUpperCase() } });
    expect((await browser.session())!.user.id).toBe(existing.userId);
    expect(await usersWith(existing.email)).toHaveLength(1);
  });

  it("is NOT opened by a Google account whose address Google has not verified", async () => {
    const existing = await h.signUp("Victim");
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({
      account: { name: "Mallory", email: existing.email, emailVerified: false },
    });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
    expect(await browser.session()).toBeNull();
    expect(await everything()).toEqual(before);
    expect((await accountsOf(existing.userId)).map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("a linked Google account whose address Google later stops vouching for is refused", async () => {
    const existing = await h.signUp("Later");
    await new Browser().google({ account: { name: "Later", email: existing.email } });
    const browser = new Browser();
    const landed = await browser.google({
      account: { name: "Later", email: existing.email, emailVerified: false },
    });
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
    expect(await browser.session()).toBeNull();
  });
});

describe("an account nobody verified at the Google address (a claim, maybe someone else's)", () => {
  it("is replaced: the Google owner gets a new account and the claim's password never works", async () => {
    const email = await h.signUpUnverified("Squatter", "the-squatters-password");
    const [claim] = await usersWith(email);
    expect(claim!.emailVerified).toBe(false);
    const link = h.linkFor(email, "/verify-email");

    const browser = new Browser();
    const landed = await browser.google({ account: { name: "Real Owner", email } });
    expect(landed.pathname).toBe("/app");
    const users = await usersWith(email);
    expect(users).toHaveLength(1);
    expect(users[0]!.id).not.toBe(claim!.id);
    expect(users[0]).toMatchObject({ name: "Real Owner", emailVerified: true });
    expect((await accountsOf(users[0]!.id)).map((a) => a.providerId)).toEqual(["google"]);
    expect(await accountsOf(claim!.id)).toEqual([]);
    expect((await browser.session())!.user.id).toBe(users[0]!.id);
    // The claim's organization went with it; the owner has exactly their own.
    const orgs = await h.db
      .select()
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.createdByUserId, claim!.id));
    expect(orgs).toEqual([]);

    await expect(h.signIn(email, "the-squatters-password")).rejects.toThrow(/401/);
    // The claim's verification link, opened by the squatter's own browser, signs nobody in.
    const res = await h.auth.handler(
      new Request(link, { redirect: "manual", headers: { cookie: h.signUpCookies.get(email)! } }),
    );
    expect(res.headers.getSetCookie().join(";")).not.toContain("session_token");
    expect((await accountsOf(users[0]!.id)).map((a) => a.providerId)).toEqual(["google"]);
  });

  it("stays when it holds a library (an account from before verification existed): Google is refused with a reason", async () => {
    const email = await h.signUpUnverified("Legacy");
    const [claim] = await usersWith(email);
    const [member] = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.userId, claim!.id));
    await fixtures(h.db).library(member!.organizationId);
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({ account: { name: "Legacy", email } });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe("account_not_linked");
    expect(await browser.session()).toBeNull();
    expect(await everything()).toEqual(before);
    expect((await usersWith(email))[0]!.id).toBe(claim!.id);
  });

  it("is not touched by a Google account whose address is not verified", async () => {
    const email = await h.signUpUnverified("Kept");
    const [claim] = await usersWith(email);
    const landed = await new Browser().google({
      account: { name: "Mallory", email, emailVerified: false },
    });
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
    expect((await usersWith(email))[0]!.id).toBe(claim!.id);
  });
});

describe("refused Google accounts: a message, and nothing created", () => {
  it("an address Google has not verified", async () => {
    const before = await everything();
    const browser = new Browser();
    const account = person("Unverified", { emailVerified: false });
    const landed = await browser.google({ account });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
    expect(said(landed.searchParams.get("error"))).toMatch(/Google has not verified/);
    expect(await usersWith(account.email)).toEqual([]);
    expect(await everything()).toEqual(before);
    expect(await browser.session()).toBeNull();
    expect(h.outbox).toEqual([]);
  });

  it.each([
    ["not ASCII", `josé-${randomBytes(3).toString("hex")}@gmail.test`],
    ["a KELVIN SIGN that lower-cases to k", `Kate-${randomBytes(3).toString("hex")}@gmail.test`],
    ["over 254 characters", `${"a".repeat(250)}@gmail.test`],
  ])("an address Shoko refuses for sign-up: %s", async (_why, email) => {
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({ account: { name: "Odd", email } });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.addressRefused);
    expect(said(landed.searchParams.get("error"))).toMatch(/cannot use this email/);
    expect(await everything()).toEqual(before);
    expect(await browser.session()).toBeNull();
  });

  it("no address at all", async () => {
    const before = await everything();
    const landed = await new Browser().google({ account: { name: "Nobody", email: "" } });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBeTruthy();
    expect(await everything()).toEqual(before);
  });
});

describe("sign-up limits apply to accounts made through Google", () => {
  it(`${SIGNUPS_PER_IP_PER_HOUR} new accounts an hour from one network, shared with email sign-ups; the next is refused`, async () => {
    const ip = "10.62.9.9";
    // One slot goes to an email sign-up from the same network.
    const res = await new Browser(ip).send("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Emailer",
        email: `emailer-${randomBytes(3).toString("hex")}@example.test`,
        password: "a-long-test-password",
      }),
    });
    expect(res.status).toBe(200);
    for (let i = 1; i < SIGNUPS_PER_IP_PER_HOUR; i++) {
      expect((await new Browser(ip).google({ account: person(`Ok${i}`) })).pathname).toBe("/app");
    }
    const before = await everything();
    const refused = person("OneTooMany");
    const browser = new Browser(ip);
    const landed = await browser.google({ account: refused });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.tooManySignUps);
    expect(said(landed.searchParams.get("error"))).toMatch(/Too many accounts/);
    expect(await usersWith(refused.email)).toEqual([]);
    expect(await everything()).toEqual(before);
    // Another network is not affected, and neither is someone who already has an account.
    expect((await new Browser("10.62.9.10").google({ account: refused })).pathname).toBe("/app");
    const existing = await h.signUp("Regular");
    const back = new Browser(ip);
    await back.google({ account: { name: "Regular", email: existing.email } });
    expect((await back.session())!.user.id).toBe(existing.userId);
  });

  it("a network whose sign-ups kept naming undeliverable addresses is stopped here too", async () => {
    const ip = "10.62.9.20";
    for (let i = 0; i < 3; i++) await recordRejectedAddress(h.db, ip);
    const landed = await new Browser(ip).google({ account: person("Blocked") });
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.tooManySignUps);
  });
});

describe("the gate, row by row", () => {
  const lines: string[] = [];
  const gate = (identity: IdentityToAdmit, ip = "10.62.20.1") =>
    admitIdentity(
      { db: h.db, logger: createLogger("auth", "debug", {}, (l) => lines.push(l)) },
      identity,
      new Headers({ "x-shoko-client-ip": ip }),
    );
  const fromGoogle = (
    action: IdentityToAdmit["source"]["action"],
    profile: Record<string, unknown> = { email: "row@gmail.test", email_verified: true },
    emailVerified: boolean | null = true,
  ): IdentityToAdmit => ({
    user: { email: "row@gmail.test", emailVerified },
    source: { action, method: "oauth", oauth: { providerId: "google", profile } },
  });

  it("admits a verified Google identity for each action, and email sign-up (which has its own gate)", async () => {
    for (const action of ["create-user", "link-account", "sign-in"] as const) {
      expect(await gate(fromGoogle(action))).toBeUndefined();
    }
    expect(
      await gate({
        user: { email: "anyone@example.test", emailVerified: false },
        source: { action: "create-user", method: "email-password" },
      }),
    ).toBeUndefined();
  });

  it.each([
    ["another OAuth provider", { method: "oauth", oauth: { providerId: "github" } }],
    ["OAuth without a provider", { method: "oauth" }],
    ["a magic link", { method: "magic-link" }],
    ["an anonymous user", { method: "anonymous" }],
    ["an SSO assertion", { method: "sso-oidc" }],
  ])("refuses %s, whatever it asserts", async (_what, source) => {
    for (const action of ["create-user", "link-account", "sign-in"] as const) {
      expect(
        await gate({
          user: { email: "row@gmail.test", emailVerified: true },
          source: { action, ...source },
        }),
      ).toMatchObject({ error: GOOGLE_SIGN_IN_ERRORS.providerNotAllowed });
    }
  });

  it.each([
    ["the claim is false", { email: "row@gmail.test", email_verified: false }, true],
    ["the claim is a string", { email: "row@gmail.test", email_verified: "true" }, true],
    ["Better Auth read it as unverified", { email: "row@gmail.test", email_verified: true }, false],
    ["Better Auth has no value", { email: "row@gmail.test", email_verified: true }, null],
  ] as const)("refuses an address not verified by Google: %s", async (_why, profile, parsed) => {
    for (const action of ["create-user", "link-account", "sign-in"] as const) {
      expect(await gate(fromGoogle(action, profile, parsed))).toMatchObject({
        error: GOOGLE_SIGN_IN_ERRORS.emailNotVerified,
      });
    }
  });

  it("the global brake: over the hourly total a network gets 1 new account, and an alert is logged", async () => {
    await consumeCounter(h.db, {
      key: "signup-global",
      windowMs: 60 * 60_000,
      max: Number.MAX_SAFE_INTEGER,
      amount: SIGNUPS_PER_HOUR,
    });
    lines.length = 0;
    expect(await gate(fromGoogle("create-user"), "10.62.21.1")).toBeUndefined();
    expect(await gate(fromGoogle("create-user"), "10.62.21.1")).toMatchObject({
      error: GOOGLE_SIGN_IN_ERRORS.tooManySignUps,
    });
    // Signing in and linking are not sign-ups.
    expect(await gate(fromGoogle("sign-in"), "10.62.21.1")).toBeUndefined();
    expect(await gate(fromGoogle("link-account"), "10.62.21.1")).toBeUndefined();
    const alerts = lines.map((l) => JSON.parse(l) as { alert?: string; severity: string });
    expect(alerts.filter((a) => a.alert === "signup-brake")).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("row@gmail.test");
  });

  it("without a client address a new account is still counted against the global total", async () => {
    const before = await consumeCounter(h.db, {
      key: "signup-global",
      windowMs: 60 * 60_000,
      max: Number.MAX_SAFE_INTEGER,
      amount: 0,
    });
    expect(
      await admitIdentity(
        { db: h.db, logger: createLogger("auth", "error", {}, () => undefined) },
        fromGoogle("create-user"),
        undefined,
      ),
    ).toBeUndefined();
    const after = await consumeCounter(h.db, {
      key: "signup-global",
      windowMs: 60 * 60_000,
      max: Number.MAX_SAFE_INTEGER,
      amount: 0,
    });
    expect(after.count).toBe(before.count + 1);
  });
});

describe("pointing the provider at the fake", () => {
  it("does nothing without FAKE_GOOGLE_URL, and fails loudly when there is no Google provider", async () => {
    const providers: unknown[] = [];
    const none = { $context: Promise.resolve({ socialProviders: providers }) };
    await expect(
      pointGoogleAtFake(none, { clientId: "id", clientSecret: "secret", fakeUrl: null }),
    ).resolves.toBeUndefined();
    await expect(
      pointGoogleAtFake(none, { clientId: "id", clientSecret: "secret", fakeUrl: FAKE }),
    ).rejects.toThrow(/not configured/);
  });
});

describe("invitations", () => {
  async function invite(email: string) {
    const owner = await h.signUp("Inviter");
    const invitation = await h.auth.api.createInvitation({
      headers: owner.headers,
      body: { email, role: "member", organizationId: owner.organizationId },
    });
    return { owner, invitationId: invitation.id };
  }

  it("the invited address accepts after signing in with Google, and lands on the invitation", async () => {
    const invited = person("Invited");
    const { owner, invitationId } = await invite(invited.email);
    const browser = new Browser();
    const landed = await browser.google(
      { account: invited },
      { next: `/accept-invitation/${invitationId}` },
    );
    expect(landed.pathname).toBe(`/accept-invitation/${invitationId}`);
    const shown = await h.auth.api.getInvitation({
      headers: browser.headers,
      query: { id: invitationId },
    });
    expect(shown.organizationId).toBe(owner.organizationId);
    await h.auth.api.acceptInvitation({ headers: browser.headers, body: { invitationId } });
    const session = await browser.session();
    const memberships = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.userId, session!.user.id));
    expect(memberships.map((m) => m.organizationId)).toContain(owner.organizationId);
    // In Everyone, like anyone who accepts.
    const everyone = await h.db
      .select()
      .from(schema.groupMembers)
      .where(eq(schema.groupMembers.principalId, session!.user.id));
    expect(everyone.map((g) => g.organizationId)).toContain(owner.organizationId);
  });

  it("another Google address can neither see nor accept it", async () => {
    const { owner, invitationId } = await invite(person("Meant").email);
    const browser = new Browser();
    await browser.google(
      { account: person("Other") },
      { next: `/accept-invitation/${invitationId}` },
    );
    await expect(
      h.auth.api.getInvitation({ headers: browser.headers, query: { id: invitationId } }),
    ).rejects.toThrow();
    await expect(
      h.auth.api.acceptInvitation({ headers: browser.headers, body: { invitationId } }),
    ).rejects.toThrow();
    const session = await browser.session();
    const memberships = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.userId, session!.user.id));
    expect(memberships.map((m) => m.organizationId)).not.toContain(owner.organizationId);
  });
});

describe("MCP authorization started while signed out", () => {
  it("goes to sign-in, through Google, and arrives at the consent page for the same request", async () => {
    const reg = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Code",
          redirect_uris: ["http://127.0.0.1:8765/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    const { client_id } = (await reg.json()) as { client_id: string };
    const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: "http://127.0.0.1:8765/callback",
      scope: "openid libraries:read",
      state: "agent-state",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      resource: h.config.mcp.resource,
    }).toString();
    const navigate = { Accept: "text/html", "Sec-Fetch-Mode": "navigate" };
    const browser = new Browser();
    const toSignIn = await browser.send(authorize, { headers: navigate });
    const signIn = new URL(toSignIn.headers.get("location")!, WEB);
    expect(signIn.pathname).toBe("/sign-in");
    expect(signIn.searchParams.get("sig")).toBeTruthy();

    // The sign-in page's client sends the signed query it was opened with.
    const agentUser = person("Agent Owner");
    const back = google.choose(
      await browser.start({
        next: "/app",
        body: {
          errorCallbackURL: `/sign-in?${signIn.searchParams.toString()}`,
          oauth_query: signIn.searchParams.toString(),
        },
      }),
      { account: agentUser },
    );
    const res = await browser.send(back, { headers: navigate });
    expect(res.status).toBe(302);
    const consent = new URL(res.headers.get("location")!, WEB);
    expect(consent.pathname).toBe("/consent");
    expect(consent.searchParams.get("client_id")).toBe(client_id);
    expect(consent.searchParams.get("state")).toBe("agent-state");

    // Allowing there hands the agent its code.
    const allowed = await browser.send("/api/auth/oauth2/consent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept: true, oauth_query: consent.search.slice(1) }),
    });
    const target = new URL(
      allowed.headers.get("location") ?? ((await allowed.json()) as { url: string }).url,
    );
    expect(`${target.origin}${target.pathname}`).toBe("http://127.0.0.1:8765/callback");
    expect(target.searchParams.get("code")).toBeTruthy();
    expect(target.searchParams.get("state")).toBe("agent-state");
  });
});

describe("cancelling at Google, or an error from Google", () => {
  it.each([
    ["cancel", "access_denied", /cancelled/],
    ["error", "server_error", /did not work/],
  ] as const)(
    "%s: back on sign-in with a message, nothing created",
    async (choice, code, message) => {
      const before = await everything();
      const browser = new Browser();
      const landed = await browser.google(choice, {
        body: { errorCallbackURL: "/sign-in?next=%2Fapp%2Flibraries" },
      });
      expect(landed.pathname).toBe("/sign-in");
      expect(landed.searchParams.get("next")).toBe("/app/libraries");
      expect(landed.searchParams.get("error")).toBe(code);
      expect(said(code)).toMatch(message);
      expect(await everything()).toEqual(before);
      expect(await browser.session()).toBeNull();
    },
  );

  it("a code that is not Google's, or a callback another browser started, creates nothing", async () => {
    const before = await everything();
    const browser = new Browser();
    const back = new URL(google.choose(await browser.start(), { account: person("Forged") }));
    const forged = new URL(back);
    forged.searchParams.set("code", "not-a-code");
    const landed = await browser.send(forged);
    expect(new URL(landed.headers.get("location")!, WEB).searchParams.get("error")).toBe(
      "invalid_code",
    );
    // The victim's browser is handed the attacker's callback URL (login CSRF): no session.
    const victim = new Browser();
    const attacker = new Browser();
    const theirs = google.choose(await attacker.start(), { account: person("Attacker") });
    const res = await victim.send(theirs);
    expect(res.status).toBe(302);
    expect(await victim.session()).toBeNull();
    expect(await everything()).toEqual(before);
  });
});

describe("what the sign-in page says", () => {
  it("has words for every refusal, never shows text from the URL, and says nothing without an error", () => {
    expect(googleSignInError(null)).toBeNull();
    expect(googleSignInError("")).toBeNull();
    expect(said("account_not_linked")).toMatch(/waiting for email verification.*Forgot password/);
    expect(said("invalid_code")).toMatch(/did not work.*Nothing was created/);
    // Not a key of an object's prototype either.
    expect(said("constructor")).toMatch(/did not work/);
    expect(said("<script>alert(1)</script>")).toMatch(/^Sign-in with Google did not work/);
    expect(
      withoutGoogleError({
        next: "/app",
        error: "access_denied",
        error_description: "x",
        sig: "s",
      }),
    ).toEqual({ next: "/app", sig: "s" });
  });
});

describe("a Google-only account", () => {
  async function googleOnly(name: string) {
    const account = person(name);
    const browser = new Browser();
    await browser.google({ account });
    const session = await browser.session();
    const me = {
      userId: session!.user.id,
      email: account.email,
      organizationId: session!.session.activeOrganizationId as string,
      headers: browser.headers,
    };
    return { account, browser, me, ctx: h.ctxFor(me) };
  }

  it("has no password: Settings offers to set one, without asking for a current one", async () => {
    const { me, ctx, account } = await googleOnly("Nopass");
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: false, google: true });
    // There is no current password that could be right.
    await expect(
      changePassword(ctx, {
        current: "anything-at-all",
        next: "a-new-long-password",
        signOutOthers: false,
      }),
    ).rejects.toBeInstanceOf(ActionError);
    await expect(setPassword(ctx, { next: "short" })).rejects.toBeInstanceOf(ValidationError);
    await expect(setPassword(ctx, { next: "x".repeat(129) })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await setPassword(ctx, { next: "my-first-password" });
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: true, google: true });
    await expect(h.signIn(account.email, "my-first-password")).resolves.toContain("session_token");
    // From now on a change needs the current password; "set" is not a way around it.
    await expect(setPassword(ctx, { next: "another-long-password" })).rejects.toThrow(
      /already has a password/,
    );
    await expect(h.signIn(account.email, "another-long-password")).rejects.toThrow(/401/);
    await changePassword(ctx, {
      current: "my-first-password",
      next: "my-second-password",
      signOutOthers: false,
    });
    await expect(h.signIn(account.email, "my-second-password")).resolves.toContain("session_token");
  });

  it("cannot be signed in to with a password it does not have, and can use Forgot password to get one", async () => {
    const { account, me } = await googleOnly("Forgot");
    await expect(h.signIn(account.email, "a-long-test-password")).rejects.toThrow(/401/);
    const asked = await new Browser().send("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: account.email, redirectTo: "/reset-password" }),
    });
    expect(asked.status).toBe(200);
    const token = new URL(h.linkFor(account.email, "/reset-password")).searchParams.get("token");
    const reset = await new Browser().send("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "chosen-by-the-inbox" }),
    });
    expect(reset.status).toBe(200);
    await expect(h.signIn(account.email, "chosen-by-the-inbox")).resolves.toContain(
      "session_token",
    );
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: true, google: true });
  });

  it("deletes itself by typing its address, and Google then makes a new account", async () => {
    const { account, browser, me, ctx } = await googleOnly("Leaver");
    await expect(deleteAccount(ctx, "not my address")).rejects.toBeInstanceOf(ValidationError);
    await deleteAccount(ctx, account.email);
    expect(await usersWith(account.email)).toEqual([]);
    expect(await accountsOf(me.userId)).toEqual([]);
    expect(await browser.session()).toBeNull();
    // Its organization, of which it was the only member, goes with it.
    const members = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.organizationId, me.organizationId));
    expect(members).toEqual([]);
    const again = new Browser();
    expect((await again.google({ account })).pathname).toBe("/app");
    expect((await again.session())!.user.id).not.toBe(me.userId);
  });
});

describe("logs", () => {
  it("say nothing of addresses, names, codes or tokens, and a refusal anyone can cause is not an error", async () => {
    const lines: string[] = [];
    // No redaction: what reaches the logger at all is what is checked.
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false });
    const auth = createAuth({ config: h.config, db: h.db, nextjs: false, logger });
    const browser = () => Object.assign(new Browser(), { auth });
    const secrets: string[] = [];
    const go = async (account: FakeGoogleAccount, choice?: FakeGoogleChoice) => {
      const b = browser();
      const back = google.choose(await b.start(), choice ?? { account });
      secrets.push(account.email, new URL(back).searchParams.get("code") ?? account.email);
      return b.send(back);
    };
    await go(person("Logged New"));
    await go(person("Logged Unverified", { emailVerified: false }));
    await go(person("Logged Cancel"), "cancel");
    // A claim that cannot be replaced: Better Auth's own refusal (account_not_linked).
    const email = await h.signUpUnverified("LoggedLegacy");
    const [member] = await h.db
      .select({ organizationId: schema.members.organizationId })
      .from(schema.members)
      .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
      .where(eq(schema.users.email, email));
    await fixtures(h.db).library(member!.organizationId);
    const refused = await go({ name: "Logged Legacy", email });
    expect(new URL(refused.headers.get("location")!, WEB).searchParams.get("error")).toBe(
      "account_not_linked",
    );
    // A callback nobody started.
    await browser().send("/api/auth/callback/google?code=junk&state=junk");
    await browser().send("/api/auth/callback/google?code=junk");

    const out = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of [...secrets, "Logged", "fake-access-", CLIENT.secret]) {
      expect(out).not.toContain(secret);
    }
    const entries = lines.map((l) => JSON.parse(l) as { severity: string; message: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
    expect(entries.filter((e) => e.severity === "WARN").map((e) => e.message)).toEqual(
      expect.arrayContaining(["account_not_linked", "Failed to parse state"]),
    );
  });
});

describe("a deployment without a Google client", () => {
  it("has no Google sign-in at all, and email sign-up works as before", async () => {
    const plain = await setupDashboardTest();
    expect(plain.config.google).toBeNull();
    const res = await plain.auth.handler(
      new Request(`${WEB}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ provider: "google", callbackURL: "/app" }),
      }),
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe("PROVIDER_NOT_FOUND");
    const callback = await plain.auth.handler(
      new Request(`${WEB}/api/auth/callback/google?code=x&state=y`, { redirect: "manual" }),
    );
    expect(callback.headers.getSetCookie().join(";")).not.toContain("session_token");
    const someone = await plain.signUp("Plain");
    expect(await signInMethods(plain.db, someone.userId)).toEqual({
      password: true,
      google: false,
    });
  });
});

describe("the fake Google refuses what Google refuses", () => {
  const authorizeUrl = (change: Record<string, string | null> = {}) => {
    const url = new URL(`${FAKE}/o/oauth2/v2/auth`);
    url.search = new URLSearchParams({
      client_id: CLIENT.id,
      redirect_uri: REDIRECT,
      response_type: "code",
      state: "s",
      scope: "email profile openid",
      code_challenge: createHash("sha256").update("verifier").digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    for (const [key, value] of Object.entries(change)) {
      if (value === null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    return url;
  };
  const exchange = (body: Record<string, string>, headers: Record<string, string> = {}) =>
    google.handle(
      new Request(`${FAKE}/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          redirect_uri: REDIRECT,
          client_id: CLIENT.id,
          client_secret: CLIENT.secret,
          code_verifier: "verifier",
          ...body,
        }),
      }),
    );
  const codeFor = (account: FakeGoogleAccount) =>
    new URL(google.choose(authorizeUrl(), { account })).searchParams.get("code")!;

  it.each([
    [{ client_id: "someone-else" }, /invalid_client/],
    [{ redirect_uri: `${WEB}/api/auth/callback/google/` }, /redirect_uri_mismatch/],
    [{ redirect_uri: "https://evil.example/cb" }, /redirect_uri_mismatch/],
    [{ response_type: "token" }, /unsupported_response_type/],
    [{ state: null }, /state/],
    [{ code_challenge: null }, /PKCE/],
    [{ code_challenge_method: "plain" }, /PKCE/],
    [{ scope: "email" }, /invalid_scope/],
  ] as const)("an authorization request with %j", async (change, reason) => {
    const res = await google.handle(new Request(authorizeUrl(change)));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(reason);
    expect(() => google.choose(authorizeUrl(change), "cancel")).toThrow(reason);
    const next = authorizeUrl(change);
    next.pathname += "/continue";
    expect((await google.handle(new Request(next))).status).toBe(400);
  });

  it("shows a chooser whose links lead back with a code, an error, or the typed address", async () => {
    const listed = new FakeGoogle({
      baseUrl: FAKE,
      clientId: CLIENT.id,
      clientSecret: CLIENT.secret,
      redirectUri: REDIRECT,
      accounts: [
        { name: "Dana <Admin>", email: "dana@gmail.test" },
        { name: "Unverified", email: "unverified@gmail.test", emailVerified: false },
      ],
    });
    const chooser = await listed.handle(new Request(authorizeUrl()));
    expect(chooser.status).toBe(200);
    const html = await chooser.text();
    expect(html).toContain("Dana &#60;Admin&#62; (dana@gmail.test)");
    expect(html).toContain("address not verified by Google");
    const go = async (extra: Record<string, string>) => {
      const url = authorizeUrl();
      url.pathname += "/continue";
      for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
      const res = await listed.handle(new Request(url));
      return res.status === 302 ? new URL(res.headers.get("location")!) : res.status;
    };
    expect(((await go({ fake_deny: "1" })) as URL).searchParams.get("error")).toBe("access_denied");
    expect(((await go({ fake_fail: "1" })) as URL).searchParams.get("error")).toBe("server_error");
    expect(await go({})).toBe(400);
    for (const [email, verified, name] of [
      ["dana@gmail.test", true, "Dana <Admin>"],
      ["unverified@gmail.test", false, "Unverified"],
      ["typed@gmail.test", true, "Fake Person"],
    ] as const) {
      const back = (await go({ fake_email: email })) as URL;
      expect(back.searchParams.get("state")).toBe("s");
      const res = await listed.handle(
        new Request(`${FAKE}/token`, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            authorization: `Basic ${Buffer.from(`${encodeURIComponent(CLIENT.id)}:${encodeURIComponent(CLIENT.secret)}`).toString("base64")}`,
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            redirect_uri: REDIRECT,
            code_verifier: "verifier",
            code: back.searchParams.get("code")!,
          }),
        }),
      );
      const { id_token } = (await res.json()) as { id_token: string };
      const claims = JSON.parse(Buffer.from(id_token.split(".")[1]!, "base64url").toString());
      expect(claims).toMatchObject({
        iss: "https://accounts.google.com",
        aud: CLIENT.id,
        email,
        email_verified: verified,
        name,
      });
    }
    const typed = (await go({
      fake_email: "x@gmail.test",
      fake_unverified: "1",
      fake_name: " ",
    })) as URL;
    expect(typed.searchParams.get("code")).toBeTruthy();
    expect((await listed.handle(new Request(`${FAKE}/`))).status).toBe(200);
    expect((await listed.handle(new Request(`${FAKE}/nope`))).status).toBe(404);
  });

  it("exchanges a code once, for the right client, verifier and redirect URI only", async () => {
    const account = person("Token");
    expect((await exchange({ code: codeFor(account), client_secret: "wrong-secret" })).status).toBe(
      401,
    );
    expect((await exchange({ code: codeFor(account), client_id: "other" })).status).toBe(401);
    expect((await exchange({ code: codeFor(account), grant_type: "refresh_token" })).status).toBe(
      400,
    );
    expect((await exchange({ code: codeFor(account), code_verifier: "another" })).status).toBe(400);
    expect(
      (await exchange({ code: codeFor(account), redirect_uri: "https://evil.example" })).status,
    ).toBe(400);
    expect((await exchange({ code: "never-issued" })).status).toBe(400);
    const code = codeFor(account);
    const ok = await exchange({ code });
    expect(ok.status).toBe(200);
    expect((await ok.json()) as object).toMatchObject({
      token_type: "Bearer",
      scope: "openid email profile",
    });
    expect((await exchange({ code })).status).toBe(400);
    // A wrong verifier burns the code too.
    const burnt = codeFor(account);
    await exchange({ code: burnt, code_verifier: "another" });
    expect((await exchange({ code: burnt })).status).toBe(400);
  });
});
