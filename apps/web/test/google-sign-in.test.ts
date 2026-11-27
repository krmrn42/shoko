/**
 * Sign in and sign up with Google (issue #62), through Better Auth's real endpoints against
 * the fake Google (`@shoko/auth/testing`): the same code production runs after the redirect
 * to Google. One test (or group) per acceptance criterion and per rule of the gate.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  betterAuthLogLevel,
  createAuth,
  currentRequestState,
  resetLinkSetsFirstPassword,
  withEmailState,
  type Auth,
} from "@shoko/auth";
import {
  GoogleIdentityBusyError,
  deleteUnverifiedAccount,
  isTransactionConflict,
  reclaimNeverVerifiedAccount,
} from "@shoko/auth/accounts";
import {
  GOOGLE_SIGN_IN_ERRORS,
  admitIdentity,
  claimForGoogle,
  googleMovedRecently,
  withReturnQuery,
  googleIsAuthoritative,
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
import { changePassword, sendSetPasswordLink, signInMethods } from "../lib/dashboard/account";
import { ActionError, ValidationError } from "../lib/dashboard/context";
import { deleteAccount } from "../lib/dashboard/organization";
import { authErrorFor } from "../lib/auth-error";
import { GOOGLE_MOVED_NOTICE, googleSignInError, withoutGoogleError } from "../lib/google-sign-in";
import { signInNotice } from "../lib/sign-in-notice";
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

/** The organization the consent page would show this browser: its session's active one. */
async function shownOrganization(browser: { auth: Auth | undefined; headers: Headers }) {
  const session = await (browser.auth ?? h.auth).api.getSession({ headers: browser.headers });
  return session!.session.activeOrganizationId as string;
}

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
  email: `${name.toLowerCase().replace(/\W+/g, ".")}-${randomBytes(3).toString("hex")}@gmail.com`,
  ...extra,
});

/** A Google Workspace account for `email`: Google is authoritative for it (`hd`). */
const workspace = (
  name: string,
  email: string,
  extra: Partial<FakeGoogleAccount> = {},
): FakeGoogleAccount => ({ name, email, hd: email.split("@").pop()!.toLowerCase(), ...extra });

/** The sign-up counter of a network (read it with `amount: 0`). */
const slotOf = (ip: string) => ({
  key: `signup-ip:${ip}`,
  windowMs: 60 * 60_000,
  max: Number.MAX_SAFE_INTEGER,
  amount: 0,
});

/**
 * Run `run` with inserts into `hold` waiting until `release()`, and `reached` resolving when
 * a row has been committed to `signal` (Postgres NOTIFY, delivered at commit): a
 * deterministic interleaving of Better Auth's separate writes, with no sleeping or polling.
 * For `accounts` only password credentials count; for `counters` only held addresses.
 */
async function paused(
  tables: {
    hold: "users" | "accounts" | "organizations";
    signal: "users" | "accounts" | "counters";
  },
  run: (control: { reached: Promise<void>; release: () => Promise<void> }) => Promise<void>,
) {
  const only = (table: string) =>
    table === "accounts"
      ? "NEW.provider_id = 'credential'"
      : table === "counters"
        ? "NEW.key LIKE 'address-in-flight:%'"
        : "true";
  const LOCK = 620_062;
  const client = await h.db.$client.connect();
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await client.query(`SELECT pg_advisory_unlock(${LOCK})`);
  };
  try {
    await client.query(`CREATE OR REPLACE FUNCTION test_hold() RETURNS trigger AS $$
      BEGIN IF ${only(tables.hold)} THEN PERFORM pg_advisory_xact_lock(${LOCK}); END IF; RETURN NEW; END
      $$ LANGUAGE plpgsql`);
    await client.query(`CREATE OR REPLACE FUNCTION test_signal() RETURNS trigger AS $$
      BEGIN IF ${only(tables.signal)} THEN PERFORM pg_notify('test_signal', ''); END IF; RETURN NEW; END
      $$ LANGUAGE plpgsql`);
    await client.query(
      `CREATE TRIGGER test_hold BEFORE INSERT ON ${tables.hold} FOR EACH ROW EXECUTE FUNCTION test_hold()`,
    );
    await client.query(
      `CREATE TRIGGER test_signal AFTER INSERT ON ${tables.signal} FOR EACH ROW EXECUTE FUNCTION test_signal()`,
    );
    await client.query("LISTEN test_signal");
    const reached = new Promise<void>((resolve) => client.once("notification", () => resolve()));
    await client.query(`SELECT pg_advisory_lock(${LOCK})`);
    await run({ reached, release });
  } finally {
    await release();
    await client.query("UNLISTEN test_signal");
    await client.query(`DROP TRIGGER IF EXISTS test_hold ON ${tables.hold}`);
    await client.query(`DROP TRIGGER IF EXISTS test_signal ON ${tables.signal}`);
    await client.query("DROP FUNCTION IF EXISTS test_hold()");
    await client.query("DROP FUNCTION IF EXISTS test_signal()");
    client.release();
  }
}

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

  // Review M1, L1: whatever a client posts, Shoko asks Google for openid, email and profile.
  it.each([
    ["more Google access", { scopes: ["https://www.googleapis.com/auth/drive.readonly"] }],
    ["offline access", { additionalParams: { access_type: "offline" } }],
    ["a hosted-domain hint", { additionalParams: { hd: "victim.example" } }],
    ["a Google ID token instead of the redirect", { idToken: { token: "a.b.c" } }],
    ["a login hint", { loginHint: "victim@gmail.com" }],
    ["requestSignUp", { requestSignUp: true }],
    ["a new-user landing page", { newUserCallbackURL: "/app" }],
    ["data to carry through", { additionalData: { signupSource: "spoofed" } }],
    ["no redirect", { disableRedirect: true }],
    ["another provider", { provider: "github" }],
    ["no provider", { provider: undefined }],
  ])("refuses a sign-in request that asks for %s", async (_what, extra) => {
    const before = await count("verifications");
    const res = await new Browser().send("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google", callbackURL: "/app", ...extra }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("SIGN_IN_REQUEST_NOT_ALLOWED");
    expect(res.headers.get("location")).toBeNull();
    expect(await count("verifications")).toBe(before);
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
    const landed = await browser.google({ account: workspace("Linus T", existing.email) });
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
    await browser.google({ account: workspace("Casey", existing.email.toUpperCase()) });
    expect((await browser.session())!.user.id).toBe(existing.userId);
    expect(await usersWith(existing.email)).toHaveLength(1);
  });

  it("is NOT opened by a Google account whose address Google has not verified", async () => {
    const existing = await h.signUp("Victim");
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({
      account: workspace("Mallory", existing.email, { emailVerified: false }),
    });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
    expect(await browser.session()).toBeNull();
    expect(await everything()).toEqual(before);
    expect((await accountsOf(existing.userId)).map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("a linked Google account whose address Google later stops vouching for is refused", async () => {
    const existing = await h.signUp("Later");
    await new Browser().google({ account: workspace("Later", existing.email) });
    const browser = new Browser();
    const landed = await browser.google({
      account: workspace("Later", existing.email, { emailVerified: false }),
    });
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
    expect(await browser.session()).toBeNull();
  });
});

describe("an account nobody verified at the Google address (a claim, maybe someone else's)", () => {
  it("becomes the Google owner's in one step: same rows, the claim's password and links never work", async () => {
    const email = await h.signUpUnverified("Squatter", "the-squatters-password");
    const [claim] = await usersWith(email);
    expect(claim!.emailVerified).toBe(false);
    const link = h.linkFor(email, "/verify-email");
    const [org] = await h.db
      .select()
      .from(schema.organizationStates)
      .where(eq(schema.organizationStates.createdByUserId, claim!.id));
    const before = await everything();

    const browser = new Browser("10.62.30.1");
    const landed = await browser.google({
      account: workspace("Real Owner", email, { picture: "https://lh3.googleusercontent.test/o" }),
    });
    expect(landed.pathname).toBe("/app");
    const users = await usersWith(email);
    expect(users).toHaveLength(1);
    // The same user and organization rows (R1), with nothing the claimant chose left on them.
    expect(users[0]).toMatchObject({
      id: claim!.id,
      name: "Real Owner",
      emailVerified: true,
      image: "https://lh3.googleusercontent.test/o",
    });
    expect(users[0]!.createdAt.getTime()).toBeGreaterThan(claim!.createdAt.getTime());
    const accounts = await accountsOf(claim!.id);
    expect(accounts.map((a) => [a.providerId, a.password, a.accessToken, a.idToken])).toEqual([
      ["google", null, null, null],
    ]);
    const [renamed] = await h.db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.id, org!.organizationId));
    expect(renamed!.name).toBe("Real Owner");
    const session = await browser.session();
    expect(session!.user.id).toBe(claim!.id);
    expect(session!.session.activeOrganizationId).toBe(org!.organizationId);
    expect(await everything()).toEqual({ ...before, sessions: before.sessions + 1 });
    expect(await count("sign_up_proofs")).toBe(0);
    // It counts as one new account of that network.
    expect((await consumeCounter(h.db, slotOf("10.62.30.1"))).count).toBe(1);

    await expect(h.signIn(email, "the-squatters-password")).rejects.toThrow(/401/);
    // The claim's verification link, opened by the squatter's own browser, signs nobody in
    // and changes nothing: the address is verified, and not by them.
    const res = await h.auth.handler(
      new Request(link, { redirect: "manual", headers: { cookie: h.signUpCookies.get(email)! } }),
    );
    expect(res.headers.getSetCookie().join(";")).not.toContain("session_token");
    expect((await accountsOf(claim!.id)).map((a) => a.providerId)).toEqual(["google"]);
    // And the owner comes back to the same account.
    const again = new Browser();
    await again.google({ account: workspace("Real Owner", email) });
    expect((await again.session())!.user.id).toBe(claim!.id);
  });

  it("is left exactly as it was when the network is over its sign-up limit (decide first, then touch)", async () => {
    const ip = "10.62.31.1";
    const email = await h.signUpUnverified("Pending", "the-pending-password");
    await consumeCounter(h.db, { ...slotOf(ip), amount: SIGNUPS_PER_IP_PER_HOUR });
    const snapshot = async () =>
      JSON.stringify([
        (await h.db.execute(sql`select * from users where email = ${email}`)).rows,
        (
          await h.db.execute(
            sql`select a.* from accounts a join users u on u.id = a.user_id where u.email = ${email}`,
          )
        ).rows,
        (await h.db.execute(sql`select * from sign_up_proofs`)).rows,
        await everything(),
      ]);
    const before = await snapshot();
    const browser = new Browser(ip);
    const landed = await browser.google({ account: workspace("Owner", email) });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.tooManySignUps);
    expect(await browser.session()).toBeNull();
    expect(await snapshot()).toBe(before);
    // The pending sign-up still completes: its link, in its browser, signs it in.
    await expect(h.verifyEmail(email)).resolves.toContain("session_token");
  });

  it.each([
    ["an address Google has not verified", { emailVerified: false }, "emailNotVerified"],
    ["an address Google is not authoritative for", { hd: undefined }, "notAuthoritative"],
  ] as const)("is not touched by %s", async (_what, extra, error) => {
    const email = await h.signUpUnverified("Kept");
    const [claim] = await usersWith(email);
    const before = await everything();
    const landed = await new Browser().google({ account: workspace("Mallory", email, extra) });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS[error]);
    expect(await everything()).toEqual(before);
    expect((await usersWith(email))[0]).toEqual(claim);
    await expect(h.verifyEmail(email)).resolves.toContain("session_token");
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
    const landed = await browser.google({ account: workspace("Legacy", email) });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe("account_not_linked");
    expect(await browser.session()).toBeNull();
    expect(await everything()).toEqual(before);
    expect((await usersWith(email))[0]).toEqual(claim);
    expect(said(landed.searchParams.get("error"))).toMatch(/Forgot password/);
    // Nothing was made, so no sign-up slot is spent.
    expect((await consumeCounter(h.db, slotOf(browser.ip))).count).toBe(0);
    // Forgot password is the way in, as the message says; after it Google opens the account.
    await new Browser().send("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const token = new URL(h.linkFor(email, "/reset-password")).searchParams.get("token");
    const reset = await new Browser().send("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "the-owners-new-password" }),
    });
    expect(reset.status).toBe(200);
    const after = new Browser();
    expect((await after.google({ account: workspace("Legacy", email) })).pathname).toBe("/app");
    expect((await after.session())!.user.id).toBe(claim!.id);
  });

  // Review L4: "holds nothing" means one thing for every path that replaces or deletes a claim.
  it.each([
    ["is a member of someone else's organization", "member"],
    ["sent an invitation that is still pending", "invitation"],
    ["has a pending invitation in its own organization", "org-invitation"],
  ] as const)("stays, on every path, when it %s", async (_what, holding) => {
    const email = await h.signUpUnverified("Holder", "holders-password");
    const [claim] = await usersWith(email);
    const [own] = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.userId, claim!.id));
    const other = await h.signUp("Host");
    const invitation = (organizationId: string, inviterId: string) =>
      h.db.insert(schema.invitations).values({
        id: `inv-${randomBytes(4).toString("hex")}`,
        organizationId,
        email: "guest@example.test",
        role: "member",
        status: "pending",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        inviterId,
      });
    if (holding === "member")
      await h.join({ ...other, userId: claim!.id }, other.organizationId, "admin");
    if (holding === "invitation") await invitation(other.organizationId, claim!.id);
    if (holding === "org-invitation") await invitation(own!.organizationId, other.userId);
    const before = await everything();

    // Google: refused, nothing changed.
    const landed = await new Browser().google({ account: workspace("Owner", email) });
    expect(landed.searchParams.get("error")).toBe("account_not_linked");
    // Deletion after the provider refused its address: not deleted.
    expect(await deleteUnverifiedAccount(h.db, claim!.id)).toBe(false);
    // The next email sign-up: not re-claimed.
    expect(
      await reclaimNeverVerifiedAccount(h.db, {
        email,
        name: "Someone",
        passwordHash: "x",
        secret: "s",
        signupSource: null,
      }),
    ).toBeNull();
    expect(await everything()).toEqual(before);
    expect((await usersWith(email))[0]).toEqual(claim);
    if (holding === "member") {
      const memberships = await h.db
        .select()
        .from(schema.members)
        .where(eq(schema.members.userId, claim!.id));
      expect(memberships.map((m) => m.organizationId).sort()).toEqual(
        [own!.organizationId, other.organizationId].sort(),
      );
    }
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
    ["not ASCII", `josé-${randomBytes(3).toString("hex")}@gmail.com`],
    ["a KELVIN SIGN that lower-cases to k", `Kate-${randomBytes(3).toString("hex")}@gmail.com`],
    ["over 254 characters", `${"a".repeat(250)}@gmail.com`],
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
    await back.google({ account: workspace("Regular", existing.email) });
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
  /** Outside a request nothing gives the address back (rule 6), so each call starts free. */
  const gate = async (identity: IdentityToAdmit, ip = "10.62.20.1", free = true) => {
    if (free) await h.db.execute(sql`delete from counters where key like 'address-in-flight:%'`);
    // A returning sign-in is for an account Better Auth found: give it one at that address.
    const address = String(identity.source.oauth?.profile?.email ?? "").toLowerCase();
    // A new account is for an address that has none.
    if (identity.source.action === "create-user" && address.includes("@")) {
      await h.db.delete(schema.users).where(eq(schema.users.email, address));
    }
    if (identity.source.action === "sign-in" && address.includes("@")) {
      await h.db
        .insert(schema.users)
        .values({
          id: `row-${randomBytes(4).toString("hex")}`,
          name: "Row",
          email: address,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoNothing();
      identity = { ...identity, user: { ...identity.user, id: (await usersWith(address))[0]!.id } };
    }
    return admitIdentity(
      { db: h.db, logger: createLogger("auth", "debug", {}, (l) => lines.push(l)) },
      identity,
      ip,
    );
  };
  const fromGoogle = (
    action: IdentityToAdmit["source"]["action"],
    profile: Record<string, unknown> = { email: "row@gmail.com", email_verified: true },
    emailVerified: boolean | null = true,
  ): IdentityToAdmit => ({
    user: { email: "row@gmail.com", emailVerified },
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
          user: { email: "row@gmail.com", emailVerified: true },
          source: { action, ...source },
        }),
      ).toMatchObject({ error: GOOGLE_SIGN_IN_ERRORS.providerNotAllowed });
    }
  });

  it.each([
    ["the claim is false", { email: "row@gmail.com", email_verified: false }, true],
    ["the claim is a string", { email: "row@gmail.com", email_verified: "true" }, true],
    ["Better Auth read it as unverified", { email: "row@gmail.com", email_verified: true }, false],
    ["Better Auth has no value", { email: "row@gmail.com", email_verified: true }, null],
  ] as const)("refuses an address not verified by Google: %s", async (_why, profile, parsed) => {
    for (const action of ["create-user", "link-account", "sign-in"] as const) {
      expect(await gate(fromGoogle(action, profile, parsed))).toMatchObject({
        error: GOOGLE_SIGN_IN_ERRORS.emailNotVerified,
      });
    }
  });

  // Review M3. Google's rule, read 2026-11-26 at
  // https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
  it.each([
    ["a Gmail address", { email: "row@gmail.com" }, true],
    ["a Gmail address in capitals", { email: "Row@GMAIL.COM" }, true],
    [
      "a Workspace account on its own domain (hd)",
      { email: "row@corp.example", hd: "corp.example" },
      true,
    ],
    [
      "a Workspace account whose address is on an alias domain",
      { email: "row@alias.example", hd: "corp.example" },
      true,
    ],
    ["another provider's address with no hd", { email: "row@corp.example" }, false],
    [
      "a googlemail.com address with no hd (not on Google's page)",
      { email: "row@googlemail.com" },
      false,
    ],
    ["a look-alike of gmail.com", { email: "row@notgmail.com" }, false],
    ["gmail.com as a subdomain label", { email: "row@gmail.com.evil.example" }, false],
    ["an empty hd", { email: "row@corp.example", hd: " " }, false],
    ["an hd that is not a string", { email: "row@corp.example", hd: true }, false],
  ] as const)("Google is authoritative only when it is: %s", async (_what, claims, admitted) => {
    for (const action of ["create-user", "link-account", "sign-in"] as const) {
      const answer = await gate(fromGoogle(action, { email_verified: true, ...claims }));
      if (admitted) expect(answer).toBeUndefined();
      else expect(answer).toMatchObject({ error: GOOGLE_SIGN_IN_ERRORS.notAuthoritative });
    }
  });

  it("the rule by itself: never authoritative without a verified claim or without an address", () => {
    expect(googleIsAuthoritative({ email: "row@gmail.com", email_verified: false })).toBe(false);
    expect(googleIsAuthoritative({ email: "row@gmail.com" })).toBe(false);
    expect(googleIsAuthoritative({ email_verified: true, hd: "corp.example" })).toBe(false);
    expect(googleIsAuthoritative({ email: 7, email_verified: true, hd: "corp.example" })).toBe(
      false,
    );
    expect(googleIsAuthoritative({ email: "row@gmail.com", email_verified: true })).toBe(true);
  });

  it("a profile without Google's account id takes over nothing", async () => {
    const email = await h.signUpUnverified("NoSub");
    const [claim] = await usersWith(email);
    await claimForGoogle(
      { db: h.db, logger: createLogger("auth", "error", {}, () => undefined) },
      { email, email_verified: true, hd: "example.test", name: "No Sub" },
    );
    expect((await usersWith(email))[0]).toEqual(claim);
  });

  it("one new account or first link per address at a time; a returning sign-in never waits", async () => {
    const ip = "10.62.22.1";
    expect(await gate(fromGoogle("create-user"), ip)).toBeUndefined();
    for (const action of ["create-user", "link-account"] as const) {
      expect(await gate(fromGoogle(action), ip, false)).toMatchObject({
        error: GOOGLE_SIGN_IN_ERRORS.inProgress,
      });
    }
    expect(await gate(fromGoogle("sign-in"), ip, false)).toBeUndefined();
    // The refused ones spent no sign-up slot.
    expect((await consumeCounter(h.db, slotOf(ip))).count).toBe(1);
    // Another address is not held up.
    expect(
      await gate(
        fromGoogle("create-user", { email: "other@gmail.com", email_verified: true }),
        ip,
        false,
      ),
    ).toBeUndefined();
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
    expect(lines.join("\n")).not.toContain("row@gmail.com");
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
        fromGoogle("create-user", { email: "no-address-seen@gmail.com", email_verified: true }),
        null,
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

  // Journey finding J5: a new person who arrives through an invitation also has their own
  // organization. That is what email sign-up does; Google must not differ.
  it("leaves a new Google person with the same organizations as a new email person: their own and the inviting one", async () => {
    const organizationsOf = async (userId: string) =>
      (await h.db.select().from(schema.members).where(eq(schema.members.userId, userId))).map(
        (m) => m.role,
      );
    // By email and password.
    const emailAddress = `invitee-${randomBytes(3).toString("hex")}@example.test`;
    const first = await invite(emailAddress);
    await h.signUpUnverified("Invitee", "a-long-test-password", emailAddress);
    const cookie = await h.verifyEmail(emailAddress);
    const headers = new Headers({ cookie, origin: WEB });
    await h.auth.api.acceptInvitation({ headers, body: { invitationId: first.invitationId } });
    const byEmail = (await h.auth.api.getSession({ headers }))!.user.id;
    // Through Google.
    const invited = person("Invitee");
    const second = await invite(invited.email);
    const browser = new Browser();
    await browser.google(
      { account: invited },
      { next: `/accept-invitation/${second.invitationId}` },
    );
    await h.auth.api.acceptInvitation({
      headers: browser.headers,
      body: { invitationId: second.invitationId },
    });
    const byGoogle = (await browser.session())!.user.id;
    expect((await organizationsOf(byGoogle)).sort()).toEqual(["member", "owner"]);
    expect((await organizationsOf(byGoogle)).sort()).toEqual(
      (await organizationsOf(byEmail)).sort(),
    );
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
      headers: {
        "Content-Type": "application/json",
        // Allow names the organization the consent page shows.
        "x-shoko-organization": await shownOrganization(browser),
      },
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

// Fifth review, N4: the product's own page is always an acceptable return, and an MCP
// authorization completes through Google with any `state` the authorization server accepts.
describe("an MCP authorization with an unusual or long state, through Google", () => {
  let clientId: string;
  beforeAll(async () => {
    const reg = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Stateful",
          redirect_uris: ["http://127.0.0.1:8765/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    clientId = ((await reg.json()) as { client_id: string }).client_id;
  });
  const navigate = { Accept: "text/html", "Sec-Fetch-Mode": "navigate" };
  /** What the sign-in page's button sends: a fixed return path, and the page's query apart. */
  const press = (browser: Browser, page: URL) =>
    browser.start({
      next: "/app",
      body: {
        errorCallbackURL: page.pathname,
        returnQuery: page.searchParams.toString(),
        oauth_query: page.searchParams.toString(),
      },
    });

  it.each([
    ["a backslash", "a\\b"],
    ["a tab", "a\tb"],
    ["a line break", "a\nb"],
    ["an escaped quote", 'a\\"b'],
    ["a literal %5C", "a%5Cb"],
    ["a literal %09 and %2F%2F", "%09%2F%2Fevil.example"],
    ["slashes and a host", "//evil.example/\\x"],
    ["not ASCII", "café 山田"],
    ["1700 characters", "s".repeat(1700)],
    ["4000 characters", "s".repeat(4000)],
  ])(
    "with %s in state: sign-in, Google, consent, and back to sign-in with the request intact on a cancel",
    async (_what, state) => {
      const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
      authorize.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: "http://127.0.0.1:8765/callback",
        scope: "openid libraries:read",
        state,
        code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
        code_challenge_method: "S256",
        resource: h.config.mcp.resource,
      }).toString();
      const browser = new Browser();
      const first = await browser.send(authorize, { headers: navigate });
      // The authorization server accepts the state and sends the browser to sign in.
      const signIn = new URL(first.headers.get("location")!, WEB);
      expect(signIn.pathname).toBe("/sign-in");
      expect(signIn.searchParams.get("state")).toBe(state);

      // Cancelled at Google: back on sign-in, with the whole request still there.
      const cancelled = await browser.send(google.choose(await press(browser, signIn), "cancel"));
      const again = new URL(cancelled.headers.get("location")!, WEB);
      expect(again.origin).toBe(new URL(WEB).origin);
      expect(again.pathname).toBe("/sign-in");
      expect(again.searchParams.get("error")).toBe("access_denied");
      expect(again.searchParams.get("state")).toBe(state);
      expect(again.searchParams.get("sig")).toBe(signIn.searchParams.get("sig"));
      expect(again.searchParams.getAll("ba_param")).toEqual(signIn.searchParams.getAll("ba_param"));

      // Pressing the button on that page completes the authorization.
      again.searchParams.delete("error");
      const account = person("Stateful Owner");
      const back = google.choose(await press(browser, again), { account });
      const res = await browser.send(back, { headers: navigate });
      const consent = new URL(res.headers.get("location")!, WEB);
      expect(consent.pathname).toBe("/consent");
      expect(consent.searchParams.get("state")).toBe(state);
      const allowed = await browser.send("/api/auth/oauth2/consent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-shoko-organization": await shownOrganization(browser),
        },
        body: JSON.stringify({ accept: true, oauth_query: consent.search.slice(1) }),
      });
      const target = new URL(
        allowed.headers.get("location") ?? ((await allowed.json()) as { url: string }).url,
      );
      expect(`${target.origin}${target.pathname}`).toBe("http://127.0.0.1:8765/callback");
      expect(target.searchParams.get("state")).toBe(state);
      expect(target.searchParams.get("code")).toBeTruthy();
    },
  );

  it("the page query is put back only behind a refusal on the sign-in pages, and never changes where the browser goes", () => {
    const query = "next=%2Fapp&state=a%5Cb&error=old&notice=x";
    expect(withReturnQuery("/sign-in?error=access_denied", WEB, query)).toBe(
      "/sign-in?next=%2Fapp&state=a%5Cb&error=access_denied",
    );
    expect(withReturnQuery("/sign-up?error=too_many_signups", WEB, "ref=news")).toBe(
      "/sign-up?ref=news&error=too_many_signups",
    );
    // Not a refusal, not one of the two pages, not this site, or nothing to put back.
    for (const location of [
      "/app",
      "/sign-in",
      "/consent?error=x",
      "/app/settings?error=x",
      "https://evil.example/sign-in?error=x",
    ]) {
      expect(withReturnQuery(location, WEB, query)).toBe(location);
    }
    expect(withReturnQuery("/sign-in?error=x", WEB, null)).toBe("/sign-in?error=x");
    expect(withReturnQuery(null, WEB, query)).toBeNull();
    // Whatever the query holds, the result is the fixed path plus an encoded query.
    for (const hostile of [
      "//evil.example",
      "\\\\evil",
      "x=1#//evil.example",
      "/../../evil",
      "a=\n//evil",
      "?//evil.example",
    ]) {
      const out = withReturnQuery("/sign-in?error=x", WEB, hostile)!;
      expect(out.startsWith("/sign-in?")).toBe(true);
      expect(new URL(out, WEB).origin).toBe(new URL(WEB).origin);
      expect(new URL(out, WEB).pathname).toBe("/sign-in");
      expect(/[\\\s]/.test(out)).toBe(false);
    }
  });

  // Sixth review, L3: the cap is on what will stand in the URL, not on the count of characters.
  it("a page query is refused when it is not a string or would be longer than 8,192 characters once encoded; one that fits comes back whole", async () => {
    const press = (browser: Browser, returnQuery: unknown) =>
      browser.send("/api/auth/sign-in/social", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/app",
          errorCallbackURL: "/sign-in",
          returnQuery,
        }),
      });
    for (const returnQuery of [
      7,
      { a: 1 },
      `state=${"x".repeat(8_193)}`,
      // 1,000 characters, 9,000 once encoded.
      `state=${"山".repeat(1_000)}`,
      // Characters that grow when written back (a quote becomes three).
      `state=${'"'.repeat(3_000)}`,
    ]) {
      const res = await press(new Browser(), returnQuery);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("VALIDATION_ERROR");
    }
    for (const state of ["x".repeat(8_000), "é".repeat(1_300), "山".repeat(900)]) {
      const browser = new Browser();
      const res = await press(browser, `next=%2Fapp&state=${encodeURIComponent(state)}`);
      expect(res.status).toBe(200);
      const { url } = (await res.json()) as { url: string };
      // Cancelled at Google: the Location that comes back holds the query and stays short.
      const back = await browser.send(google.choose(url, "cancel"));
      const location = back.headers.get("location")!;
      expect(location.length).toBeLessThan(8_192 + 64);
      expect(new URL(location, WEB).searchParams.get("state")).toBe(state);
    }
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
    // Every code the gate can answer has its own words.
    const texts = Object.values(GOOGLE_SIGN_IN_ERRORS)
      .filter((code) => code !== GOOGLE_SIGN_IN_ERRORS.providerNotAllowed)
      .map((code) => said(code));
    expect(new Set(texts).size).toBe(texts.length);
    for (const text of texts) expect(text).not.toMatch(/^Sign-in with Google did not work/);
    // Journey finding J2: a deployment without a Google client never says "Google".
    for (const code of ["access_denied", "state_mismatch", "google_email_not_verified", "x"]) {
      const error = googleSignInError(code, false)!;
      expect(`${error.title} ${error.detail}`).not.toMatch(/google/i);
      expect(error.title).toBe("That link did not work.");
    }
    expect(googleSignInError(null, false)).toBeNull();
    expect(
      // (`notice` too: the "Create one" and "Sign in" links carry the page's query on.)
      withoutGoogleError({
        next: "/app",
        error: "access_denied",
        error_description: "x",
        notice: "verification_link",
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

  // Review M2: a session alone cannot put a password on an account.
  it("has no password; Settings emails a link, and choosing the password there signs it out everywhere", async () => {
    const { me, ctx, account, browser } = await googleOnly("Nopass");
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: false, google: true });
    // There is no current password that could be right.
    await expect(
      changePassword(ctx, {
        current: "anything-at-all",
        next: "a-new-long-password",
        signOutOthers: false,
      }),
    ).rejects.toBeInstanceOf(ActionError);
    // Better Auth's server-only set-password is not reachable over HTTP.
    const direct = await browser.send("/api/auth/set-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newPassword: "set-by-a-session-alone" }),
    });
    expect(direct.status).toBe(404);
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: false, google: true });

    const second = new Browser();
    await second.google({ account });
    await sendSetPasswordLink(ctx);
    expect(h.outbox.map((m) => m.to)).toEqual([account.email]);
    // Sending the link changes nothing by itself.
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: false, google: true });
    expect(await browser.session()).not.toBeNull();
    const token = new URL(h.linkFor(account.email, "/reset-password")).searchParams.get("token");
    const set = await new Browser().send("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "my-first-password" }),
    });
    expect(set.status).toBe(200);
    expect(await signInMethods(h.db, me.userId)).toEqual({ password: true, google: true });
    // Every session that existed is gone, as after Forgot password.
    expect(await browser.session()).toBeNull();
    expect(await second.session()).toBeNull();
    // The link works once.
    const replay = await new Browser().send("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "a-second-password-try" }),
    });
    expect(replay.status).toBe(400);
    await expect(h.signIn(account.email, "my-first-password")).resolves.toContain("session_token");
    await expect(h.signIn(account.email, "a-second-password-try")).rejects.toThrow(/401/);
    // Google still opens the same account.
    const back = new Browser();
    await back.google({ account });
    expect((await back.session())!.user.id).toBe(me.userId);
    // With a password, Settings asks for it; the link is not offered any more.
    const now = h.ctxFor({ ...me, headers: back.headers });
    await expect(sendSetPasswordLink(now)).rejects.toThrow(/already has a password/);
    await changePassword(now, {
      current: "my-first-password",
      next: "my-second-password",
      signOutOthers: false,
    });
    await expect(h.signIn(account.email, "my-second-password")).resolves.toContain("session_token");
    // And the account, password and all, deletes itself.
    await deleteAccount(now, account.email);
    expect(await usersWith(account.email)).toEqual([]);
    expect(await accountsOf(me.userId)).toEqual([]);
  });

  it("gets at most 3 such links an hour, like every reset request", async () => {
    const { ctx, account } = await googleOnly("Linker");
    for (let i = 0; i < 3; i++) await sendSetPasswordLink(ctx);
    await expect(sendSetPasswordLink(ctx)).rejects.toThrow(/Too many requests/);
    expect(h.outbox.filter((m) => m.to === account.email)).toHaveLength(3);
  });

  // Review L5: one password credential per account, whatever arrives at once.
  it("two links used at the same moment leave one password", async () => {
    const { ctx, account, me } = await googleOnly("Racer");
    await sendSetPasswordLink(ctx);
    await sendSetPasswordLink(ctx);
    const tokens = h.outbox
      .filter((m) => m.to === account.email)
      .map((m) => new URL(m.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token"));
    expect(new Set(tokens).size).toBe(2);
    const answers = await Promise.all(
      tokens.map((token, n) =>
        new Browser().send("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, newPassword: `racing-password-${n}` }),
        }),
      ),
    );
    const credentials = (await accountsOf(me.userId)).filter((a) => a.providerId === "credential");
    expect(credentials).toHaveLength(1);
    expect(answers.filter((a) => a.status === 200).length).toBeGreaterThanOrEqual(1);
    const works = await Promise.all(
      [0, 1].map((n) =>
        h.signIn(account.email, `racing-password-${n}`).then(
          () => true,
          () => false,
        ),
      ),
    );
    expect(works.filter(Boolean)).toHaveLength(1);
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
    const refused = await go(workspace("Logged Legacy", email));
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

// Review M1: no path writes or returns a provider token.
describe("Google's tokens", () => {
  const tokensOf = async (userId: string) =>
    (await accountsOf(userId)).map((a) => ({
      provider: a.providerId,
      accessToken: a.accessToken,
      refreshToken: a.refreshToken,
      idToken: a.idToken,
      scope: a.scope,
      accessTokenExpiresAt: a.accessTokenExpiresAt,
    }));
  const none = {
    provider: "google",
    accessToken: null,
    refreshToken: null,
    idToken: null,
    scope: null,
    accessTokenExpiresAt: null,
  };

  it("are stored on no path: new account, link, returning sign-in, a re-link attempt, or a direct write", async () => {
    const account = person("Tokenless");
    const browser = new Browser();
    await browser.google({ account });
    const userId = (await browser.session())!.user.id;
    expect(await tokensOf(userId)).toEqual([none]);
    // Returning sign-in.
    await new Browser().google({ account });
    expect(await tokensOf(userId)).toEqual([none]);
    // The reviewer's path: link the Google account again while signed in.
    const relink = await browser.send("/api/auth/link-social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google", callbackURL: "/app" }),
    });
    expect(relink.status).toBe(404);
    for (const [method, path] of [
      ["POST", "/get-access-token"],
      ["POST", "/refresh-token"],
      ["GET", "/account-info"],
      ["GET", "/list-accounts"],
    ] as const) {
      const res = await browser.send(`/api/auth${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(method === "POST" ? { body: JSON.stringify({ providerId: "google" }) } : {}),
      });
      expect(res.status, path).toBe(404);
      expect(await res.text()).not.toContain("fake-access-");
    }
    // Whatever writes an account row, through Better Auth, writes no token: the rule is on
    // the row (database hooks), not on the list of endpoints.
    const { internalAdapter } = await h.auth.$context;
    const [row] = await accountsOf(userId);
    await internalAdapter.updateAccount(row!.id, {
      accessToken: "ya29.leaked",
      refreshToken: "1//leaked",
      idToken: "eyJ.leaked",
      scope: "https://www.googleapis.com/auth/drive.readonly",
      accessTokenExpiresAt: new Date(),
    });
    await internalAdapter.updateAccount(row!.id, { accessToken: "ya29.again" });
    expect(await tokensOf(userId)).toEqual([none]);
    const other = await h.signUp("TokenlessTwo");
    await internalAdapter.createAccount({
      userId: other.userId,
      providerId: "google",
      accountId: `direct-${randomBytes(4).toString("hex")}`,
      accessToken: "ya29.leaked",
      refreshToken: "1//leaked",
      idToken: "eyJ.leaked",
      scope: "openid,email,profile",
    });
    expect((await tokensOf(other.userId)).filter((t) => t.provider === "google")).toEqual([none]);
    // An update that touches no token column is left alone.
    await internalAdapter.updateAccount(row!.id, { updatedAt: new Date() });
    expect(await tokensOf(userId)).toEqual([none]);
  });

  it("the linked existing account has none either", async () => {
    const existing = await h.signUp("LinkedTokenless");
    await new Browser().google({ account: workspace("Linked", existing.email) });
    expect((await tokensOf(existing.userId)).find((t) => t.provider === "google")).toEqual(none);
  });
});

// Review M2: the password of an account that has one cannot be removed, so cannot be re-set.
describe("an account with a password and Google", () => {
  it("cannot unlink its password (or Google), so a session cannot replace a password it does not know", async () => {
    const existing = await h.signUp("Both");
    const browser = new Browser();
    await browser.google({ account: workspace("Both", existing.email) });
    const before = await accountsOf(existing.userId);
    expect(before.map((a) => a.providerId).sort()).toEqual(["credential", "google"]);
    for (const row of before) {
      const res = await browser.send("/api/auth/unlink-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: row.providerId, accountId: row.accountId }),
      });
      expect(res.status).toBe(404);
    }
    expect(await accountsOf(existing.userId)).toEqual(before);
    const ctx = h.ctxFor({ ...existing, headers: browser.headers });
    await expect(sendSetPasswordLink(ctx)).rejects.toThrow(/already has a password/);
    expect(h.outbox.filter((m) => m.text.includes("/reset-password"))).toEqual([]);
    await expect(h.signIn(existing.email)).resolves.toContain("session_token");
  });
});

// Review M3, end to end: a Google account on a mailbox Google does not manage.
describe("a Google identity Google is not authoritative for (another provider's address, no hd)", () => {
  const stale = (name: string, email: string): FakeGoogleAccount => ({ name, email });

  it("creates nothing, and is told to use email and a password", async () => {
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({ account: stale("Old", "old@corp.example") });
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.notAuthoritative);
    expect(said(landed.searchParams.get("error"))).toMatch(/email address and a password/);
    expect(await everything()).toEqual(before);
    expect(await browser.session()).toBeNull();
    // No sign-up slot either.
    expect((await consumeCounter(h.db, slotOf(browser.ip))).count).toBe(0);
  });

  it("does not open the account of the mailbox's current holder", async () => {
    const holder = await h.signUp("Holder");
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({ account: stale("Former Holder", holder.email) });
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.notAuthoritative);
    expect(await browser.session()).toBeNull();
    expect(await everything()).toEqual(before);
    expect((await accountsOf(holder.userId)).map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("cannot reach an invitation sent to that address", async () => {
    const owner = await h.signUp("Inviting");
    const invitation = await h.auth.api.createInvitation({
      headers: owner.headers,
      body: { email: "invited@corp.example", role: "member", organizationId: owner.organizationId },
    });
    const browser = new Browser();
    const landed = await browser.google(
      { account: stale("Former", "invited@corp.example") },
      { next: `/accept-invitation/${invitation.id}` },
    );
    expect(landed.pathname).toBe("/sign-in");
    expect(await browser.session()).toBeNull();
    expect(await usersWith("invited@corp.example")).toEqual([]);
  });

  it("is still refused when the request carried an hd parameter: only the ID token's hd counts", async () => {
    // What a client could post is refused outright (see "refuses a sign-in request")...
    const browser = new Browser();
    const url = new URL(await browser.start());
    // ...and an hd added to the URL on the way to Google changes nothing: Google puts hd in
    // the ID token only for an account that has one.
    url.searchParams.set("hd", "corp.example");
    const res = await browser.send(
      google.choose(url, { account: stale("Spoof", "spoof@corp.example") }),
    );
    expect(new URL(res.headers.get("location")!, WEB).searchParams.get("error")).toBe(
      GOOGLE_SIGN_IN_ERRORS.notAuthoritative,
    );
    expect(await usersWith("spoof@corp.example")).toEqual([]);
  });

  it("a linked account whose Google identity stops being authoritative is refused from then on", async () => {
    const existing = await h.signUp("LeavingWorkspace");
    await new Browser().google({ account: workspace("Leaving", existing.email) });
    const browser = new Browser();
    const landed = await browser.google({ account: stale("Leaving", existing.email) });
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.notAuthoritative);
    expect(await browser.session()).toBeNull();
    await expect(h.signIn(existing.email)).resolves.toContain("session_token");
  });
});

// Second review, N1: Better Auth writes a sign-up as separate statements (user, then
// credential, then the organization from a hook), outside Shoko's address lock. A takeover
// that lands between them must not leave anything the sign-up's author chose on the account.
describe("a sign-up that is being written while its address signs in with Google", () => {
  const signUp = (email: string, name: string, password: string, browser = new Browser()) =>
    browser.send("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password }),
    });

  it("between the user row and its password: nothing is taken over, and the password never works", async () => {
    const owner = person("Owner Mid Write");
    const victim = new Browser();
    // The sign-up's credential insert waits; its user row, once committed, is the signal.
    await paused({ hold: "accounts", signal: "users" }, async ({ reached, release }) => {
      const back = google.choose(await victim.start(), { account: owner });
      const squat = signUp(owner.email, "Squatter", "squatter-password-123");
      await reached;
      const [claim] = await usersWith(owner.email);
      expect(await accountsOf(claim!.id)).toEqual([]);
      // The owner's callback arrives now.
      const landed = new URL((await victim.send(back)).headers.get("location")!, WEB);
      expect(landed.pathname).toBe("/sign-in");
      expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.inProgress);
      expect(await victim.session()).toBeNull();
      expect((await usersWith(owner.email))[0]).toEqual(claim);
      // No sign-up slot was spent on the refused attempt.
      expect((await consumeCounter(h.db, slotOf(victim.ip))).count).toBe(0);
      await release();
      expect((await squat).status).toBe(200);
    });
    // The sign-up is now a claim like any other: unverified, with its password.
    const [claim] = await usersWith(owner.email);
    expect(claim!.emailVerified).toBe(false);
    expect((await accountsOf(claim!.id)).map((a) => a.providerId)).toEqual(["credential"]);
    await expect(h.signIn(owner.email, "squatter-password-123")).rejects.toThrow(/401/);
    // "Press Continue with Google once more": the owner gets the account, the password goes.
    expect((await victim.google({ account: owner })).pathname).toBe("/app");
    const [user] = await usersWith(owner.email);
    expect(user).toMatchObject({ id: claim!.id, emailVerified: true, name: "Owner Mid Write" });
    expect((await accountsOf(user!.id)).map((a) => [a.providerId, a.password])).toEqual([
      ["google", null],
    ]);
    await expect(h.signIn(owner.email, "squatter-password-123")).rejects.toThrow(/401/);
  });

  it("between its password and its organization: the organization gets the owner's name, and no verification email goes out", async () => {
    const owner = person("Owner Before Org");
    const victim = new Browser();
    // The sign-up's organization insert waits; its committed credential is the signal.
    await paused({ hold: "organizations", signal: "accounts" }, async ({ reached, release }) => {
      const back = google.choose(await victim.start(), { account: owner });
      const squat = signUp(owner.email, "Squatter Holdings", "squatter-password-123");
      await reached;
      const [claim] = await usersWith(owner.email);
      expect((await accountsOf(claim!.id)).map((a) => a.providerId)).toEqual(["credential"]);
      expect(
        await h.db.select().from(schema.members).where(eq(schema.members.userId, claim!.id)),
      ).toEqual([]);
      // The owner's callback arrives now: the claim has its credential, so it is taken over.
      expect(new URL((await victim.send(back)).headers.get("location")!, WEB).pathname).toBe(
        "/app",
      );
      await release();
      expect((await squat).status).toBe(200);
    });
    const [user] = await usersWith(owner.email);
    expect(user).toMatchObject({ emailVerified: true, name: "Owner Before Org" });
    expect((await accountsOf(user!.id)).map((a) => a.providerId)).toEqual(["google"]);
    const organizations = await h.db
      .select({ name: schema.organizations.name, id: schema.organizations.id })
      .from(schema.organizations)
      .innerJoin(schema.members, eq(schema.members.organizationId, schema.organizations.id))
      .where(eq(schema.members.userId, user!.id));
    expect(organizations.map((o) => o.name)).toEqual(["Owner Before Org"]);
    await expect(h.signIn(owner.email, "squatter-password-123")).rejects.toThrow(/401/);
    // The owner's session, made before the organization existed, is in it.
    const session = await h.auth.api.getSession({
      headers: victim.headers,
      query: { disableCookieCache: true },
    });
    expect(session!.session.activeOrganizationId).toBe(organizations[0]!.id);
    // Third review, R5: the sign-up's verification email was due after its writes; by then
    // the address was verified, and its owner is not asked to verify it.
    expect(h.outbox.filter((m) => m.to === owner.email)).toEqual([]);
  });

  // Third review, R1: the same address by email and through Google at the same moment.
  it("two creators of one address: one inserts, the other gets the answer for an existing address, and no log names anyone", async () => {
    const lines: string[] = [];
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false });
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger,
      sendEmail: async (m) => void h.outbox.push(m),
    });
    const racer = person("Race One");
    const known = await h.signUp("Known");
    // Google's user insert waits; the address it holds (rule 6) is the signal.
    await paused({ hold: "users", signal: "counters" }, async ({ reached, release }) => {
      const viaGoogle = Object.assign(new Browser(), { auth });
      const back = google.choose(await viaGoogle.start(), { account: racer });
      const callback = viaGoogle.send(back);
      await reached;
      expect(await usersWith(racer.email)).toEqual([]);
      // The email sign-up for the same address arrives while Google's insert is pending.
      const byEmail = Object.assign(new Browser(), { auth });
      const res = await signUp(racer.email, "Race One", "a-long-test-password", byEmail);
      expect(res.status).toBe(200);
      // Exactly what a sign-up for an address that already has an account is told: the
      // same status, the same bytes, the same cookie.
      const existing = await signUp(known.email, "Known", "a-long-test-password", new Browser());
      expect(await res.text()).toBe(await existing.text());
      expect(byEmail.cookieNames).toEqual(["shoko-sign-up"]);
      // F7: it made nothing and sent nothing, so it keeps nothing: not its network's
      // sign-up slot, not the address's email budget.
      const taken = await h.db.execute(
        sql`select key, count from counters where count > 0 and (key = ${`signup-ip:${byEmail.ip}`} or key like ${`signup-email:${racer.email}%`})`,
      );
      expect(taken.rows).toEqual([]);
      expect(h.outbox.filter((m) => m.to === racer.email)).toEqual([]);
      await release();
      expect(new URL((await callback).headers.get("location")!, WEB).pathname).toBe("/app");
    });
    const users = await usersWith(racer.email);
    expect(users).toHaveLength(1);
    expect((await accountsOf(users[0]!.id)).map((a) => a.providerId)).toEqual(["google"]);
    const entries = lines.map((l) => JSON.parse(l) as { severity: string; message: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
    expect(entries.map((e) => e.message)).not.toContain("Failed to create user");
    expect(lines.join("\n")).not.toContain(racer.email);
    expect(lines.join("\n")).not.toContain("Race One");
    // The address is free again for whoever comes next.
    expect(
      Number(
        (
          await h.db.execute(
            sql`select count(*)::int as n from counters where key like 'address-in-flight:%' and count > 0`,
          )
        ).rows[0]!.n,
      ),
    ).toBe(0);
  });

  it("two email sign-ups for one new address at the same moment: one account, both told to check their email", async () => {
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
      sendEmail: async (m) => void h.outbox.push(m),
    });
    const email = `race-two-${randomBytes(3).toString("hex")}@example.test`;
    await paused({ hold: "users", signal: "counters" }, async ({ reached, release }) => {
      const first = signUp(
        email,
        "Race Two",
        "a-long-test-password",
        Object.assign(new Browser(), { auth }),
      );
      await reached;
      const second = await signUp(
        email,
        "Race Two B",
        "another-long-password",
        Object.assign(new Browser(), { auth }),
      );
      expect(second.status).toBe(200);
      await release();
      expect((await first).status).toBe(200);
    });
    expect(await usersWith(email)).toHaveLength(1);
    expect((await usersWith(email))[0]!.name).toBe("Race Two");
    const entries = lines.map((l) => JSON.parse(l) as { severity: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
    expect(lines.join("\n")).not.toContain(email);
    expect(lines.join("\n")).not.toContain("Race Two");
  });

  it("a user row that never got a password is not taken over; Forgot password repairs it", async () => {
    const email = `broken-${randomBytes(3).toString("hex")}@gmail.com`;
    const old = new Date(Date.now() - 5 * 60_000);
    await h.db.insert(schema.users).values({
      id: `broken-${randomBytes(4).toString("hex")}`,
      name: "Broken",
      email,
      emailVerified: false,
      createdAt: old,
      updatedAt: old,
    });
    const [row] = await usersWith(email);
    const landed = await new Browser().google({ account: { name: "Owner", email } });
    expect(landed.searchParams.get("error")).toBe("account_not_linked");
    expect((await usersWith(email))[0]).toEqual(row);
    expect(await accountsOf(row!.id)).toEqual([]);
  });
});

// Review L2: a double submit.
describe("two callbacks at once for one identity", () => {
  it("make one account, count once, log no error and no address, and the loser gets a clean answer", async () => {
    const lines: string[] = [];
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false });
    const auth = createAuth({ config: h.config, db: h.db, nextjs: false, logger });
    for (let round = 0; round < 5; round++) {
      const ip = `10.62.40.${round + 1}`;
      const account = person(`Double Click ${round}`);
      const browsers = [0, 1, 2].map(() => Object.assign(new Browser(ip), { auth }));
      const backs: string[] = [];
      for (const b of browsers) backs.push(google.choose(await b.start(), { account }));
      const answers = await Promise.all(browsers.map((b, n) => b.send(backs[n]!)));
      const landed = answers.map((a) => new URL(a.headers.get("location")!, WEB));
      for (const url of landed) {
        expect(
          url.pathname === "/app" ||
            url.searchParams.get("error") === GOOGLE_SIGN_IN_ERRORS.inProgress,
          url.toString(),
        ).toBe(true);
      }
      expect(landed.filter((u) => u.pathname === "/app").length).toBeGreaterThanOrEqual(1);
      const users = await usersWith(account.email);
      expect(users).toHaveLength(1);
      expect((await accountsOf(users[0]!.id)).map((a) => a.providerId)).toEqual(["google"]);
      const orgs = await h.db
        .select()
        .from(schema.members)
        .where(eq(schema.members.userId, users[0]!.id));
      expect(orgs).toHaveLength(1);
      expect((await consumeCounter(h.db, slotOf(ip))).count).toBe(1);
      // Whoever was told to try again can, at once: the address is free again.
      const retry = Object.assign(new Browser(ip), { auth });
      expect((await retry.google({ account })).pathname).toBe("/app");
      expect((await consumeCounter(h.db, slotOf(ip))).count).toBe(1);
      expect(lines.join("\n")).not.toContain(account.email);
      expect(lines.join("\n")).not.toContain("Double Click");
    }
    const entries = lines.map((l) => JSON.parse(l) as { severity: string; message: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
    expect(said(GOOGLE_SIGN_IN_ERRORS.inProgress)).toMatch(/started twice.*once more/);
  });

  it("two first links to one existing account make one Google account row", async () => {
    const existing = await h.signUp("DoubleLink");
    const account = workspace("Double Link", existing.email);
    const browsers = [new Browser(), new Browser()];
    const backs: string[] = [];
    for (const b of browsers) backs.push(google.choose(await b.start(), { account }));
    await Promise.all(browsers.map((b, n) => b.send(backs[n]!)));
    expect((await accountsOf(existing.userId)).map((a) => a.providerId).sort()).toEqual([
      "credential",
      "google",
    ]);
    expect(await usersWith(existing.email)).toHaveLength(1);
  });

  it("two claims of one pending sign-up make one account, counted once", async () => {
    const ip = "10.62.41.1";
    const email = await h.signUpUnverified("DoubleClaim");
    await h.db.execute(sql`delete from counters`);
    const account = workspace("Double Claim", email);
    const browsers = [new Browser(ip), new Browser(ip)];
    const backs: string[] = [];
    for (const b of browsers) backs.push(google.choose(await b.start(), { account }));
    const answers = await Promise.all(browsers.map((b, n) => b.send(backs[n]!)));
    expect(answers.map((a) => new URL(a.headers.get("location")!, WEB).pathname)).toEqual([
      "/app",
      "/app",
    ]);
    const users = await usersWith(email);
    expect(users).toHaveLength(1);
    expect((await accountsOf(users[0]!.id)).map((a) => a.providerId)).toEqual(["google"]);
    expect((await consumeCounter(h.db, slotOf(ip))).count).toBe(1);
  });
});

// Journey finding J1: no path of this feature ends on Better Auth's own error page.
describe("a provider callback nobody can use", () => {
  /** Better Auth's error page setting leads to /auth-error, which sends these on to sign-in. */
  const signIn = (res: Response) => {
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location")!, WEB);
    expect(`${url.origin}${url.pathname}`).toBe(`${WEB}/auth-error`);
    const code = url.searchParams.get("error")!;
    expect(authErrorFor(code)).toEqual({ kind: "sign-in", code });
    expect(said(code)).toBeTruthy();
    return code;
  };

  it("lands on Shoko's sign-in page with a code it has words for: opened twice, bare, stale, made up", async () => {
    const browser = new Browser();
    const back = google.choose(await browser.start(), { account: person("Twice") });
    expect(new URL((await browser.send(back)).headers.get("location")!, WEB).pathname).toBe("/app");
    const sessions = await count("sessions");
    // The same callback URL again, in the same browser and in another one.
    expect(said(signIn(await browser.send(back)))).toMatch(/already used or has expired/);
    expect(said(signIn(await new Browser().send(back)))).toMatch(/already used or has expired/);
    for (const query of ["", "?code=x", "?state=made-up", "?code=x&state=made-up", "?error=boom"]) {
      signIn(await new Browser().send(`/api/auth/callback/google${query}`));
    }
    signIn(await new Browser().send("/api/auth/callback/github?code=x&state=y"));
    signIn(
      await new Browser()
        .send("/api/auth/callback/google", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "code=x&state=made-up",
        })
        .then((res) =>
          // Better Auth turns a POSTed callback into a GET of the same; follow it once.
          res.headers.get("location")?.includes("/callback/")
            ? new Browser().send(res.headers.get("location")!)
            : res,
        ),
    );
    expect(await count("sessions")).toBe(sessions);
  });

  it("Better Auth's own error page is never shown: it redirects to sign-in, whatever the code", async () => {
    for (const code of ["state_mismatch", "anything_else", "<script>alert(1)</script>", ""]) {
      const res = await new Browser().send(`/api/auth/error?error=${encodeURIComponent(code)}`);
      expect(res.status).toBe(302);
      const url = new URL(res.headers.get("location")!, WEB);
      expect(`${url.origin}${url.pathname}`).toBe(`${WEB}/auth-error`);
      expect((await res.text()).toLowerCase()).not.toContain("better auth");
    }
  });

  it("a deployment without Google lands there too", async () => {
    const plain = await setupDashboardTest();
    for (const path of ["/callback/google?code=x&state=y", "/callback/google", "/error?error=x"]) {
      const res = await plain.auth.handler(
        new Request(`${WEB}/api/auth${path}`, { redirect: "manual" }),
      );
      expect(res.status, path).toBe(302);
      expect(new URL(res.headers.get("location")!, WEB).pathname, path).toBe("/auth-error");
    }
  });
});

// The sign-up source (`ref`, `utm_source`) for accounts made through Google.
describe("the sign-up source", () => {
  const sourceOf = async (email: string) => (await usersWith(email))[0]?.signupSource;

  it("is recorded as for an email sign-up: checked by the server, first touch only", async () => {
    const tagged = person("Tagged");
    await new Browser().google({ account: tagged }, { body: { signupSource: "Newsletter_7" } });
    expect(await sourceOf(tagged.email)).toBe("newsletter_7");
    // A later sign-in with another tag changes nothing.
    await new Browser().google({ account: tagged }, { body: { signupSource: "other" } });
    expect(await sourceOf(tagged.email)).toBe("newsletter_7");
    const plain = person("Untagged");
    await new Browser().google({ account: plain });
    expect(await sourceOf(plain.email)).toBeNull();
    for (const bad of ["has spaces", "x".repeat(65), "<script>", 7, { a: 1 }]) {
      const odd = person("Odd Tag");
      await new Browser().google({ account: odd }, { body: { signupSource: bad } });
      expect(await sourceOf(odd.email)).toBeNull();
    }
  });

  it("replaces the tag of a pending sign-up that Google takes over, and is not set on a link", async () => {
    const email = await h.signUpUnverified("TagClaim");
    await h.db.execute(sql`update users set signup_source = 'squatter' where email = ${email}`);
    await new Browser().google(
      { account: workspace("Tag Claim", email) },
      { body: { signupSource: "partner" } },
    );
    expect(await sourceOf(email)).toBe("partner");
    const existing = await h.signUp("TagLink");
    await new Browser().google(
      { account: workspace("Tag Link", existing.email) },
      { body: { signupSource: "late" } },
    );
    expect(await sourceOf(existing.email)).toBeNull();
  });
});

// The suite runs with Better Auth's origin check off (NODE_ENV=test); here it is on.
describe("with Better Auth's origin check on", () => {
  let auth: Auth;
  beforeAll(() => {
    auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      originCheck: true,
      sendEmail: async () => undefined,
    });
  });
  const post = (path: string, body: unknown, headers: Record<string, string>) =>
    auth.handler(
      new Request(`${WEB}/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  const start = { provider: "google", callbackURL: "/app", errorCallbackURL: "/sign-in" };

  it("the trip to Google starts only from Shoko's own pages, and returns only to them", async () => {
    const before = await count("verifications");
    // A page on another site, with the person's cookies (the browser sends Origin).
    for (const origin of ["https://evil.example", "null", `${WEB}.evil.example`]) {
      const res = await post("/sign-in/social", start, { Origin: origin, cookie: "a=b" });
      expect(res.status, origin).toBe(403);
    }
    for (const field of ["callbackURL", "errorCallbackURL"]) {
      for (const url of ["https://evil.example/x", "//evil.example", "/\\evil.example"]) {
        const res = await post("/sign-in/social", { ...start, [field]: url }, { Origin: WEB });
        expect(res.status, `${field} ${url}`).toBe(403);
      }
    }
    expect(await count("verifications")).toBe(before);
    const ok = await post("/sign-in/social", start, { Origin: WEB, cookie: "a=b" });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { url: string }).url).toContain(`${FAKE}/o/oauth2/v2/auth`);
  });

  it("the whole journey works, and the switched-off endpoints stay off", async () => {
    const browser = Object.assign(new Browser(), { auth });
    const account = person("Origin Checked");
    // The callback is a top-level navigation from Google: no Origin header of Shoko's.
    const back = google.choose(await browser.start(), { account });
    const res = await auth.handler(
      new Request(back, {
        redirect: "manual",
        headers: {
          cookie: browser.cookie,
          "Sec-Fetch-Site": "cross-site",
          "Sec-Fetch-Mode": "navigate",
        },
      }),
    );
    expect(new URL(res.headers.get("location")!, WEB).pathname).toBe("/app");
    expect(await usersWith(account.email)).toHaveLength(1);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    for (const path of ["/link-social", "/unlink-account", "/get-access-token"]) {
      const off = await post(
        path,
        { provider: "google", providerId: "google" },
        { Origin: WEB, cookie },
      );
      expect(off.status, path).toBe(404);
    }
  });
});

// Second review, N3: one Google identity per account, tied to the account's address.
describe("the Google identity of an account", () => {
  const subOf = async (userId: string) =>
    (await accountsOf(userId)).filter((a) => a.providerId === "google").map((a) => a.accountId);

  it("is replaced by a different Google account that holds the same address: one identity, other sessions end, the address is told", async () => {
    const existing = await h.signUp("Moved");
    const old = workspace("Moved", existing.email, { sub: "google-sub-old" });
    const laptop = new Browser();
    await laptop.google({ account: old });
    const password = new Browser();
    await password.send("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: existing.email, password: "a-long-test-password" }),
    });
    expect(await subOf(existing.userId)).toEqual(["google-sub-old"]);
    expect(await laptop.session()).not.toBeNull();
    expect(await password.session()).not.toBeNull();
    // The earlier holder had asked for a reset link, and the account has an API key.
    await new Browser().send("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: existing.email }),
    });
    const earlierReset = new URL(h.linkFor(existing.email, "/reset-password")).searchParams.get(
      "token",
    );
    const fx = fixtures(h.db);
    const agent = await fx.agent(existing.organizationId);
    const [apiKey] = await h.db
      .insert(schema.agentApiKeys)
      .values({
        organizationId: existing.organizationId,
        agentIdentityId: agent.id,
        keyHash: randomBytes(16).toString("hex"),
        start: "shk_test",
        last4: "0000",
        name: "kept",
        createdByUserId: existing.userId,
      })
      .returning();
    h.outbox.length = 0;
    const before = await everything();

    const now = workspace("Moved", existing.email, { sub: "google-sub-new" });
    const browser = new Browser();
    expect((await browser.google({ account: now })).pathname).toBe("/app");
    expect((await browser.session())!.user.id).toBe(existing.userId);
    // One identity, the new one. What the earlier holder could sign in with is gone (third
    // review, R2): the password, and the reset link they had asked for.
    expect(await subOf(existing.userId)).toEqual(["google-sub-new"]);
    expect((await accountsOf(existing.userId)).map((a) => a.providerId)).toEqual(["google"]);
    expect(await usersWith(existing.email)).toHaveLength(1);
    expect({ ...(await everything()), sessions: 0 }).toEqual({
      ...before,
      accounts: before.accounts - 1,
      sessions: 0,
    });
    await expect(h.signIn(existing.email)).rejects.toThrow(/401/);
    const stale = await new Browser().send("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: earlierReset, newPassword: "the-earlier-holders-new-pw" }),
    });
    expect(stale.status).toBe(400);
    await expect(h.signIn(existing.email, "the-earlier-holders-new-pw")).rejects.toThrow(/401/);
    // API keys and connected applications are not revoked (the owner's decision to change).
    expect(
      (
        await h.db.select().from(schema.agentApiKeys).where(eq(schema.agentApiKeys.id, apiKey!.id))
      )[0]!.revokedAt,
    ).toBeNull();
    // Every session from before is gone; the new one is the only one.
    expect(await laptop.session()).toBeNull();
    expect(await password.session()).toBeNull();
    expect(
      Number(
        (
          await h.db.execute(
            sql`select count(*)::int as n from sessions where user_id = ${existing.userId}`,
          )
        ).rows[0]!.n,
      ),
    ).toBe(1);
    // The address is told, once, and truthfully: what changed, what did not and where to
    // look at it (pages that exist), and an address to write to.
    const notices = h.outbox.filter((m) => m.to === existing.email);
    expect(notices.map((m) => m.subject)).toEqual([
      "A different Google account now signs in to your Shoko account",
    ]);
    const told = notices[0]!.text;
    expect(told).toMatch(/Every other browser was signed out/);
    expect(told).toMatch(
      /password, if it had one, was removed, and password links sent earlier no longer work/,
    );
    expect(told).toMatch(/API keys and connected AI clients that were set up earlier still work/);
    expect(told).toContain(`${WEB}/app/agents`);
    expect(told).toContain(`${WEB}/app/connect`);
    expect(told).toContain("support@stillshoko.com");
    expect(told).not.toMatch(/nothing to do|reply to this email|google-sub/i);
    // The new holder can set a password by emailed link, and returns without another notice.
    h.outbox.length = 0;
    const me = { ...existing, headers: browser.headers };
    await sendSetPasswordLink(h.ctxFor(me));
    expect(h.outbox.map((m) => m.subject)).toEqual(["Set a password for your Shoko account"]);
    h.outbox.length = 0;
    await new Browser().google({ account: now });
    expect(h.outbox).toEqual([]);
    expect(await subOf(existing.userId)).toEqual(["google-sub-new"]);
  });

  it("a returning Google account whose address is no longer the Shoko account's is refused, and opens nothing else", async () => {
    const existing = await h.signUp("Renamed");
    const sub = `google-sub-${randomBytes(4).toString("hex")}`;
    await new Browser().google({ account: workspace("Renamed", existing.email, { sub }) });
    const before = await everything();
    // At Google the account now has another address (same id).
    for (const address of [
      `renamed-${randomBytes(3).toString("hex")}@gmail.com`,
      "else@example.test",
    ]) {
      const browser = new Browser();
      const landed = await browser.google({ account: workspace("Renamed", address, { sub }) });
      expect(landed.pathname).toBe("/sign-in");
      expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.addressChanged);
      expect(said(landed.searchParams.get("error"))).toMatch(/no longer matches.*Forgot password/);
      expect(await browser.session()).toBeNull();
      expect(await usersWith(address)).toEqual([]);
    }
    expect(await everything()).toEqual(before);
    // Back at its address, it opens the account again.
    const back = new Browser();
    await back.google({ account: workspace("Renamed", existing.email, { sub }) });
    expect((await back.session())!.user.id).toBe(existing.userId);
  });

  // Third review, R3: the identity belongs with the account of the address it holds now.
  it("whose address changed opens the verified account at its new address; the old account keeps everything but the stale link", async () => {
    const old = await h.signUp("OldAddress");
    const sub = `google-sub-${randomBytes(4).toString("hex")}`;
    await new Browser().google({ account: workspace("Mover", old.email, { sub }) });
    // The person made, and verified, a Shoko account at the address their Google account has now.
    const current = await h.signUp("NewAddress");
    h.outbox.length = 0;
    const before = await everything();
    const browser = new Browser();
    const landed = await browser.google({ account: workspace("Mover", current.email, { sub }) });
    // F4: they are told on the page they land on (Settings, Account, instead of the front page).
    expect(`${landed.pathname}${landed.search}${landed.hash}`).toBe(
      "/app/settings/account#profile",
    );
    // Settings shows its notice from a record of the move for THIS account, for a few
    // minutes; nobody else gets it by opening a link.
    expect(await googleMovedRecently(h.db, current.userId)).toBe(true);
    expect(await googleMovedRecently(h.db, old.userId)).toBe(false);
    const session = await browser.session();
    expect(session!.user.id).toBe(current.userId);
    expect(session!.session.activeOrganizationId).toBe(current.organizationId);
    expect(await subOf(current.userId)).toEqual([sub]);
    // The old account: no Google identity any more (only the mark that one left),
    // everything else as it was.
    expect(await subOf(old.userId)).toEqual([]);
    expect((await accountsOf(old.userId)).map((a) => a.providerId).sort()).toEqual([
      "credential",
      "google-moved",
    ]);
    await expect(h.signIn(old.email)).resolves.toContain("session_token");
    await expect(h.signIn(current.email)).resolves.toContain("session_token");
    expect({ ...(await everything()), sessions: 0 }).toEqual({
      ...before,
      accounts: before.accounts + 1,
      sessions: 0,
    });
    // Nothing was replaced on the new account (it had no Google identity). The old
    // address is told what happened and how to get in (F4); nobody else is written to.
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([
      [old.email, "Continue with Google no longer opens your Shoko account for this address"],
    ]);
    expect(h.outbox[0]!.text).toContain(`${WEB}/forgot-password`);
    expect(h.outbox[0]!.text).toContain("support@stillshoko.com");
    expect(h.outbox[0]!.text).not.toContain(current.email);
    expect(GOOGLE_MOVED_NOTICE.detail).toMatch(/no longer opens with Google.*Forgot password/);
    // It keeps opening the new account, and never the old one.
    const again = new Browser();
    await again.google({ account: workspace("Mover", current.email, { sub }) });
    expect((await again.session())!.user.id).toBe(current.userId);
    // Back at the old address (Google says so again), it belongs there again.
    const back = new Browser();
    await back.google({ account: workspace("Mover", old.email, { sub }) });
    expect((await back.session())!.user.id).toBe(old.userId);
    expect(await subOf(current.userId)).toEqual([]);
  });

  it("whose new address has an account with another Google identity replaces that one, with the notice", async () => {
    const first = await h.signUp("Keeper");
    const second = await h.signUp("Target");
    await new Browser().google({
      account: workspace("Keeper", first.email, { sub: "sub-keeper" }),
    });
    await new Browser().google({
      account: workspace("Target", second.email, { sub: "sub-target" }),
    });
    h.outbox.length = 0;
    const browser = new Browser();
    await browser.google({ account: workspace("Keeper", second.email, { sub: "sub-keeper" }) });
    expect((await browser.session())!.user.id).toBe(second.userId);
    expect(await subOf(first.userId)).toEqual([]);
    expect(await subOf(second.userId)).toEqual(["sub-keeper"]);
    expect(h.outbox.map((m) => m.to).sort()).toEqual([first.email, second.email].sort());
  });

  it("reaches no account it is not authoritative for: not through a stale link, and not at an address Google does not manage", async () => {
    const old = await h.signUp("StaysPut");
    const sub = `google-sub-${randomBytes(4).toString("hex")}`;
    await new Browser().google({ account: workspace("Stays", old.email, { sub }) });
    const target = await h.signUp("NotYours");
    const before = await everything();
    for (const account of [
      // The target's address, but Google is not authoritative for it (no hd).
      { name: "Stays", email: target.email, sub },
      // Not verified by Google.
      workspace("Stays", target.email, { sub, emailVerified: false }),
    ]) {
      const browser = new Browser();
      const landed = await browser.google({ account });
      expect(landed.pathname).toBe("/sign-in");
      expect(await browser.session()).toBeNull();
    }
    expect(await everything()).toEqual(before);
    expect(await subOf(old.userId)).toEqual([sub]);
    expect(await subOf(target.userId)).toEqual([]);
    // An unverified pending sign-up at the new address is not a place to move to either.
    const pending = await h.signUpUnverified("PendingTarget");
    const refused = await new Browser().google({ account: workspace("Stays", pending, { sub }) });
    expect(refused.pathname).toBe("/sign-in");
    expect(await subOf(old.userId)).toEqual([sub]);
    expect((await usersWith(pending))[0]!.emailVerified).toBe(false);
  });

  // Fourth review, F2: the account a Google identity moved away from.
  it("left by its Google identity: the next holder of its address replaces what the earlier one could sign in with; the same identity coming back does not", async () => {
    const old = await h.signUp("Vacated");
    const sub = `google-sub-${randomBytes(4).toString("hex")}`;
    await new Browser().google({ account: workspace("Earlier", old.email, { sub }) });
    const elsewhere = await h.signUp("Elsewhere");
    await new Browser().google({ account: workspace("Earlier", elsewhere.email, { sub }) });
    // The earlier holder still has a session and the password on the old account.
    const earlier = new Browser();
    await earlier.send("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: old.email, password: "a-long-test-password" }),
    });
    expect(await earlier.session()).not.toBeNull();
    h.outbox.length = 0;

    // The identity that left comes back to its old address first: no replacement.
    const back = new Browser();
    await back.google({ account: workspace("Earlier", old.email, { sub }) });
    expect((await back.session())!.user.id).toBe(old.userId);
    await expect(h.signIn(old.email)).resolves.toContain("session_token");
    expect(await earlier.session()).not.toBeNull();
    expect(h.outbox.filter((m) => m.subject.startsWith("A different Google account"))).toEqual([]);
    // ...and leaves again.
    await new Browser().google({ account: workspace("Earlier", elsewhere.email, { sub }) });
    h.outbox.length = 0;

    // Now someone else's Google account holds the old address.
    const holder = new Browser();
    const landed = await holder.google({
      account: workspace("New Holder", old.email, { sub: `${sub}-other` }),
    });
    expect(landed.pathname).toBe("/app");
    expect((await holder.session())!.user.id).toBe(old.userId);
    expect((await accountsOf(old.userId)).map((a) => [a.providerId, a.accountId])).toEqual([
      ["google", `${sub}-other`],
    ]);
    await expect(h.signIn(old.email)).rejects.toThrow(/401/);
    expect(await earlier.session()).toBeNull();
    expect(await back.session()).toBeNull();
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([
      [old.email, "A different Google account now signs in to your Shoko account"],
    ]);
  });

  // Fourth review, F5: two identities that swapped addresses, at the same moment.
  it("two identities that swapped addresses and sign in together both end up with a way in, and nobody gets a server error", async () => {
    for (let round = 0; round < 6; round++) {
      const a = await h.signUp("SwapA");
      const b = await h.signUp("SwapB");
      const [subA, subB] = [
        `swap-a-${round}-${randomBytes(3).toString("hex")}`,
        `swap-b-${round}-${randomBytes(3).toString("hex")}`,
      ];
      await new Browser().google({ account: workspace("A", a.email, { sub: subA }) });
      await new Browser().google({ account: workspace("B", b.email, { sub: subB }) });
      const browsers = [new Browser(), new Browser()];
      const backs = [
        google.choose(await browsers[0]!.start(), {
          account: workspace("A", b.email, { sub: subA }),
        }),
        google.choose(await browsers[1]!.start(), {
          account: workspace("B", a.email, { sub: subB }),
        }),
      ];
      const answers = await Promise.all(browsers.map((x, n) => x.send(backs[n]!)));
      for (const res of answers) {
        expect(res.status).toBe(302);
        const to = new URL(res.headers.get("location")!, WEB);
        expect(
          to.pathname.startsWith("/app") ||
            to.searchParams.get("error") === GOOGLE_SIGN_IN_ERRORS.inProgress,
          to.toString(),
        ).toBe(true);
      }
      // Whoever was told to press once more does, and then everything is where it belongs.
      for (const [n, account] of [
        workspace("A", b.email, { sub: subA }),
        workspace("B", a.email, { sub: subB }),
      ].entries()) {
        const retry = new Browser();
        const to = await retry.google({ account });
        expect(to.pathname.startsWith("/app"), `${round}/${n} ${to.toString()}`).toBe(true);
      }
      expect(await subOf(a.userId)).toEqual([subB]);
      expect(await subOf(b.userId)).toEqual([subA]);
    }
  });

  it("a deadlock, a serialization failure or a concurrent settle is 'press once more', and any other failure is a failure", async () => {
    expect(
      isTransactionConflict(Object.assign(new Error("deadlock detected"), { code: "40P01" })),
    ).toBe(true);
    expect(
      isTransactionConflict(
        new Error("Failed query", { cause: Object.assign(new Error("x"), { code: "40001" }) }),
      ),
    ).toBe(true);
    expect(isTransactionConflict(Object.assign(new Error("unique"), { code: "23505" }))).toBe(
      false,
    );
    expect(isTransactionConflict(new Error("plain"))).toBe(false);
    expect(isTransactionConflict(undefined)).toBe(false);

    const existing = await h.signUp("Conflicted");
    const profile = {
      sub: "sub-conflict",
      email: existing.email,
      email_verified: true,
      hd: "example.test",
    };
    const failing = (error: unknown) =>
      Object.assign(Object.create(h.db) as typeof h.db, {
        transaction: async () => {
          throw error;
        },
      });
    const logger = createLogger("auth", "error", {}, () => undefined);
    for (const error of [
      new Error("Failed query", {
        cause: Object.assign(new Error("deadlock detected"), { code: "40P01" }),
      }),
      new GoogleIdentityBusyError(),
    ]) {
      const refusal = await withEmailState(async () => {
        await claimForGoogle({ db: failing(error), logger }, profile);
        return currentRequestState()?.googleRefusal;
      });
      expect(refusal).toBe(GOOGLE_SIGN_IN_ERRORS.inProgress);
    }
    await expect(
      claimForGoogle({ db: failing(new Error("disk full")), logger }, profile),
    ).rejects.toThrow("disk full");
    expect(await subOf(existing.userId)).toEqual([]);
  });

  // Fifth review, N1: through the callback, with the conflict injected into the settling
  // transaction. After a conflict nothing is linked, nobody is signed in, nothing is an
  // error line, and the browser is told to press once more; pressing again then works.
  describe("a conflict while settling, through the callback", () => {
    const conflict = { on: false, error: undefined as unknown };
    const lines: string[] = [];
    let auth: Auth;
    beforeAll(() => {
      // The same database, except that a transaction started while `conflict.on` fails the
      // way Postgres fails the loser of a deadlock. Only settling opens one on this path.
      const db = Object.assign(Object.create(h.db) as typeof h.db, {
        transaction: (...args: Parameters<typeof h.db.transaction>) => {
          if (conflict.on) return Promise.reject(conflict.error);
          return h.db.transaction(...args);
        },
      });
      auth = createAuth({
        config: h.config,
        db,
        nextjs: false,
        logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
        sendEmail: async (m) => void h.outbox.push(m),
      });
    });
    const errors: [string, () => unknown][] = [
      [
        "a deadlock",
        () =>
          new Error("Failed query", {
            cause: Object.assign(new Error("deadlock detected"), { code: "40P01" }),
          }),
      ],
      [
        "a serialization failure",
        () => Object.assign(new Error("could not serialize access"), { code: "40001" }),
      ],
      ["a concurrent settle", () => new GoogleIdentityBusyError()],
    ];
    /** Send the callback with the conflict on; returns where the browser lands. */
    const during = async (browser: Browser, account: FakeGoogleAccount, error: unknown) => {
      const back = google.choose(await browser.start(), { account });
      Object.assign(conflict, { on: true, error });
      try {
        const res = await browser.send(back);
        expect(res.status).toBe(302);
        return new URL(res.headers.get("location")!, WEB);
      } finally {
        conflict.on = false;
      }
    };
    const refusedCleanly = async (landed: URL, browser: Browser) => {
      expect(landed.pathname).toBe("/sign-in");
      expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.inProgress);
      expect(await browser.session()).toBeNull();
      const entries = lines.map((l) => JSON.parse(l) as { severity: string });
      expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
    };

    it.each(errors)(
      "%s when a new holder arrives at an account its Google identity left: nothing is linked, the earlier holder's password and session stay until the retry",
      async (_what, make) => {
        const old = await h.signUp("ConflictVacated");
        const sub = `conflict-${randomBytes(4).toString("hex")}`;
        await new Browser().google({ account: workspace("Earlier", old.email, { sub }) });
        const elsewhere = await h.signUp("ConflictElsewhere");
        await new Browser().google({ account: workspace("Earlier", elsewhere.email, { sub }) });
        const earlier = new Browser();
        await earlier.send("/api/auth/sign-in/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: old.email, password: "a-long-test-password" }),
        });
        h.outbox.length = 0;
        lines.length = 0;
        const before = await accountsOf(old.userId);
        const holder = Object.assign(new Browser(), { auth });
        const account = workspace("New Holder", old.email, { sub: `${sub}-new` });
        await refusedCleanly(await during(holder, account, make()), holder);
        // Nothing changed: no link, the mark still there, nobody told.
        expect(await accountsOf(old.userId)).toEqual(before);
        expect(await subOf(old.userId)).toEqual([]);
        expect(await earlier.session()).not.toBeNull();
        expect(h.outbox).toEqual([]);
        // Pressing once more does the whole replacement.
        expect((await holder.google({ account })).pathname).toBe("/app");
        expect((await accountsOf(old.userId)).map((a) => a.providerId)).toEqual(["google"]);
        await expect(h.signIn(old.email)).rejects.toThrow(/401/);
        expect(await earlier.session()).toBeNull();
        expect(h.outbox.map((m) => m.subject)).toEqual([
          "A different Google account now signs in to your Shoko account",
        ]);
      },
    );

    it.each(errors)(
      "%s when a different Google account arrives at an account that has one: the linked one stays",
      async (_what, make) => {
        const existing = await h.signUp("ConflictLinked");
        await new Browser().google({
          account: workspace("First", existing.email, { sub: "conflict-first" + _what }),
        });
        lines.length = 0;
        h.outbox.length = 0;
        const before = await accountsOf(existing.userId);
        const browser = Object.assign(new Browser(), { auth });
        const account = workspace("Second", existing.email, { sub: "conflict-second" + _what });
        await refusedCleanly(await during(browser, account, make()), browser);
        expect(await accountsOf(existing.userId)).toEqual(before);
        await expect(h.signIn(existing.email)).resolves.toContain("session_token");
        expect(h.outbox).toEqual([]);
        expect((await browser.google({ account })).pathname).toBe("/app");
        expect(await subOf(existing.userId)).toEqual(["conflict-second" + _what]);
      },
    );

    it.each(errors)(
      "%s when an identity whose address changed arrives at the account of its new address: it stays where it was, with the right message",
      async (_what, make) => {
        const old = await h.signUp("ConflictOld");
        const sub = `conflict-move-${randomBytes(4).toString("hex")}`;
        await new Browser().google({ account: workspace("Mover", old.email, { sub }) });
        const current = await h.signUp("ConflictNew");
        lines.length = 0;
        h.outbox.length = 0;
        const browser = Object.assign(new Browser(), { auth });
        const account = workspace("Mover", current.email, { sub });
        // Not the "address changed" advice: this is a retry, and the retry works.
        await refusedCleanly(await during(browser, account, make()), browser);
        expect(await subOf(old.userId)).toEqual([sub]);
        expect(await subOf(current.userId)).toEqual([]);
        expect(h.outbox).toEqual([]);
        const landed = await browser.google({ account });
        expect(landed.pathname).toBe("/app/settings/account");
        expect((await browser.session())!.user.id).toBe(current.userId);
      },
    );

    // Sixth review, L1: the same inside the takeover of a pending sign-up.
    it.each(errors)(
      "%s when Google takes over a pending sign-up: nothing is taken over, and the retry works",
      async (_what, make) => {
        const email = await h.signUpUnverified("ConflictPending", "the-pending-password");
        const [claim] = await usersWith(email);
        const before = await accountsOf(claim!.id);
        await h.db.execute(sql`delete from counters`);
        lines.length = 0;
        const browser = Object.assign(new Browser("10.62.80.1"), { auth });
        const account = workspace("Owner", email);
        await refusedCleanly(await during(browser, account, make()), browser);
        expect((await usersWith(email))[0]).toEqual(claim);
        expect(await accountsOf(claim!.id)).toEqual(before);
        // The sign-up slot it had taken is given back.
        expect((await consumeCounter(h.db, slotOf("10.62.80.1"))).count).toBe(0);
        expect((await browser.google({ account })).pathname).toBe("/app");
        expect((await usersWith(email))[0]).toMatchObject({ id: claim!.id, emailVerified: true });
        expect((await accountsOf(claim!.id)).map((a) => a.providerId)).toEqual(["google"]);
      },
    );

    it("any other failure is a failure, not a retry", async () => {
      const existing = await h.signUp("ConflictOther");
      await new Browser().google({
        account: workspace("First", existing.email, { sub: "conflict-other-1" }),
      });
      const browser = Object.assign(new Browser(), { auth });
      const back = google.choose(await browser.start(), {
        account: workspace("Second", existing.email, { sub: "conflict-other-2" }),
      });
      Object.assign(conflict, { on: true, error: new Error("disk full") });
      try {
        const res = await browser.send(back);
        expect(res.status).toBe(500);
      } finally {
        conflict.on = false;
      }
      expect(await browser.session()).toBeNull();
      expect(await subOf(existing.userId)).toEqual(["conflict-other-1"]);
    });
  });

  it("a failed notice does not stop the sign-in, and the database allows one Google identity per account", async () => {
    const existing = await h.signUp("Quiet");
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
      sendEmail: async () => {
        throw new Error("provider down");
      },
    });
    const go = (sub: string) => {
      const b = Object.assign(new Browser(), { auth });
      return b.google({ account: workspace("Quiet", existing.email, { sub }) });
    };
    expect((await go("sub-quiet-1")).pathname).toBe("/app");
    expect((await go("sub-quiet-2")).pathname).toBe("/app");
    expect(await subOf(existing.userId)).toEqual(["sub-quiet-2"]);
    const failed = lines.map((l) => JSON.parse(l) as { message: string; kind?: string });
    expect(failed.filter((l) => l.kind === "google-identity-replaced")).toHaveLength(1);
    expect(lines.join("\n")).not.toContain(existing.email);
    await expect(
      h.db.insert(schema.accounts).values({
        id: `second-${randomBytes(4).toString("hex")}`,
        accountId: "sub-quiet-3",
        providerId: "google",
        userId: existing.userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).rejects.toThrow();
  });
});

// Journey finding J8: the first password of a Google-only account is set, not reset.
describe("the emailed link for a first password", () => {
  it("says 'set a password' in the email and to the page; a real reset still says reset", async () => {
    const account = person("First Password");
    const browser = new Browser();
    await browser.google({ account });
    const session = await browser.session();
    const me = {
      userId: session!.user.id,
      email: account.email,
      organizationId: session!.session.activeOrganizationId as string,
      headers: browser.headers,
    };
    await sendSetPasswordLink(h.ctxFor(me));
    const [mail] = h.outbox.filter((m) => m.to === account.email);
    expect(mail!.subject).toBe("Set a password for your Shoko account");
    expect(mail!.text).toMatch(/You have signed in to Shoko with Google and have no password yet/);
    expect(mail!.text).not.toMatch(/keeps working/);
    // (The link's own path aside.)
    expect(mail!.text.replace(/https?:\/\/\S+/g, "")).not.toMatch(/reset|new password/i);
    const token = new URL(h.linkFor(account.email, "/reset-password")).searchParams.get("token")!;
    expect(await resetLinkSetsFirstPassword(h.auth, token)).toBe(true);
    expect(await resetLinkSetsFirstPassword(h.auth, "no-such-token")).toBe(false);
    expect(await resetLinkSetsFirstPassword(h.auth, undefined)).toBe(false);
    expect(await resetLinkSetsFirstPassword(h.auth, "x".repeat(300))).toBe(false);
    // An account with a password gets the reset wording, as before.
    const existing = await h.signUp("HasPassword");
    h.outbox.length = 0;
    await new Browser().send("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: existing.email }),
    });
    const [reset] = h.outbox.filter((m) => m.to === existing.email);
    expect(reset!.subject).toBe("Reset your Shoko password");
    const resetToken = new URL(h.linkFor(existing.email, "/reset-password")).searchParams.get(
      "token",
    )!;
    expect(await resetLinkSetsFirstPassword(h.auth, resetToken)).toBe(false);
  });
});

// Journey finding J9: a verification link that signs nobody in says so.
describe("a verification link that can no longer be used", () => {
  it("lands on sign-in with one notice whatever the reason: taken over, already used, made up", async () => {
    const email = await h.signUpUnverified("OldLink");
    const link = h.linkFor(email, "/verify-email");
    await new Browser().google({ account: workspace("Owner", email) });
    const landings: string[] = [];
    const open = async (url: string, cookie?: string) => {
      const res = await h.auth.handler(
        new Request(url, { redirect: "manual", headers: cookie ? { cookie } : {} }),
      );
      expect(res.headers.getSetCookie().join(";")).not.toContain("session_token");
      const to = new URL(res.headers.get("location")!, WEB);
      landings.push(`${to.pathname}${to.search}`);
    };
    // The taken-over account's link: in the browser that signed up, and in another one.
    await open(link, h.signUpCookies.get(email));
    await open(link);
    // A link that was used.
    const used = await h.signUpUnverified("UsedLink");
    const usedLink = h.linkFor(used, "/verify-email");
    await h.verifyEmail(used);
    await open(usedLink);
    // A made-up token.
    await open(`${WEB}/api/auth/verify-email?token=made-up&callbackURL=%2Fapp`);
    expect(new Set(landings)).toEqual(new Set(["/sign-in?notice=verification_link&next=%2Fapp"]));
    // One wording, true for each of these and for a fresh link someone altered.
    const notice = signInNotice("verification_link")!;
    expect(notice.title).toBe("That verification link did not sign you in.");
    expect(`${notice.title} ${notice.detail}`).not.toMatch(/already used|expired|another way/);
    expect(signInNotice("anything-else")).toBeNull();
    expect(signInNotice(null)).toBeNull();
    // Someone who is signed in is not sent to sign-in.
    const owner = new Browser();
    await owner.google({ account: workspace("Owner", email) });
    const res = await owner.send(link);
    expect(new URL(res.headers.get("location")!, WEB).pathname).toBe("/app");
    // Signed in and the link was altered (a return address that is not Shoko's): the
    // dashboard too, not the sign-in form.
    for (const target of ["//evil.example", "/%09/evil.example", "https://evil.example/"]) {
      const altered = await owner.send(
        `${link.split("&callbackURL=")[0]}&callbackURL=${encodeURIComponent(target)}`,
      );
      expect(altered.headers.get("location")).toBe(`${WEB}/app`);
    }
    // And a link that works still signs in and goes where it said.
    const fresh = await h.signUpUnverified("FreshLink");
    await expect(h.verifyEmail(fresh)).resolves.toContain("session_token");
  });
});

// Third review, R6, R8, R11.
describe("texts and links around an account without a password", () => {
  it("the set-password email does not claim Google to an account that has none; neither says Google keeps working", async () => {
    // A Google-only account whose identity then moved to the account of its new address:
    // the old account has neither a password nor Google.
    const old = person("Left Behind");
    const sub = `google-sub-${randomBytes(4).toString("hex")}`;
    await new Browser().google({ account: { ...old, sub } });
    const current = await h.signUp("MovedTo");
    await new Browser().google({ account: workspace("Left Behind", current.email, { sub }) });
    const [left] = await usersWith(old.email);
    // Nothing to sign in with: only the mark of the identity that left.
    expect((await accountsOf(left!.id)).map((a) => a.providerId)).toEqual(["google-moved"]);
    h.outbox.length = 0;
    await new Browser().send("/api/auth/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: old.email }),
    });
    const [mail] = h.outbox.filter((m) => m.to === old.email);
    expect(mail!.subject).toBe("Set a password for your Shoko account");
    expect(mail!.text).toMatch(/Your Shoko account has no password yet/);
    expect(mail!.text).not.toMatch(/Google/);
    // Forgot password is the way back into it, as the refusal said.
    const token = new URL(h.linkFor(old.email, "/reset-password")).searchParams.get("token")!;
    expect(await resetLinkSetsFirstPassword(h.auth, token)).toBe(true);
    const set = await new Browser().send("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "left-behind-password" }),
    });
    expect(set.status).toBe(200);
    await expect(h.signIn(old.email, "left-behind-password")).resolves.toContain("session_token");
  });

  it("'Send it again' after a wrong password on a verified Google-only account sends nothing and answers as for any address", async () => {
    const account = person("Resend");
    await new Browser().google({ account });
    h.outbox.length = 0;
    const resend = (email: string) =>
      new Browser().send("/api/auth/send-verification-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, callbackURL: "/app" }),
      });
    const answers = [];
    for (const email of [account.email, `nobody-${randomBytes(3).toString("hex")}@gmail.com`]) {
      const res = await resend(email);
      answers.push([res.status, await res.text()]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]![0]).toBe(200);
    expect(h.outbox).toEqual([]);
    expect((await usersWith(account.email))[0]!.emailVerified).toBe(true);
  });

  it("a verification link with a return address that is not Shoko's gets the notice, not a 500", async () => {
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
    });
    for (const callback of ["//evil.example", "https://evil.example/x", "/\\evil.example", "app"]) {
      const res = await auth.handler(
        new Request(
          `${WEB}/api/auth/verify-email?token=garbage&callbackURL=${encodeURIComponent(callback)}`,
          { redirect: "manual" },
        ),
      );
      expect(res.status, callback).toBe(302);
      expect(res.headers.get("location"), callback).toBe(`${WEB}/sign-in?notice=verification_link`);
    }
    const entries = lines.map((l) => JSON.parse(l) as { severity: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
  });
});

// Fourth review, F3: text Shoko would not store is refused before anything else.
describe("names and pictures that cannot be stored", () => {
  const snapshot = async () =>
    JSON.stringify(
      (
        await h.db.execute(
          sql`select (select count(*) from users) u, (select count(*) from accounts) a, (select json_agg(json_build_array(key, count) order by key) from counters where count > 0) c, (select count(*) from sign_up_proofs) p`,
        )
      ).rows,
    );

  it("email sign-up: one answer whatever the address's state, nothing counted, held, sent or logged as an error", async () => {
    const verified = await h.signUp("StateVerified");
    const pending = await h.signUpUnverified("StatePending");
    const fresh = `state-new-${randomBytes(3).toString("hex")}@example.test`;
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
      sendEmail: async (m) => void h.outbox.push(m),
    });
    await h.db.execute(sql`delete from counters`);
    h.outbox.length = 0;
    const before = await snapshot();
    const bodies: [string, Record<string, unknown>][] = [
      ["a NUL in the name", { name: "N\u0000" }],
      ["a NUL alone", { name: "\u0000" }],
      ["a line break in the name", { name: "Line\nBreak" }],
      ["a tab in the name", { name: "Tab\tbed" }],
      ["an escape character in the name", { name: "Esc\u001b[31m" }],
      ["a C1 control in the name", { name: "C1\u0085" }],
      ["a name of 81 characters", { name: "x".repeat(81) }],
      ["a name of a megabyte", { name: "x".repeat(1_000_000) }],
      ["a name that is not a string", { name: 7 }],
      ["a NUL in the picture", { name: "Ok", image: "https://x.example/\u0000.png" }],
      ["a picture that is not a web address", { name: "Ok", image: "javascript:alert(1)" }],
      [
        "a picture of 2001 characters",
        { name: "Ok", image: `https://x.example/${"a".repeat(2000)}` },
      ],
      ["a NUL in the password", { name: "Ok", password: "long-enough\u0000password" }],
      ["a NUL in the sign-up source", { name: "Ok", signupSource: "news\u0000letter" }],
      ["a NUL in a field nobody reads", { name: "Ok", anything: { nested: ["a\u0000"] } }],
    ];
    for (const [what, extra] of bodies) {
      const answers = new Set<string>();
      for (const email of [fresh, verified.email, pending]) {
        const res = await Object.assign(new Browser("10.62.70.1"), { auth }).send(
          "/api/auth/sign-up/email",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Ok", email, password: "a-long-test-password", ...extra }),
          },
        );
        answers.add(
          `${res.status} ${await res.text()} cookies=${res.headers.getSetCookie().length}`,
        );
      }
      expect([...answers], what).toEqual([
        '400 {"code":"VALIDATION_ERROR","message":"Invalid request body."} cookies=0',
      ]);
    }
    expect(await snapshot()).toBe(before);
    expect(h.outbox).toEqual([]);
    expect(await usersWith(fresh)).toEqual([]);
    const entries = lines.map((l) => JSON.parse(l) as { severity: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
    // An ordinary name still signs up, also with letters that are not ASCII.
    const ok = await new Browser().send("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Zoë 山田", email: fresh, password: "a-long-test-password" }),
    });
    expect(ok.status).toBe(200);
    expect((await usersWith(fresh))[0]!.name).toBe("Zoë 山田");
  });

  // Fifth review, N2.
  it("text that would not be stored as sent (a lone surrogate) is refused like a NUL, for every address state", async () => {
    const verified = await h.signUp("SurrogateVerified");
    const pending = await h.signUpUnverified("SurrogatePending");
    const fresh = `surrogate-${randomBytes(3).toString("hex")}@example.test`;
    await h.db.execute(sql`delete from counters`);
    const before = await snapshot();
    for (const extra of [
      { name: "Pat\ud800" },
      { name: "\udc00Pat" },
      { name: "Ok", image: "https://x.example/\ud800.png" },
      { name: "Ok", password: "long-enough\udfffpassword" },
      { name: "Ok", other: { deep: ["\ud83d"] } },
    ]) {
      const answers = new Set<string>();
      for (const email of [fresh, verified.email, pending]) {
        const res = await new Browser("10.62.71.1").send("/api/auth/sign-up/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: "a-long-test-password", ...extra }),
        });
        answers.add(
          `${res.status} ${await res.text()} cookies=${res.headers.getSetCookie().length}`,
        );
      }
      expect([...answers]).toEqual([
        '400 {"code":"VALIDATION_ERROR","message":"Invalid request body."} cookies=0',
      ]);
    }
    expect(await snapshot()).toBe(before);
    // A well-formed pair (an emoji) is a name like any other, stored as sent.
    const ok = await new Browser().send("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Pat 😀", email: fresh, password: "a-long-test-password" }),
    });
    expect(ok.status).toBe(200);
    expect((await usersWith(fresh))[0]!.name).toBe("Pat 😀");
  });

  it("an accepted sign-up answers the same bytes whatever the address: new, verified, pending, or held by another creator", async () => {
    const verified = await h.signUp("BytesVerified");
    const pending = await h.signUpUnverified("BytesPending");
    const held = person("Bytes Held");
    const answer = async (email: string, name: string) => {
      const res = await new Browser().send("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password: "a-long-test-password" }),
      });
      const headers = [...res.headers]
        .filter(([key]) => key !== "set-cookie")
        .map(([key, value]) => `${key}: ${value}`)
        .sort();
      const cookies = res.headers.getSetCookie().map((c) => c.replace(/=[^;]*/, "=<random>"));
      return JSON.stringify({ status: res.status, body: await res.text(), headers, cookies });
    };
    for (const name of ["Ordinary Name", "Zoë 山田 😀", "", "x".repeat(80)]) {
      const fresh = `bytes-${randomBytes(4).toString("hex")}@example.test`;
      const answers = [
        await answer(fresh, name),
        await answer(verified.email, name),
        await answer(pending, name),
      ];
      // Held: a Google sign-in for the address is creating its account at this moment.
      await paused({ hold: "users", signal: "counters" }, async ({ reached, release }) => {
        const viaGoogle = new Browser();
        const address = { ...held, email: `held-${randomBytes(4).toString("hex")}@gmail.com` };
        const callback = viaGoogle.send(
          google.choose(await viaGoogle.start(), { account: address }),
        );
        await reached;
        answers.push(await answer(address.email, name));
        await release();
        await callback;
      });
      expect(new Set(answers).size, name.slice(0, 20)).toBe(1);
      expect(JSON.parse(answers[0]!)).toMatchObject({ status: 200, body: '{"status":true}' });
    }
  });

  it("an organization's name and slug set through Better Auth's endpoints follow the same rule; existing longer names stay", async () => {
    const owner = await h.signUp("OrgNamer");
    const post = (path: string, body: unknown) =>
      h.auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: WEB,
            cookie: owner.headers.get("cookie")!,
          },
          body: JSON.stringify(body),
        }),
      );
    const nameOf = async () =>
      (
        await h.db
          .select()
          .from(schema.organizations)
          .where(eq(schema.organizations.id, owner.organizationId))
      )[0]!.name;
    // A name from before the rule, longer than it allows, is not touched by anything.
    const long = "L".repeat(120);
    await h.db
      .update(schema.organizations)
      .set({ name: long })
      .where(eq(schema.organizations.id, owner.organizationId));
    for (const name of [
      "x".repeat(300) + "\t\n",
      "Tab\tName",
      "Line\nBreak",
      "x".repeat(81),
      "",
      "   ",
      "Bad\ud800",
    ]) {
      const res = await post("/organization/update", {
        organizationId: owner.organizationId,
        data: { name },
      });
      expect(res.status, JSON.stringify(name).slice(0, 30)).toBe(400);
    }
    expect(
      (
        await post("/organization/update", {
          organizationId: owner.organizationId,
          data: { slug: "bad\nslug" },
        })
      ).status,
    ).toBe(400);
    expect(
      (await post("/organization/create", { name: "Ctl\u0007", slug: "ctl-org" })).status,
    ).toBe(400);
    expect(await nameOf()).toBe(long);
    const ok = await post("/organization/update", {
      organizationId: owner.organizationId,
      data: { name: "Renamed 山田" },
    });
    expect(ok.status).toBe(200);
    expect(await nameOf()).toBe("Renamed 山田");
  });

  it("the profile through Better Auth, and every other endpoint: a NUL is refused", async () => {
    const person = await h.signUp("Editor");
    const post = (path: string, body: unknown) =>
      h.auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: WEB,
            cookie: person.headers.get("cookie")!,
          },
          body: JSON.stringify(body),
        }),
      );
    for (const body of [
      { name: "N\u0000" },
      { name: "x".repeat(81) },
      { name: "Line\nBreak" },
      { image: "javascript:alert(1)" },
      { name: "Ok", image: "https://x.example/\u0000" },
    ]) {
      const res = await post("/update-user", body);
      expect(res.status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect((await usersWith(person.email))[0]!.name).toBe("Editor");
    expect((await post("/update-user", { name: "Edited" })).status).toBe(200);
    expect((await usersWith(person.email))[0]!.name).toBe("Edited");
    for (const [path, body] of [
      ["/organization/create", { name: "Org\u0000", slug: "org-nul" }],
      ["/organization/update", { data: { name: "\u0000" } }],
      ["/sign-in/email", { email: person.email, password: "x\u0000" }],
      ["/request-password-reset", { email: `a\u0000@example.test` }],
      ["/sign-in/social", { provider: "google\u0000", callbackURL: "/app" }],
    ] as const) {
      const res = await post(path, body);
      expect(res.status, path).toBe(400);
      expect(((await res.json()) as { code: string }).code, path).toBe("VALIDATION_ERROR");
    }
    const query = await h.auth.handler(
      new Request(`${WEB}/api/auth/verify-email?token=a%00b`, { redirect: "manual" }),
    );
    expect(query.status).toBe(400);
  });

  it("the name and picture Google asserts are made storable, never a reason to fail", async () => {
    const cases: [FakeGoogleAccount, string, string | null][] = [
      [person("Clean", { name: "Nul\u0000 And\tTab\n" }), "Nul AndTab", null],
      [person("Long", { name: "y".repeat(500) }), "y".repeat(80), null],
      [person("Empty", { name: "\u0000\u0001" }), "", null],
      [person("Pic", { picture: "javascript:alert(1)" }), "Pic", null],
      [person("PicNul", { picture: "https://x.example/\u0000.png" }), "PicNul", null],
      [
        person("PicOk", { picture: "https://lh3.googleusercontent.test/a/ok" }),
        "PicOk",
        "https://lh3.googleusercontent.test/a/ok",
      ],
    ];
    for (const [account, name, image] of cases) {
      const browser = new Browser();
      expect((await browser.google({ account })).pathname, account.email).toBe("/app");
      const [user] = await usersWith(account.email);
      // No name left: the address's local part, as for an email sign-up without a name.
      expect(user!.name).toBe(name || account.email.split("@")[0]);
      expect(user!.image).toBe(image);
    }
  });
});

// Journey findings K1 and K4.
describe("log lines anyone can cause", () => {
  // With a Google client the same line means a fault and keeps its level (the code checks
  // the configuration; no request can produce the line then, so that half has no test).
  it("'Provider not found' is a warning in a deployment without a Google client", async () => {
    const run = async (extraEnv: Record<string, string>, body: unknown) => {
      const base = await setupDashboardTest(extraEnv);
      const lines: string[] = [];
      const auth = createAuth({
        config: base.config,
        db: base.db,
        nextjs: false,
        logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
      });
      await auth.handler(
        new Request(`${WEB}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: WEB },
          body: JSON.stringify(body),
        }),
      );
      return lines
        .map((l) => JSON.parse(l) as { severity: string; message: string })
        .filter((l) => l.message.startsWith("Provider not found"))
        .map((l) => l.severity);
    };
    expect(await run({}, { provider: "google", callbackURL: "/app" })).toEqual(["WARN"]);
  });

  it("in production's logger settings Better Auth's 'existing email' line has the address masked", async () => {
    const existing = await h.signUp("Masked");
    const lines: string[] = [];
    vi.stubEnv("NODE_ENV", "production");
    let logger;
    try {
      // No `redact` option: what a production process gets by default.
      logger = createLogger("auth", "debug", {}, (l) => lines.push(l));
    } finally {
      vi.unstubAllEnvs();
    }
    const auth = createAuth({ config: h.config, db: h.db, nextjs: false, logger });
    await auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ name: "x", email: existing.email, password: "another-long-pass" }),
      }),
    );
    const out = lines.join("\n");
    expect(out).toContain("Sign-up attempt for existing email: [email]");
    expect(out).not.toContain(existing.email);
  });
});

// Second review, N7: a state nobody started is a refusal; a state that cannot be read is a fault.
describe("the log level of a failed state", () => {
  it("is a warning for a refusal and an error for a fault", async () => {
    const refusal = Object.assign(new Error("State mismatch"), { code: "state_mismatch" });
    expect(betterAuthLogLevel("error", "Failed to parse state", refusal)).toBe("warn");
    expect(
      betterAuthLogLevel("error", "Failed to parse state", new Error("connection refused")),
    ).toBe("error");
    expect(betterAuthLogLevel("error", "Failed to parse state")).toBe("error");
    expect(betterAuthLogLevel("error", "State not found")).toBe("warn");
    expect(betterAuthLogLevel("error", "account_not_linked")).toBe("warn");
    expect(betterAuthLogLevel("error", "Failed to validate authorization code")).toBe("error");
    expect(betterAuthLogLevel("info", "Failed to parse state", refusal)).toBe("info");

    // Through the callback: the same request, with the state table unreadable.
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
    });
    const levels = () =>
      lines
        .map((l) => JSON.parse(l) as { severity: string; message: string })
        .filter((l) => l.message === "Failed to parse state")
        .map((l) => l.severity);
    const browser = Object.assign(new Browser(), { auth });
    const back = google.choose(await browser.start(), { account: person("State Fault") });
    await Object.assign(new Browser(), { auth }).send(
      "/api/auth/callback/google?code=x&state=made-up",
    );
    expect(levels()).toEqual(["WARN"]);
    await h.db.execute(sql`ALTER TABLE verifications RENAME TO verifications_off`);
    try {
      const res = await browser.send(back);
      expect(new URL(res.headers.get("location")!, WEB).searchParams.get("error")).toBe(
        "internal_server_error",
      );
    } finally {
      await h.db.execute(sql`ALTER TABLE verifications_off RENAME TO verifications`);
    }
    expect(levels()).toEqual(["WARN", "ERROR"]);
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
        { name: "Dana <Admin>", email: "dana@gmail.com" },
        { name: "Unverified", email: "unverified@gmail.com", emailVerified: false },
      ],
    });
    const chooser = await listed.handle(new Request(authorizeUrl()));
    expect(chooser.status).toBe(200);
    const html = await chooser.text();
    expect(html).toContain("Dana &#60;Admin&#62; (dana@gmail.com)");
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
      ["dana@gmail.com", true, "Dana <Admin>"],
      ["unverified@gmail.com", false, "Unverified"],
      ["typed@gmail.com", true, "Fake Person"],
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
      fake_email: "x@gmail.com",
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
