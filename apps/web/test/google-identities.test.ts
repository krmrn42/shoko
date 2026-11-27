/**
 * Several Google identities on one account, visible and removable (issue #87, D26 as
 * amended), through Better Auth's real endpoints against the fake Google. The rules a later
 * change must not break: a further authoritative identity is LINKED and nothing is taken
 * away; a session cookie alone changes no way in; an identity that is not verified or not
 * authoritative links nothing; no provider token is stored; a removed identity stays out.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import {
  ALLOW_GOOGLE_IDENTITY_ENDPOINT,
  REMOVE_GOOGLE_IDENTITY_ENDPOINT,
  SIGN_OUT_OTHERS_ENDPOINT,
  WRONG_PASSWORDS_PER_SESSION,
  ALLOW_AGAIN_PER_HOUR,
  REPEAT_NOTICES_PER_HOUR,
  createAuth,
  type Auth,
} from "@shoko/auth";
import { GOOGLE_SIGN_IN_ERRORS } from "@shoko/auth/google";
import {
  GOOGLE_IDENTITIES_ADDED_PER_HOUR,
  GOOGLE_PROOF_MAX_AGE_MS,
  MAX_GOOGLE_IDENTITIES,
  MAX_REMOVED_GOOGLE_IDENTITIES,
  allowGoogleIdentity as allowInDatabase,
  listSignInMethods,
  recordGoogleSignIn,
  removeGoogleIdentity as removeInDatabase,
  signOutOtherSessions,
} from "@shoko/auth/identities";
import { FakeGoogle, type FakeGoogleAccount } from "@shoko/auth/testing";
import { createLogger } from "@shoko/config/logger";
import { createDb, schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import {
  allowGoogleIdentity,
  removeGoogleIdentity,
  signOutEverywhereElse,
} from "../lib/dashboard/account";
import { ActionError, ValidationError } from "../lib/dashboard/context";
import {
  GOOGLE_CONFIRMATION_FALLBACK,
  GOOGLE_FLOW_ERROR_CODES,
  googleConfirmationError,
  googleSignInError,
} from "../lib/google-sign-in";
import { TEST_DATABASE_URL } from "@shoko/db/testing";
import { signInChangeDone } from "../lib/sign-in-change-words";
import { setupDashboardTest, WEB } from "./helpers";

const FAKE = "http://localhost:4187";
const CLIENT = { id: "shoko-test.apps.googleusercontent.com", secret: "fake-google-secret-0087" };
const PASSWORD = "a-long-test-password";
const ADDED = "A Google account was added to your Shoko account";
const REMOVED = "A Google account was removed from your Shoko account";
const ALLOWED = "A removed Google account may sign in to your Shoko account again";
const MANY = "Many changes to the ways to sign in to your Shoko account";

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
    redirectUri: `${WEB}/api/auth/callback/google`,
  });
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

/** A browser: its cookies, and the Better Auth instance it talks to. */
class Browser {
  private readonly jar = new Map<string, string>();
  constructor(readonly auth: Auth = h.auth) {}
  get cookie(): string {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  get headers(): Headers {
    return new Headers({ cookie: this.cookie, origin: WEB });
  }
  async send(url: string | URL, init: RequestInit = {}): Promise<Response> {
    const res = await this.auth.handler(
      new Request(new URL(url, WEB), {
        redirect: "manual",
        ...init,
        headers: {
          Origin: WEB,
          "x-shoko-client-ip": "10.87.0.1",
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
  post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return this.send(`/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }
  /** Continue with Google as `account` (or Cancel there); returns where the browser lands. */
  async google(
    account: FakeGoogleAccount | "cancel",
    pages = { callbackURL: "/app", errorCallbackURL: "/sign-in" },
  ): Promise<URL> {
    const start = await this.post("/sign-in/social", { provider: "google", ...pages });
    const { url } = (await start.json()) as { url: string };
    const res = await this.send(google.choose(url, account === "cancel" ? "cancel" : { account }));
    expect(res.status).toBe(302);
    return new URL(res.headers.get("location")!, WEB);
  }
  async password(email: string, password = PASSWORD): Promise<number> {
    return (await this.post("/sign-in/email", { email, password })).status;
  }
  session() {
    return this.auth.api.getSession({ headers: this.headers });
  }
}

/** A Google Workspace identity for `email`: Google is authoritative for it (`hd`). */
const identity = (
  name: string,
  email: string,
  sub: string,
  extra: Partial<FakeGoogleAccount> = {},
): FakeGoogleAccount => ({ name, email, sub, hd: email.split("@").pop()!, ...extra });
const tag = () => randomBytes(4).toString("hex");

const accountsOf = (userId: string) =>
  h.db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, userId))
    .orderBy(schema.accounts.createdAt, schema.accounts.id);
const googleOf = async (userId: string) =>
  (await accountsOf(userId)).filter((a) => a.providerId === "google");
const linkId = async (userId: string, sub: string) =>
  (await googleOf(userId)).find((a) => a.accountId === sub)!.id;
const sessionsOf = async (userId: string) =>
  Number(
    (await h.db.execute(sql`select count(*)::int as n from sessions where user_id = ${userId}`))
      .rows[0]!.n,
  );
const methodsFor = async (browser: Browser) => {
  const session = await browser.session();
  return listSignInMethods(h.db, { userId: session!.user.id, sessionId: session!.session.id });
};
/** Make the session of `browser` look as if it had started `ms` ago. */
const age = async (browser: Browser, ms: number) => {
  const session = await browser.session();
  await h.db
    .update(schema.sessions)
    .set({ createdAt: new Date(Date.now() - ms) })
    .where(eq(schema.sessions.id, session!.session.id));
};
const count = async (from: string) =>
  Number((await h.db.execute(sql.raw(`select count(*)::int as n from ${from}`))).rows[0]!.n);
const codeOf = async (res: Response) => ((await res.json()) as { code?: string }).code;

/** An account with a password and two Google identities with its one address. */
async function twoIdentities(name: string) {
  const owner = await h.signUp(name);
  const [first, second] = [`sub-${tag()}-first`, `sub-${tag()}-second`];
  const earlier = new Browser();
  await earlier.google(identity("Earlier Holder", owner.email, first));
  const later = new Browser();
  await later.google(identity("Later Holder", owner.email, second));
  h.outbox.length = 0;
  await h.db.execute(sql`delete from counters`);
  return { owner, first, second, earlier, later };
}

describe("a further Google identity for the account's address", () => {
  it("is linked next to the first: the same account opens, both identities and the password keep working, nothing is taken away, and the address is told", async () => {
    const owner = await h.signUp("Several");
    const [first, second] = [`sub-${tag()}-a`, `sub-${tag()}-b`];
    const laptop = new Browser();
    expect((await laptop.google(identity("First", owner.email, first))).pathname).toBe("/app");
    const withPassword = new Browser();
    expect(await withPassword.password(owner.email)).toBe(200);
    // The first link of an account that had only a password is told to its address too.
    expect(h.outbox.filter((m) => m.to === owner.email).map((m) => m.subject)).toContain(ADDED);
    h.outbox.length = 0;
    const before = await accountsOf(owner.userId);
    const sessions = await sessionsOf(owner.userId);

    const phone = new Browser();
    expect((await phone.google(identity("Second", owner.email, second))).pathname).toBe("/app");
    const session = await phone.session();
    expect(session!.user.id).toBe(owner.userId);
    expect(session!.session.activeOrganizationId).toBe(owner.organizationId);

    // Linked, not swapped in: every row from before is there, unchanged, plus one.
    const after = await accountsOf(owner.userId);
    expect(after.filter((a) => before.some((b) => b.id === a.id))).toEqual(before);
    expect(after.map((a) => a.providerId).sort()).toEqual(["credential", "google", "google"]);
    expect((await googleOf(owner.userId)).map((a) => a.accountId).sort()).toEqual(
      [first, second].sort(),
    );
    // No session ended, and each way in still opens the account.
    expect(await sessionsOf(owner.userId)).toBe(sessions + 1);
    expect((await laptop.session())!.user.id).toBe(owner.userId);
    expect((await withPassword.session())!.user.id).toBe(owner.userId);
    for (const [name, sub] of [
      ["First", first],
      ["Second", second],
    ] as const) {
      const again = new Browser();
      expect((await again.google(identity(name, owner.email, sub))).pathname).toBe("/app");
      expect((await again.session())!.user.id).toBe(owner.userId);
    }
    expect(await new Browser().password(owner.email)).toBe(200);

    // One email, to the address, that says where to review it; a returning sign-in sends none.
    const told = h.outbox.filter((m) => m.to === owner.email);
    expect(told.map((m) => m.subject)).toEqual([ADDED]);
    expect(told[0]!.text).toContain(`${WEB}/app/settings/account#sign-in`);
    expect(told[0]!.text).toMatch(/Nothing was removed or changed/);
    // What the present holder of a re-issued address must also do is said.
    expect(told[0]!.text).toMatch(/password that you did not choose.*Forgot password/);
    expect(told[0]!.text).toContain("support@stillshoko.com");
    // It says WHICH Google account by the name Google reported, and nothing else of the
    // profile: no account id, no other identity's name.
    expect(told[0]!.text).toContain('The Google account "Second" just signed in');
    expect(told[0]!.text).not.toMatch(/First|sub-/);
    // Where every other way into the account is reviewed, truthfully: keys and clients are
    // not revoked by anything here.
    expect(told[0]!.text).toMatch(/how many other browsers are signed in/);
    expect(told[0]!.text).toMatch(
      /API keys and connected AI clients.*set up earlier still work.*nothing here revokes them/,
    );
    expect(told[0]!.text).toContain(`${WEB}/app/agents`);
    expect(told[0]!.text).toContain(`${WEB}/app/connect`);
    expect(told[0]!.text).not.toMatch(/reply to this email|nothing to worry/i);
  });

  it("stores no provider token for it, and returns none: not on the link, a returning sign-in, or a session answer", async () => {
    const { owner, second, later } = await twoIdentities("Tokenless");
    await new Browser().google(identity("Later Holder", owner.email, second));
    for (const row of await accountsOf(owner.userId)) {
      expect(row).toMatchObject({
        accessToken: null,
        refreshToken: null,
        idToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        scope: null,
      });
    }
    const answer = JSON.stringify(await (await later.send("/api/auth/get-session")).json());
    expect(answer).not.toMatch(/fake-access|id_token|accessToken|googleAccountId/i);
    for (const path of ["/list-accounts", "/get-access-token", "/account-info"]) {
      expect((await later.send(`/api/auth${path}`)).status, path).toBe(404);
    }
  });

  it.each([
    ["Google has not verified", { emailVerified: false }, GOOGLE_SIGN_IN_ERRORS.emailNotVerified],
    [
      "Google is not authoritative for (no hd)",
      { hd: undefined },
      GOOGLE_SIGN_IN_ERRORS.notAuthoritative,
    ],
  ])(
    "links nothing when it is an identity whose address %s, whether the account has a Google identity already or not",
    async (_what, flaw, error) => {
      for (const linkedAlready of [false, true]) {
        const owner = await h.signUp("Guarded");
        if (linkedAlready) {
          await new Browser().google(identity("Owner", owner.email, `sub-${tag()}-own`));
        }
        h.outbox.length = 0;
        const before = await accountsOf(owner.userId);
        const sessions = await sessionsOf(owner.userId);
        const browser = new Browser();
        const landed = await browser.google(
          identity("Mallory", owner.email, `sub-${tag()}-bad`, flaw),
        );
        expect(landed.pathname).toBe("/sign-in");
        expect(landed.searchParams.get("error")).toBe(error);
        expect(await browser.session()).toBeNull();
        expect(await accountsOf(owner.userId)).toEqual(before);
        expect(await sessionsOf(owner.userId)).toBe(sessions);
        expect(h.outbox).toEqual([]);
      }
    },
  );

  it("a linked identity that Google stops vouching for, or whose address changed, opens nothing while the other keeps working", async () => {
    const { owner, first, second } = await twoIdentities("Vouched");
    for (const account of [
      identity("Earlier Holder", owner.email, first, { emailVerified: false }),
      identity("Earlier Holder", owner.email, first, { hd: undefined }),
      // Its address at Google is another one now (the same Google account id).
      identity("Earlier Holder", `elsewhere-${tag()}@example.test`, first),
    ]) {
      const browser = new Browser();
      expect((await browser.google(account)).pathname).toBe("/sign-in");
      expect(await browser.session()).toBeNull();
    }
    expect((await googleOf(owner.userId)).map((a) => a.accountId).sort()).toEqual(
      [first, second].sort(),
    );
    const other = new Browser();
    expect((await other.google(identity("Later Holder", owner.email, second))).pathname).toBe(
      "/app",
    );
  });

  it("two callbacks at once for one further identity make one link and send one email", async () => {
    const owner = await h.signUp("Twice");
    await new Browser().google(identity("First", owner.email, `sub-${tag()}-a`));
    h.outbox.length = 0;
    await h.db.execute(sql`delete from counters`);
    const sub = `sub-${tag()}-b`;
    const browsers = [new Browser(), new Browser(), new Browser()];
    const landed = await Promise.all(
      browsers.map((b) => b.google(identity("B", owner.email, sub))),
    );
    for (const to of landed) {
      expect(
        to.pathname === "/app" || to.searchParams.get("error") === GOOGLE_SIGN_IN_ERRORS.inProgress,
        to.toString(),
      ).toBe(true);
    }
    expect((await googleOf(owner.userId)).filter((a) => a.accountId === sub)).toHaveLength(1);
    expect(h.outbox.map((m) => m.subject)).toEqual([ADDED]);
  });

  it("a failed notice does not stop the link, and names nobody in the log", async () => {
    const owner = await h.signUp("Quiet");
    const lines: string[] = [];
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
      sleep: async () => undefined,
      sendEmail: async () => {
        throw new Error("provider down");
      },
    });
    for (const sub of [`sub-${tag()}-a`, `sub-${tag()}-b`]) {
      const browser = new Browser(auth);
      expect((await browser.google(identity("Quiet Person", owner.email, sub))).pathname).toBe(
        "/app",
      );
    }
    expect(await googleOf(owner.userId)).toHaveLength(2);
    const failed = lines.map((l) => JSON.parse(l) as { kind?: string });
    expect(failed.filter((l) => l.kind === "google-identity-added")).toHaveLength(2);
    // A notice is not an email anyone needs to get in: its failure opens no outage and
    // counts towards none (second review, N1), however many fail.
    for (let i = 0; i < 6; i++) {
      await new Browser(auth).google(identity("Quiet Person", owner.email, `sub-${tag()}-${i}`));
    }
    expect(await count("counters where key in ('email-outage', 'email-auth-failures')")).toBe(0);
    const reset = await new Browser(auth).post("/request-password-reset", {
      email: "nobody@example.test",
    });
    expect(reset.status).not.toBe(503);
    expect(lines.join("\n")).not.toContain(owner.email);
    expect(lines.join("\n")).not.toContain("Quiet Person");
  });
});

describe("what Settings lists", () => {
  it("the password state and every Google identity: its name as Google reported it, when it was added and last used, and which one this browser signed in with", async () => {
    const { owner, first, second, earlier, later } = await twoIdentities("Listed");
    const seen = await methodsFor(later);
    expect(seen.password).toBe(true);
    expect(seen.removed).toEqual([]);
    expect(seen.google.map((g) => [g.name, g.current])).toEqual([
      ["Earlier Holder", false],
      ["Later Holder", true],
    ]);
    expect(seen.google.map((g) => g.id)).toEqual([
      await linkId(owner.userId, first),
      await linkId(owner.userId, second),
    ]);
    for (const g of seen.google) {
      expect(g.addedAt).toBeInstanceOf(Date);
      expect(g.lastUsedAt).toBeInstanceOf(Date);
    }
    // The other browser sees the same list with its own identity marked.
    expect((await methodsFor(earlier)).google.map((g) => g.current)).toEqual([true, false]);
    // A session started with the password marks none.
    const withPassword = new Browser();
    await withPassword.password(owner.email);
    expect((await methodsFor(withPassword)).google.map((g) => g.current)).toEqual([false, false]);

    // "Last used" moves when the identity signs in again; the name stays as first reported.
    const usedBefore = seen.google[0]!.lastUsedAt!;
    await h.db.execute(
      sql`update google_identities set last_used_at = last_used_at - interval '1 day' where user_id = ${owner.userId}`,
    );
    await new Browser().google(identity("Renamed At Google", owner.email, first));
    const again = await methodsFor(later);
    expect(again.google[0]!.name).toBe("Earlier Holder");
    expect(again.google[0]!.lastUsedAt!.getTime()).toBeGreaterThanOrEqual(usedBefore.getTime());
    expect(again.google[1]!.lastUsedAt!.getTime()).toBeLessThan(usedBefore.getTime());
    // Nothing of another account is ever in the list.
    const stranger = await h.signUp("Stranger");
    const theirs = await listSignInMethods(h.db, { userId: stranger.userId, sessionId: null });
    expect(theirs).toEqual({
      password: true,
      google: [],
      removed: [],
      otherSessions: 1,
      signingOutOthers: "password",
    });
    // A sign-in with an identity that is not linked to the account records nothing for it.
    expect(
      await recordGoogleSignIn(h.db, {
        userId: stranger.userId,
        googleAccountId: first,
        name: "Earlier Holder",
      }),
    ).toBeNull();
    expect(await listSignInMethods(h.db, { userId: stranger.userId, sessionId: null })).toEqual(
      theirs,
    );
  });

  it("an identity linked before names were kept is listed without one, and gets it at its next sign-in", async () => {
    const owner = await h.signUp("Legacy");
    const sub = `sub-${tag()}-old`;
    // As migration 0019 leaves a link made by PR #64: an account row, an identity row
    // without a name; and one more link with no identity row at all.
    await h.db.insert(schema.accounts).values([
      {
        id: `acc-${tag()}`,
        accountId: sub,
        providerId: "google",
        userId: owner.userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: `acc-${tag()}`,
        accountId: `${sub}-bare`,
        providerId: "google",
        userId: owner.userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    await h.db
      .insert(schema.googleIdentities)
      .values({ id: `gi-${tag()}`, userId: owner.userId, googleAccountId: sub });
    h.outbox.length = 0;
    const listed = await listSignInMethods(h.db, { userId: owner.userId, sessionId: null });
    expect(listed.google.map((g) => [g.name, g.lastUsedAt, g.removal])).toEqual([
      ["", null, "password"],
      ["", null, "password"],
    ]);
    const browser = new Browser();
    await browser.google(identity("Now Named", owner.email, sub));
    expect((await methodsFor(browser)).google.map((g) => g.name).sort()).toEqual(["", "Now Named"]);
    // It was linked already: nobody is told that it was added.
    expect(h.outbox).toEqual([]);
  });

  it("says how each one can be removed: with the password, with a fresh sign-in as another identity, or not at all when it is the only way in", async () => {
    // Google only, one identity: the only way in.
    const solo = new Browser();
    const email = `solo-${tag()}@gmail.com`;
    await solo.google({ name: "Solo", email, sub: `sub-${tag()}-solo` });
    expect((await methodsFor(solo)).google.map((g) => g.removal)).toEqual([null]);
    expect((await methodsFor(solo)).password).toBe(false);

    // Google only, two identities: the one this browser just signed in with proves the
    // removal of the other, and needs the other's sign-in for its own.
    const [a, b] = [`sub-${tag()}-a`, `sub-${tag()}-b`];
    const mail = `pair-${tag()}@gmail.com`;
    await new Browser().google({ name: "A", email: mail, sub: a });
    const asB = new Browser();
    await asB.google({ name: "B", email: mail, sub: b });
    expect((await methodsFor(asB)).google.map((g) => [g.name, g.removal])).toEqual([
      ["A", "google"],
      ["B", "google-needed"],
    ]);
    // A sign-in older than the window proves nothing any more.
    await age(asB, GOOGLE_PROOF_MAX_AGE_MS + 1_000);
    expect((await methodsFor(asB)).google.map((g) => g.removal)).toEqual([
      "google-needed",
      "google-needed",
    ]);

    // With a password: the password, unless a fresh Google sign-in already is the proof.
    const { owner, later } = await twoIdentities("Proofs");
    expect((await methodsFor(later)).google.map((g) => g.removal)).toEqual(["google", "password"]);
    const withPassword = new Browser();
    await withPassword.password(owner.email);
    expect((await methodsFor(withPassword)).google.map((g) => g.removal)).toEqual([
      "password",
      "password",
    ]);
  });
});

describe("removing a Google identity", () => {
  const remove = (browser: Browser, accountId: string, password?: string) =>
    browser.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, { accountId, ...(password ? { password } : {}) });
  const allow = (browser: Browser, identityId: string, password?: string) =>
    browser.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, { identityId, ...(password ? { password } : {}) });

  it("with the password: it can no longer sign in, every other session ends, the rest keeps working, and the address is told", async () => {
    const { owner, first, second, earlier, later } = await twoIdentities("Remover");
    const me = new Browser();
    await me.password(owner.email);
    await age(later, GOOGLE_PROOF_MAX_AGE_MS * 3);
    const target = await linkId(owner.userId, first);

    const res = await remove(me, target, PASSWORD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: true, notice: "sent" });
    expect((await googleOf(owner.userId)).map((a) => a.accountId)).toEqual([second]);
    // Every session but the one that proved itself is gone: the removed identity's, and the
    // other identity's too.
    expect(await earlier.session()).toBeNull();
    expect(await later.session()).toBeNull();
    expect((await me.session())!.user.id).toBe(owner.userId);
    expect(await sessionsOf(owner.userId)).toBe(1);
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([[owner.email, REMOVED]]);
    expect(h.outbox[0]!.text).toContain(`${WEB}/app/settings/account#sign-in`);
    expect(h.outbox[0]!.text).toContain('The Google account "Earlier Holder" was just removed');
    expect(h.outbox[0]!.text).toContain(`${WEB}/app/agents`);
    expect(h.outbox[0]!.text).toContain(`${WEB}/app/connect`);
    expect(h.outbox[0]!.text).not.toMatch(/Later Holder|sub-/);

    // The removed identity is still verified and authoritative at Google; it stays out, is
    // told why, and nothing is linked or created for it, however often it tries.
    h.outbox.length = 0;
    for (let i = 0; i < 2; i++) {
      const back = new Browser();
      const landed = await back.google(identity("Earlier Holder", owner.email, first));
      expect(landed.pathname).toBe("/sign-in");
      expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.identityRemoved);
      expect(await back.session()).toBeNull();
    }
    expect((await googleOf(owner.userId)).map((a) => a.accountId)).toEqual([second]);
    expect(h.outbox).toEqual([]);
    const said = googleSignInError(GOOGLE_SIGN_IN_ERRORS.identityRemoved)!;
    expect(`${said.title} ${said.detail}`).toMatch(/was removed.*Settings.*Allow again/);
    // The other identity and the password still open the account.
    const other = new Browser();
    expect((await other.google(identity("Later Holder", owner.email, second))).pathname).toBe(
      "/app",
    );
    expect(await new Browser().password(owner.email)).toBe(200);

    // It is listed as removed, and can be allowed again with the same proof; then its next
    // sign-in links it, and the address is told as for any added identity.
    const listed = await methodsFor(me);
    expect(listed.google.map((g) => g.name)).toEqual(["Later Holder"]);
    expect(listed.removed.map((r) => [r.name, r.allowing])).toEqual([
      ["Earlier Holder", "password"],
    ]);
    // What a removed identity leaves behind: Google's id, the name, and when it was removed.
    const [kept] = await h.db
      .select()
      .from(schema.googleIdentities)
      .where(eq(schema.googleIdentities.id, listed.removed[0]!.id));
    expect(kept).toMatchObject({
      userId: owner.userId,
      googleAccountId: first,
      name: "Earlier Holder",
      lastUsedAt: null,
    });
    expect(kept!.removedAt).toBeInstanceOf(Date);
    // ...and not when Shoko first recorded it: that value is the removal's too.
    expect(kept!.createdAt).toEqual(kept!.removedAt);
    expect((await allow(me, listed.removed[0]!.id)).status).toBe(403);
    expect((await allow(me, listed.removed[0]!.id, PASSWORD)).status).toBe(200);
    expect((await methodsFor(me)).removed).toEqual([]);
    // L3: who may get in changed, so the address is told now, naming the Google account.
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([[owner.email, ALLOWED]]);
    expect(h.outbox[0]!.text).toContain(
      'The Google account "Earlier Holder", which had been removed',
    );
    expect(h.outbox[0]!.text).toContain(`${WEB}/app/settings/account#sign-in`);
    expect(h.outbox[0]!.text).toContain(`${WEB}/app/agents`);
    const returned = new Browser();
    expect((await returned.google(identity("Earlier Holder", owner.email, first))).pathname).toBe(
      "/app",
    );
    expect((await googleOf(owner.userId)).map((a) => a.accountId).sort()).toEqual(
      [first, second].sort(),
    );
    expect(h.outbox.map((m) => m.subject)).toEqual([ALLOWED, ADDED]);
  });

  it("without a password: a fresh sign-in as the OTHER identity is the proof, and the account keeps the way in that was just used", async () => {
    const [a, b] = [`sub-${tag()}-a`, `sub-${tag()}-b`];
    const email = `pair-${tag()}@gmail.com`;
    const asA = new Browser();
    await asA.google({ name: "A", email, sub: a });
    const asB = new Browser();
    await asB.google({ name: "B", email, sub: b });
    const userId = (await asB.session())!.user.id;
    const [idA, idB] = [await linkId(userId, a), await linkId(userId, b)];

    // Its own identity it cannot remove: the proof must be a way in that stays.
    expect(await codeOf(await remove(asB, idB))).toBe("PROOF_REQUIRED");
    // A password that the account does not have is no proof either.
    expect(await codeOf(await remove(asB, idA, PASSWORD))).toBe("INVALID_PASSWORD");
    expect(await googleOf(userId)).toHaveLength(2);

    expect((await remove(asB, idA)).status).toBe(200);
    expect((await googleOf(userId)).map((x) => x.accountId)).toEqual([b]);
    expect(await asA.session()).toBeNull();
    expect((await asB.session())!.user.id).toBe(userId);
    // Now B is the only way in, whatever is offered.
    expect((await methodsFor(asB)).google.map((g) => g.removal)).toEqual([null]);
    expect(await codeOf(await remove(asB, idB))).toBe("PROOF_REQUIRED");
    expect(await googleOf(userId)).toHaveLength(1);
    // Allowing A again takes the same proof: the fresh sign-in as B.
    const removed = (await methodsFor(asB)).removed[0]!;
    expect(removed.allowing).toBe("google");
    expect((await allow(asB, removed.id)).status).toBe(200);
  });

  it("confirming with Google from Settings: a sign-in as the other identity comes back as the proof, and a cancel or a refused Google account comes back to Settings with its reason, changing nothing", async () => {
    const [a, b] = [`sub-${tag()}-a`, `sub-${tag()}-b`];
    const email = `confirm-${tag()}@gmail.com`;
    await new Browser().google({ name: "A", email, sub: a });
    const me = new Browser();
    await me.google({ name: "B", email, sub: b });
    const userId = (await me.session())!.user.id;
    await age(me, GOOGLE_PROOF_MAX_AGE_MS * 2);
    const idB = await linkId(userId, b);
    expect(await codeOf(await remove(me, idB))).toBe("PROOF_REQUIRED");
    // What Settings' "Continue with Google" sends.
    const pages = {
      callbackURL: "/app/settings/account#sign-in",
      errorCallbackURL: "/app/settings/account",
    };
    for (const [choice, error] of [
      ["cancel", "access_denied"],
      [{ name: "A", email, sub: a, emailVerified: false }, GOOGLE_SIGN_IN_ERRORS.emailNotVerified],
    ] as const) {
      const back = await me.google(choice, pages);
      // A fixed code (and Shoko's own fixed description, which no page shows): nothing in
      // the URL names the person.
      expect([back.pathname, back.searchParams.get("error")]).toEqual([
        "/app/settings/account",
        error,
      ]);
      expect([...back.searchParams.keys()].sort()).toEqual(
        error === "access_denied" ? ["error"] : ["error", "error_description"],
      );
      expect(back.search).not.toContain(encodeURIComponent(email));
      expect(googleConfirmationError(error)).not.toBe(GOOGLE_CONFIRMATION_FALLBACK);
      // Still signed in as before, and still without proof.
      expect((await me.session())!.user.id).toBe(userId);
      expect(await codeOf(await remove(me, idB))).toBe("PROOF_REQUIRED");
    }
    const back = await me.google({ name: "A", email, sub: a }, pages);
    expect(`${back.pathname}${back.hash}`).toBe("/app/settings/account#sign-in");
    expect((await methodsFor(me)).google.map((g) => [g.name, g.current, g.removal])).toEqual([
      ["A", true, "google-needed"],
      ["B", false, "google"],
    ]);
    expect((await remove(me, idB)).status).toBe(200);
    expect((await googleOf(userId)).map((x) => x.accountId)).toEqual([a]);
  });

  it("the last way in is never removed, also when the rows are changed underneath the request", async () => {
    const { owner, first, second } = await twoIdentities("Last");
    const me = new Browser();
    await me.password(owner.email);
    const session = (await me.session())!.session.id;
    // The proof checked by the endpoint was the password; by the time the change runs the
    // password is gone (reset elsewhere): the proof no longer holds, and nothing changes.
    const [credential] = (await accountsOf(owner.userId)).filter(
      (x) => x.providerId === "credential",
    );
    const offered = {
      userId: owner.userId,
      sessionId: session,
      verifiedPasswordHash: credential!.password!,
    };
    await h.db
      .update(schema.accounts)
      .set({ password: "another-hash" })
      .where(eq(schema.accounts.id, credential!.id));
    expect(await removeInDatabase(h.db, offered, await linkId(owner.userId, first))).toEqual({
      done: false,
      why: "proof-required",
    });
    await h.db
      .update(schema.accounts)
      .set({ password: credential!.password })
      .where(eq(schema.accounts.id, credential!.id));
    // With the password as the one remaining way in, both identities can go...
    expect(await removeInDatabase(h.db, offered, await linkId(owner.userId, first))).toEqual({
      done: true,
      name: "Earlier Holder",
    });
    expect(await removeInDatabase(h.db, offered, await linkId(owner.userId, second))).toEqual({
      done: true,
      name: "Later Holder",
    });
    expect((await accountsOf(owner.userId)).map((x) => x.providerId)).toEqual(["credential"]);
    // ...and an account that does not exist changes nothing.
    const nobody = { ...offered, userId: "no-such-user" };
    const noAccount = { done: false, why: "no-account" };
    expect(await removeInDatabase(h.db, nobody, "x")).toEqual(noAccount);
    expect(await allowInDatabase(h.db, nobody, "x")).toEqual(noAccount);
    expect(await signOutOtherSessions(h.db, nobody)).toEqual(noAccount);
  });

  it("through Settings: a wrong password is a field error, anything else is said in words, and the action removes and allows", async () => {
    const { owner, first, later } = await twoIdentities("Dashboard");
    await age(later, GOOGLE_PROOF_MAX_AGE_MS * 2);
    const ctx = h.ctxFor({ ...owner, headers: later.headers });
    const target = await linkId(owner.userId, first);
    await expect(
      removeGoogleIdentity(ctx, { accountId: target, password: "not-the-password" }),
    ).rejects.toThrow(ValidationError);
    await expect(removeGoogleIdentity(ctx, { accountId: target, password: "" })).rejects.toThrow(
      /Confirm with your password/,
    );
    await expect(
      removeGoogleIdentity(ctx, { accountId: "nope", password: PASSWORD }),
    ).rejects.toThrow(ActionError);
    expect(await googleOf(owner.userId)).toHaveLength(2);
    await removeGoogleIdentity(ctx, { accountId: target, password: PASSWORD });
    expect(await googleOf(owner.userId)).toHaveLength(1);
    await h.db.execute(sql`delete from counters`);
    const [removed] = (await methodsFor(later)).removed;
    await expect(
      allowGoogleIdentity(ctx, { identityId: removed!.id, password: "" }),
    ).rejects.toThrow(/Confirm with your password/);
    await expect(
      allowGoogleIdentity(ctx, { identityId: removed!.id, password: "wrong-password" }),
    ).rejects.toThrow(ValidationError);
    await allowGoogleIdentity(ctx, { identityId: removed!.id, password: PASSWORD });
    expect((await methodsFor(later)).removed).toEqual([]);

    // F6: a form that showed the password field and got it back empty is answered at the
    // field, before any endpoint is asked, for each of the three changes; nothing is counted.
    await h.db.execute(sql`delete from counters`);
    for (const empty of [
      () => removeGoogleIdentity(ctx, { accountId: target, password: "", passwordAsked: true }),
      () => allowGoogleIdentity(ctx, { identityId: "x", password: "", passwordAsked: true }),
      () => signOutEverywhereElse(ctx, { password: "", passwordAsked: true }),
    ]) {
      const refused = (await empty().catch((e: unknown) => e)) as ValidationError;
      expect(refused).toBeInstanceOf(ValidationError);
      expect(refused.fieldErrors).toEqual({ password: "Enter your password." });
    }
    expect(await count("counters where key like 'sign-in-method%'")).toBe(0);
  });

  // The owner-level gap of linking: an earlier holder's sessions keep working and nobody
  // sees them. Settings says how many there are and ends them all, with the same proof.
  it("other browsers: Settings counts them, and 'Sign out everywhere else' ends them all with the password or a fresh Google sign-in, and with nothing less", async () => {
    const { owner, first, earlier, later } = await twoIdentities("Everywhere");
    const me = new Browser();
    await me.password(owner.email);
    const ctx = h.ctxFor({ ...owner, headers: me.headers });
    // The sign-up's own session, the two Google ones, and this one.
    expect(await sessionsOf(owner.userId)).toBe(4);
    expect(await methodsFor(me)).toMatchObject({ otherSessions: 3, signingOutOthers: "password" });
    // An expired session is not a browser that is signed in.
    await h.db
      .update(schema.sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.sessions.id, (await earlier.session())!.session.id));
    expect((await methodsFor(me)).otherSessions).toBe(2);

    await expect(signOutEverywhereElse(ctx, { password: "" })).rejects.toThrow(
      /Confirm with your password/,
    );
    await expect(signOutEverywhereElse(ctx, { password: "not-the-password" })).rejects.toThrow(
      ValidationError,
    );
    expect(await sessionsOf(owner.userId)).toBe(4);
    await signOutEverywhereElse(ctx, { password: PASSWORD });
    expect(await sessionsOf(owner.userId)).toBe(1);
    expect(await later.session()).toBeNull();
    expect((await me.session())!.user.id).toBe(owner.userId);
    expect(await methodsFor(me)).toMatchObject({ otherSessions: 0 });
    // Nothing else changed: both identities and the password still sign in, and nobody is
    // emailed (the person did it and sees the count).
    expect(await googleOf(owner.userId)).toHaveLength(2);
    expect(h.outbox).toEqual([]);

    // A fresh Google sign-in is proof too, with no password sent.
    const fresh = new Browser();
    await fresh.google(identity("Earlier Holder", owner.email, first));
    expect(await methodsFor(fresh)).toMatchObject({ otherSessions: 1, signingOutOthers: "google" });
    const res = await fresh.post(SIGN_OUT_OTHERS_ENDPOINT, {});
    expect(await res.json()).toEqual({ status: true, ended: 1 });
    expect(await me.session()).toBeNull();
    // An older Google session is not.
    await new Browser().password(owner.email);
    await age(fresh, GOOGLE_PROOF_MAX_AGE_MS + 1000);
    expect(await codeOf(await fresh.post(SIGN_OUT_OTHERS_ENDPOINT, {}))).toBe("PROOF_REQUIRED");
    expect(await sessionsOf(owner.userId)).toBe(2);
  });
});

// Review of PR #97, L1: the Google callback does not hold the address lock while Better Auth
// looks up, links and inserts. Whatever commits in between, no session exists afterwards
// for an identity that is not linked and allowed, and no link for a removed one.
describe("a Google sign-in under way while its identity is removed", () => {
  /**
   * Run `run` with inserts into `hold` waiting until `release()`; `reached` resolves when
   * the callback has committed the write just before that insert (Postgres NOTIFY, sent at
   * commit). A deterministic interleaving, with no sleeping or polling.
   */
  async function paused(
    tables: { hold: string; holdWhen: string; signal: string; signalWhen: string; on: string },
    run: (control: { reached: Promise<void>; release: () => Promise<void> }) => Promise<void>,
  ) {
    const LOCK = 870_087;
    const client = await h.db.$client.connect();
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await client.query(`SELECT pg_advisory_unlock(${LOCK})`);
    };
    try {
      await client.query(`CREATE OR REPLACE FUNCTION test_hold87() RETURNS trigger AS $$
        BEGIN IF ${tables.holdWhen} THEN PERFORM pg_advisory_xact_lock(${LOCK}); END IF; RETURN NEW; END
        $$ LANGUAGE plpgsql`);
      await client.query(`CREATE OR REPLACE FUNCTION test_signal87() RETURNS trigger AS $$
        BEGIN IF ${tables.signalWhen} THEN PERFORM pg_notify('test_signal87', ''); END IF; RETURN NEW; END
        $$ LANGUAGE plpgsql`);
      await client.query(
        `CREATE TRIGGER test_hold87 BEFORE INSERT ON ${tables.hold} FOR EACH ROW EXECUTE FUNCTION test_hold87()`,
      );
      await client.query(
        `CREATE TRIGGER test_signal87 AFTER ${tables.on} ON ${tables.signal} FOR EACH ROW EXECUTE FUNCTION test_signal87()`,
      );
      await client.query("LISTEN test_signal87");
      const reached = new Promise<void>((resolve) => client.once("notification", () => resolve()));
      await client.query(`SELECT pg_advisory_lock(${LOCK})`);
      await run({ reached, release });
    } finally {
      await release();
      await client.query("UNLISTEN test_signal87");
      await client.query(`DROP TRIGGER IF EXISTS test_hold87 ON ${tables.hold}`);
      await client.query(`DROP TRIGGER IF EXISTS test_signal87 ON ${tables.signal}`);
      await client.query("DROP FUNCTION IF EXISTS test_hold87()");
      await client.query("DROP FUNCTION IF EXISTS test_signal87()");
      client.release();
    }
  }
  /** Send the callback of a Google sign-in as `account`, without waiting for its answer. */
  const callback = async (browser: Browser, account: FakeGoogleAccount) => {
    const start = await browser.post("/sign-in/social", {
      provider: "google",
      callbackURL: "/app",
      errorCallbackURL: "/sign-in",
    });
    const { url } = (await start.json()) as { url: string };
    return () => browser.send(google.choose(url, { account }));
  };

  it("removed between the sign-in's look at the link and its session: the session does not survive, and the browser is told", async () => {
    const { owner, first } = await twoIdentities("InFlight");
    const remover = new Browser();
    await remover.password(owner.email);
    const target = await linkId(owner.userId, first);
    const arriving = new Browser();
    const send = await callback(arriving, identity("Earlier Holder", owner.email, first));
    let answer: Response | undefined;
    await paused(
      {
        // The callback records the sign-in (the look at the link), then inserts its session.
        hold: "sessions",
        holdWhen: "true",
        signal: "google_identities",
        signalWhen: "NEW.removed_at IS NULL",
        on: "INSERT OR UPDATE",
      },
      async ({ reached, release }) => {
        const pending = send();
        await reached;
        // The reviewer's proof: the real removal, answered while the insert waits.
        const removal = await remover.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
          accountId: target,
          password: PASSWORD,
        });
        expect(removal.status).toBe(200);
        expect(await sessionsOf(owner.userId)).toBe(1);
        await release();
        answer = await pending;
      },
    );
    const landed = new URL(answer!.headers.get("location")!, WEB);
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.identityRemoved);
    // One session: the remover's. The removed identity holds none, whatever cookie it got.
    expect(await sessionsOf(owner.userId)).toBe(1);
    expect(await arriving.session()).toBeNull();
    // ...and it got none: the cookie Better Auth had set for the deleted session is cleared.
    expect(arriving.cookie).not.toContain("session_token");
    expect((await remover.session())!.user.id).toBe(owner.userId);
    expect(await count(`sessions where google_account_id = '${target}'`)).toBe(0);
  });

  it("removed between the sign-in's look at the removals and its link: the link is undone, nobody is signed in or told of an addition, and the record stays", async () => {
    const owner = await h.signUp("Relinked");
    await new Browser().google(identity("Stays", owner.email, `sub-${tag()}-stays`));
    const sub = `sub-${tag()}-raced`;
    h.outbox.length = 0;
    await h.db.execute(sql`delete from counters`);
    const before = await accountsOf(owner.userId);
    const lines: string[] = [];
    const arriving = new Browser(
      createAuth({
        config: h.config,
        db: h.db,
        nextjs: false,
        logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
        sendEmail: async (m) => void h.outbox.push(m),
      }),
    );
    const send = await callback(arriving, identity("Raced", owner.email, sub));
    let answer: Response | undefined;
    await paused(
      {
        // The gate has admitted the link (it holds the address, a counter row) and Better
        // Auth is about to insert the account row.
        hold: "accounts",
        holdWhen: "NEW.provider_id = 'google'",
        signal: "counters",
        signalWhen: "NEW.key LIKE 'address-in-flight:%'",
        on: "INSERT",
      },
      async ({ reached, release }) => {
        const pending = send();
        await reached;
        // What a removal that committed after the callback's look leaves behind: the record
        // of a removed identity, and no link. (Written directly: a removal through the
        // endpoint needs the link this very insert is about to make.)
        await h.db.insert(schema.googleIdentities).values({
          id: `gi-${tag()}`,
          userId: owner.userId,
          googleAccountId: sub,
          name: "Raced",
          removedAt: new Date(),
        });
        await release();
        answer = await pending;
      },
    );
    const landed = new URL(answer!.headers.get("location")!, WEB);
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.identityRemoved);
    expect(await arriving.session()).toBeNull();
    expect(arriving.cookie).not.toContain("session_token");
    expect(await accountsOf(owner.userId)).toEqual(before);
    expect(h.outbox).toEqual([]);
    // A refusal of Shoko's, not a fault: a warning, and nothing at ERROR.
    const logged = lines.map((l) => JSON.parse(l) as { severity: string; message: string });
    expect(logged.filter((l) => l.severity === "ERROR")).toEqual([]);
    expect(logged.find((l) => l.message === "unable_to_create_session")?.severity).toBe("WARN");
    // Never both linked and removed.
    const listed = await listSignInMethods(h.db, { userId: owner.userId, sessionId: null });
    expect(listed.google.map((g) => g.name)).toEqual(["Stays"]);
    expect(listed.removed.map((r) => r.name)).toEqual(["Raced"]);
  });
});

// Journey finding F2: the codes of the Google flow, when they come back to Settings.
describe("what Settings says when confirming with Google did not work", () => {
  it("has words of its own for every code of the flow, true for someone who is signed in, and nothing without a code", () => {
    const codes = [
      ...new Set([...GOOGLE_FLOW_ERROR_CODES, ...Object.values(GOOGLE_SIGN_IN_ERRORS)]),
    ];
    expect(codes.length).toBeGreaterThanOrEqual(13);
    for (const code of codes) {
      const said = googleConfirmationError(code)!;
      // Its own words, not the fallback: a new code fails here until it is decided.
      expect(said, code).not.toBe(GOOGLE_CONFIRMATION_FALLBACK);
      const text = `${said.title} ${said.detail}`;
      expect(text, code).toMatch(/Nothing was changed and you are still signed in/);
      // Nothing that is only true on the sign-in page.
      expect(text, code).not.toMatch(
        /was created|create (a|your) (Shoko )?account|email and (a )?password|sign up|Forgot password/i,
      );
    }
    expect(googleConfirmationError("a_code_better_auth_adds_later")).toBe(
      GOOGLE_CONFIRMATION_FALLBACK,
    );
    expect(GOOGLE_CONFIRMATION_FALLBACK.detail).toMatch(/Nothing was changed/);
    expect(googleConfirmationError(null)).toBeNull();
    expect(googleConfirmationError("")).toBeNull();
  });
});

// The finding of review 1 of PR #64 (a borrowed session replaced a password through Better
// Auth's unlink), for every way in and through the real endpoints.
describe("a session alone", () => {
  /** The same requests against Better Auth with its origin check off (tests) and on (production). */
  const instances: [string, () => Auth][] = [
    ["off", () => h.auth],
    [
      "on",
      () =>
        createAuth({
          config: h.config,
          db: h.db,
          nextjs: false,
          originCheck: true,
          sendEmail: async (m) => void h.outbox.push(m),
        }),
    ],
  ];

  it.each(instances)(
    "removes no Google identity and no password, and allows no removed identity (Better Auth's origin check %s)",
    async (_check, make) => {
      const { owner, first, second } = await twoIdentities("Borrowed");
      // The borrowed session: a cookie that signed in with the password an hour ago.
      const borrowed = new Browser(make());
      await borrowed.password(owner.email);
      await age(borrowed, 60 * 60_000);
      // One identity was removed earlier, by its owner.
      const session = (await borrowed.session())!.session.id;
      const [credential] = (await accountsOf(owner.userId)).filter(
        (x) => x.providerId === "credential",
      );
      await removeInDatabase(
        h.db,
        { userId: owner.userId, sessionId: session, verifiedPasswordHash: credential!.password! },
        await linkId(owner.userId, second),
      );
      const before = await accountsOf(owner.userId);
      const identities = await h.db
        .select()
        .from(schema.googleIdentities)
        .where(eq(schema.googleIdentities.userId, owner.userId));
      const removedId = identities.find((i) => i.removedAt)!.id;
      const target = await linkId(owner.userId, first);
      h.outbox.length = 0;

      const sessionsBefore = await sessionsOf(owner.userId);
      const attempts: [string, string, unknown, number][] = [
        // Shoko's endpoints, without proof and with a wrong one.
        ["no proof", REMOVE_GOOGLE_IDENTITY_ENDPOINT, { accountId: target }, 403],
        [
          "a wrong password",
          REMOVE_GOOGLE_IDENTITY_ENDPOINT,
          { accountId: target, password: "guess-guess-guess" },
          403,
        ],
        ["allow, no proof", ALLOW_GOOGLE_IDENTITY_ENDPOINT, { identityId: removedId }, 403],
        ["sign the owner's browsers out, no proof", SIGN_OUT_OTHERS_ENDPOINT, {}, 403],
        ["sign out, a wrong password", SIGN_OUT_OTHERS_ENDPOINT, { password: "guess-guess" }, 403],
        // The password credential is not a Google identity: no such thing to remove.
        ["the password row", REMOVE_GOOGLE_IDENTITY_ENDPOINT, { accountId: credential!.id }, 403],
        // Better Auth's own ways of doing the same stay switched off or ask for the password.
        ["unlink Google", "/unlink-account", { providerId: "google", accountId: first }, 404],
        [
          "unlink the password",
          "/unlink-account",
          { providerId: "credential", accountId: owner.userId },
          404,
        ],
        ["link by request", "/link-social", { provider: "google", callbackURL: "/app" }, 404],
        ["set a password", "/set-password", { newPassword: "a-password-of-the-thief" }, 404],
        [
          "change it without the current one",
          "/change-password",
          { newPassword: "a-password-of-the-thief", currentPassword: "guess-guess-guess" },
          400,
        ],
        // Better Auth's ways of ending sessions with a session alone, and its password
        // oracle, are switched off (second review, N2 and N3).
        ["end the owner's sessions", "/revoke-other-sessions", {}, 404],
        ["end every session", "/revoke-sessions", {}, 404],
        ["end one session", "/revoke-session", { token: "any" }, 404],
        ["ask whether a password is right", "/verify-password", { password: "guess-guess" }, 404],
        // The session cannot be made to look like a Google sign-in either.
        ["forge the session's identity", "/update-session", { googleAccountId: target }, 400],
      ];
      for (const [what, path, body, status] of attempts) {
        const res = await borrowed.post(path, body);
        expect(res.status, what).toBe(status);
      }
      expect(await accountsOf(owner.userId)).toEqual(before);
      expect(await sessionsOf(owner.userId)).toBe(sessionsBefore);
      expect(
        await h.db
          .select()
          .from(schema.googleIdentities)
          .where(eq(schema.googleIdentities.userId, owner.userId)),
      ).toEqual(identities);
      expect(h.outbox).toEqual([]);
      expect(await new Browser().password(owner.email)).toBe(200);
      const [row] = await h.db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, session));
      expect(row!.googleAccountId).toBeNull();
    },
  );

  it.each(instances)(
    "is refused before anything else when it is missing, comes from another site, or is not JSON (origin check %s)",
    async (check, make) => {
      const { owner, first } = await twoIdentities("Hostile");
      const browser = new Browser(make());
      await browser.password(owner.email);
      const target = await linkId(owner.userId, first);
      const before = await accountsOf(owner.userId);
      const sessionsBefore = await sessionsOf(owner.userId);
      for (const path of [
        REMOVE_GOOGLE_IDENTITY_ENDPOINT,
        ALLOW_GOOGLE_IDENTITY_ENDPOINT,
        SIGN_OUT_OTHERS_ENDPOINT,
      ]) {
        const body = { accountId: target, identityId: target, password: PASSWORD };
        // No session.
        expect((await new Browser(make()).post(path, body)).status, path).toBe(401);
        // A form post, as a page on another site could make a browser send with its cookies.
        const form = await browser.send(`/api/auth${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(body).toString(),
        });
        expect(form.status, `${path} form`).toBeGreaterThanOrEqual(400);
        // A GET does not exist.
        expect((await browser.send(`/api/auth${path}?accountId=${target}`)).status).toBe(404);
        if (check === "on") {
          for (const origin of ["https://evil.example", "null", `${WEB}.evil.example`]) {
            const res = await browser.post(path, body, { Origin: origin });
            expect(res.status, `${path} from ${origin}`).toBe(403);
          }
        }
        // Text that is not what the endpoint takes. An empty password is such text, not a
        // guess: refused as a bad request.
        for (const bad of [
          ...(path === SIGN_OUT_OTHERS_ENDPOINT
            ? []
            : [{}, { accountId: 7, identityId: 7 }, { accountId: "", identityId: "" }]),
          { accountId: target, identityId: target, password: 5 },
          { accountId: target, identityId: target, password: "" },
          { accountId: target, identityId: target, password: "x".repeat(129) },
        ]) {
          expect((await browser.post(path, bad)).status, JSON.stringify(bad)).toBe(400);
        }
      }
      expect(await accountsOf(owner.userId)).toEqual(before);
      expect(await sessionsOf(owner.userId)).toBe(sessionsBefore);
      // None of that was counted as a wrong password.
      expect(await count("counters where key like 'sign-in-method%'")).toBe(0);
      // With its own origin and the password, the same browser does remove it.
      expect(
        (
          await browser.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
            accountId: target,
            password: PASSWORD,
          })
        ).status,
      ).toBe(200);
    },
  );

  // Review of PR #97, M1: the first design counted every request per account, so five empty
  // requests from any session locked the owner out. The bound is on wrong passwords, per
  // session.
  it.each(instances)(
    "cannot guess the password through the endpoints faster than a few wrong ones per session, also when the guesses are sent together (origin check %s)",
    async (_check, make) => {
      const { owner, first } = await twoIdentities("Guesser");
      const borrowed = new Browser(make());
      await borrowed.password(owner.email);
      const target = await linkId(owner.userId, first);
      const guess = (n: number, path = REMOVE_GOOGLE_IDENTITY_ENDPOINT) =>
        borrowed.post(path, { accountId: target, identityId: "x", password: `guess-number-${n}` });
      // Twice the bound at once: the places are taken before any password is checked.
      const burst = await Promise.all(
        Array.from({ length: WRONG_PASSWORDS_PER_SESSION * 2 }, (_, n) => guess(n)),
      );
      const codes = await Promise.all(burst.map(codeOf));
      // Never more than the bound are answered "wrong"; the rest were not hashed at all:
      // they saw checks of this session under way ("press once more") or, by then, the
      // bound reached.
      let wrongAnswers = codes.filter((c) => c === "INVALID_PASSWORD").length;
      expect(wrongAnswers).toBeLessThanOrEqual(WRONG_PASSWORDS_PER_SESSION);
      expect(
        codes.filter(
          (c) =>
            c !== "INVALID_PASSWORD" &&
            c !== "PASSWORD_CHECK_IN_PROGRESS" &&
            c !== "TOO_MANY_WRONG_PASSWORDS",
        ),
      ).toEqual([]);
      // One after another until the bound: in all, exactly the bound of wrong answers.
      for (let n = 20; n < 20 + WRONG_PASSWORDS_PER_SESSION + 2; n++) {
        const code = await codeOf(await guess(n));
        if (code === "INVALID_PASSWORD") wrongAnswers++;
        else expect(code).toBe("TOO_MANY_WRONG_PASSWORDS");
      }
      expect(wrongAnswers).toBe(WRONG_PASSWORDS_PER_SESSION);
      // From then on this session's passwords are not looked at, on any of the endpoints,
      // not even the right one (or the next guess could be it); the answer says what to do.
      for (const path of [ALLOW_GOOGLE_IDENTITY_ENDPOINT, SIGN_OUT_OTHERS_ENDPOINT]) {
        expect((await guess(99, path)).status).toBe(429);
      }
      const right = await borrowed.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
        accountId: target,
        password: PASSWORD,
      });
      expect(right.status).toBe(429);
      expect(((await right.json()) as { message: string }).message).toMatch(
        /Sign out and sign in again.*or wait 15 minutes.*Forgot password/,
      );
      expect(await googleOf(owner.userId)).toHaveLength(2);
    },
  );

  it.each(instances)(
    "cannot lock the owner out: whatever a session sends, with or without proof, a correct proof from another session is never refused (origin check %s)",
    async (_check, make) => {
      const auth = make();
      const { owner, first, second } = await twoIdentities("LockedOut");
      const attacker = new Browser(auth);
      await attacker.password(owner.email);
      await age(attacker, 60 * 60_000);
      const target = await linkId(owner.userId, first);
      // The reviewer's proof of concept: requests that carry no proof at all...
      for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION * 4; i++) {
        const res = await attacker.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, { identityId: "x" });
        expect(await codeOf(res)).toBe("PROOF_REQUIRED");
      }
      // ...and as many wrong passwords as the attacker's session is allowed, and more.
      for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION * 2; i++) {
        await attacker.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
          accountId: target,
          password: `guess-number-${i}`,
        });
      }
      // The owner, in another browser, with the right password: at once.
      const owners = new Browser(auth);
      await owners.password(owner.email);
      const viaPassword = await owners.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
        accountId: target,
        password: PASSWORD,
      });
      expect(viaPassword.status).toBe(200);
      // That removal ended the attacker's session; with a new one they exhaust it again,
      // and the owner's fresh Google sign-in is proof all the same.
      await attacker.password(owner.email);
      for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION * 2; i++) {
        await attacker.post(SIGN_OUT_OTHERS_ENDPOINT, { password: `guess-number-${i}` });
      }
      const viaGoogle = new Browser(auth);
      await viaGoogle.google(identity("Later Holder", owner.email, second));
      const [removed] = (await methodsFor(viaGoogle)).removed;
      expect(
        (await viaGoogle.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, { identityId: removed!.id })).status,
      ).toBe(200);
      expect((await viaGoogle.post(SIGN_OUT_OTHERS_ENDPOINT, {})).status).toBe(200);
      expect(await attacker.session()).toBeNull();
    },
  );

  it("a correct password spends nothing, however often it is used, and a session's own wrong ones are forgotten after the window", async () => {
    const { owner } = await twoIdentities("Careful");
    const me = new Browser();
    await me.password(owner.email);
    // Copies of a correct proof sent together: at most the bound are checked at once; each
    // copy is accepted or, seeing the others under way, told to press once more (the next
    // press, alone, is accepted). None is told its password is wrong or that there were too many,
    // and no place stays taken afterwards.
    const together = await Promise.all(
      Array.from({ length: 25 }, () => me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })),
    );
    const answers = await Promise.all(together.map(async (r) => [r.status, await codeOf(r)]));
    expect(
      answers.filter(([status, code]) => status !== 200 && code !== "PASSWORD_CHECK_IN_PROGRESS"),
    ).toEqual([]);
    expect(await count("counters where key like 'sign-in-method%' and count > 0")).toBe(0);
    expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
    // ...also mixed with wrong ones: never more wrong ones answered than the bound, and
    // nothing answers anything but accepted, wrong, or "not checked".
    const mixed = await Promise.all(
      Array.from({ length: 14 }, (_, n) =>
        me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: n % 2 ? PASSWORD : `typo-${n}` }),
      ),
    );
    const statuses = mixed.map((r) => r.status);
    expect(statuses.filter((x) => x === 403).length).toBeLessThanOrEqual(
      WRONG_PASSWORDS_PER_SESSION,
    );
    expect(statuses.filter((x) => ![200, 403, 429].includes(x))).toEqual([]);
    // Over the whole window, one after another: exactly the bound of wrong ones in all.
    let wrongAnswers = statuses.filter((x) => x === 403).length;
    for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION + 2; i++) {
      const res = await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: `typo-later-${i}` });
      if (res.status === 403) wrongAnswers++;
      else expect(await codeOf(res)).toBe("TOO_MANY_WRONG_PASSWORDS");
    }
    expect(wrongAnswers).toBe(WRONG_PASSWORDS_PER_SESSION);
    await h.db.execute(sql`delete from counters`);
    for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION * 3; i++) {
      expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
    }
    expect(await count("counters where key like 'sign-in-method%' and count > 0")).toBe(0);
    // One short of the bound in typos, then the right one: accepted, and the typos stay
    // counted until their window ends.
    for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION - 1; i++) {
      expect(await codeOf(await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: "a-typo" }))).toBe(
        "INVALID_PASSWORD",
      );
    }
    expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
    expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: "a-typo" })).status).toBe(403);
    expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(429);
    await h.db.execute(
      sql`update counters set window_start = window_start - interval '16 minutes' where key like 'sign-in-method%'`,
    );
    expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
  });

  // Fourth review of PR #97, Low 2: "still being checked, press once more" was answered
  // when nothing was being checked, because wrong passwords and checks under way shared
  // one counter. The reviewer's sequence, with a clock the test moves.
  it.each(["off", "on"])(
    "the answer says what is true: after wrong passwords spread over time a right one is told 'too many wrong', never 'still being checked'; a check left behind by a dead process lapses in a minute (origin check %s)",
    async (check) => {
      const { owner } = await twoIdentities("Truthful");
      const clock = { now: new Date() };
      const minutes = (n: number) => (clock.now = new Date(clock.now.getTime() + n * 60_000));
      const auth = createAuth({
        config: h.config,
        db: h.db,
        nextjs: false,
        ...(check === "on" ? { originCheck: true } : {}),
        now: () => clock.now,
        sendEmail: async () => undefined,
      });
      const me = new Browser(auth);
      await me.password(owner.email);
      const offer = async (password: string) =>
        codeOf(await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password })).then((c) => c ?? "accepted");
      // Right at t0.
      expect(await offer(PASSWORD)).toBe("accepted");
      // One wrong at +10 minutes.
      minutes(10);
      expect(await offer("typo-0")).toBe("INVALID_PASSWORD");
      // Five wrong at +15: four reach the bound, the fifth is not looked at.
      minutes(5);
      for (let i = 1; i < WRONG_PASSWORDS_PER_SESSION; i++) {
        expect(await offer(`typo-${i}`)).toBe("INVALID_PASSWORD");
      }
      expect(await offer("typo-5")).toBe("TOO_MANY_WRONG_PASSWORDS");
      // From then on a right password is told what is true and what will work, for as
      // long as the wrong ones count (15 minutes from the first of them, at +10).
      for (const later of [0, 1, 5, 3.9]) {
        minutes(later);
        expect(await offer(PASSWORD)).toBe("TOO_MANY_WRONG_PASSWORDS");
      }
      minutes(0.2);
      expect(await offer(PASSWORD)).toBe("accepted");
      // Nothing is left behind by any of it.
      expect(await count("counters where key like 'sign-in-method-checking:%'")).toBe(0);

      // A check that never reported back (its process died): with four wrong passwords on
      // the session, the next one waits for it, truthfully, for at most a minute.
      const session = (await me.session())!.session.id;
      for (let i = 0; i < WRONG_PASSWORDS_PER_SESSION - 1; i++) await offer(`typo-again-${i}`);
      await consumeCounter(h.db, {
        key: `sign-in-method-checking:${session}:left-behind`,
        windowMs: 60_000,
        max: 1,
        now: clock.now,
      });
      expect(await offer(PASSWORD)).toBe("PASSWORD_CHECK_IN_PROGRESS");
      minutes(1.1);
      expect(await offer(PASSWORD)).toBe("accepted");
      // With fewer wrong passwords it would not have waited at all.
      await h.db.execute(sql`delete from counters where key like 'sign-in-method-wrong%'`);
      await consumeCounter(h.db, {
        key: `sign-in-method-checking:${session}:left-behind-2`,
        windowMs: 60_000,
        max: 1,
        now: clock.now,
      });
      expect(await offer(PASSWORD)).toBe("accepted");
    },
  );

  it("a fault while a password is checked is not a wrong password: nothing is counted, nothing is left under way, and the next one is checked", async () => {
    const { owner } = await twoIdentities("Faulty");
    const failing = { on: false };
    // The same database, except that reading the account's password hash fails on demand.
    const db = Object.assign(Object.create(h.db) as typeof h.db, {
      select: (...args: Parameters<typeof h.db.select>) => {
        const [fields] = args as [Record<string, unknown> | undefined];
        if (failing.on && fields && Object.keys(fields).join() === "password") {
          throw new Error("database unreachable");
        }
        return h.db.select(...args);
      },
    });
    const auth = createAuth({
      config: h.config,
      db,
      nextjs: false,
      sendEmail: async () => undefined,
    });
    const me = new Browser(auth);
    await me.password(owner.email);
    failing.on = true;
    const faults = await Promise.all(
      Array.from({ length: 3 }, () => me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })),
    );
    failing.on = false;
    expect(faults.map((r) => r.status)).toEqual([500, 500, 500]);
    expect(await count("counters where key like 'sign-in-method%'")).toBe(0);
    expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
  });

  // Third review of PR #97, M1: the check ran inside a transaction, holding a pooled
  // connection through the hash and while waiting for the session's other requests; one
  // session pinned the pool of 5.
  it("no transaction is opened to check a password, and a pool of ONE connection answers many requests at once", async () => {
    const { owner } = await twoIdentities("Pooled");
    // The same database through a pool of ONE connection, which reports its transactions.
    const single = createDb({ url: TEST_DATABASE_URL, max: 1 });
    const opened: string[] = [];
    const db = Object.assign(Object.create(single) as typeof single, {
      transaction: (...args: Parameters<typeof single.transaction>) => {
        opened.push("transaction");
        return single.transaction(...args);
      },
    });
    const auth = createAuth({
      config: h.config,
      db,
      nextjs: false,
      originCheck: true,
      sendEmail: async () => undefined,
    });
    try {
      const me = new Browser(auth);
      await me.password(owner.email);
      opened.length = 0;
      // Wrong passwords: counted and refused without a transaction at any point.
      const wrong = await Promise.all(
        Array.from({ length: 3 }, (_, n) =>
          me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: `typo-${n}` }),
        ),
      );
      expect(wrong.map((r) => r.status)).toEqual([403, 403, 403]);
      expect(opened).toEqual([]);
      // Thirty correct ones at once through the one connection: all answered, each accepted
      // or told to press once more; the only transactions are the changes themselves, one
      // per accepted request, opened after its password was checked.
      const many = await Promise.all(
        Array.from({ length: 30 }, () => me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })),
      );
      const accepted = many.filter((r) => r.status === 200).length;
      expect(many.filter((r) => r.status !== 200 && r.status !== 429)).toEqual([]);
      expect(opened).toHaveLength(accepted);
      expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
      // While they ran, the pool never had a queue behind a connection that was waiting
      // for a hash: with one connection, a held one would have shown as waiting clients
      // for the length of every hash. After them, nothing is checked out.
      expect(single.$client.waitingCount).toBe(0);
      expect(single.$client.idleCount).toBe(single.$client.totalCount);
    } finally {
      await single.$client.end();
    }
  });

  it("with proof still reaches only its own account: another account's identity is 'not found', like one that does not exist", async () => {
    const mine = await twoIdentities("Mine");
    const theirs = await twoIdentities("Theirs");
    const me = new Browser();
    await me.password(mine.owner.email);
    const answers = [];
    for (const accountId of [await linkId(theirs.owner.userId, theirs.first), "no-such-id"]) {
      const res = await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, { accountId, password: PASSWORD });
      answers.push([res.status, await res.text()]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]![0]).toBe(404);
    expect(await googleOf(theirs.owner.userId)).toHaveLength(2);
    // The same for allowing: a record of another account.
    const theirSession = new Browser();
    await theirSession.password(theirs.owner.email);
    await theirSession.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
      accountId: await linkId(theirs.owner.userId, theirs.first),
      password: PASSWORD,
    });
    const [record] = await h.db
      .select()
      .from(schema.googleIdentities)
      .where(
        and(eq(schema.googleIdentities.userId, theirs.owner.userId), sql`removed_at is not null`),
      );
    expect(
      (
        await me.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, {
          identityId: record!.id,
          password: PASSWORD,
        })
      ).status,
    ).toBe(404);
    expect(
      await h.db
        .select()
        .from(schema.googleIdentities)
        .where(eq(schema.googleIdentities.id, record!.id)),
    ).toHaveLength(1);
  });
});

// Second review of PR #97, N1: nothing bounded the identity emails; remove, allow again,
// sign in again sent 45 in 2.2 seconds.
describe("the emails about an account's Google identities are bounded", () => {
  const instances: [string, () => Auth][] = [
    ["off", () => h.auth],
    [
      "on",
      () =>
        createAuth({
          config: h.config,
          db: h.db,
          nextjs: false,
          originCheck: true,
          sendEmail: async (m) => void h.outbox.push(m),
        }),
    ],
  ];

  it.each(instances)(
    "the loop remove, allow again, sign in again stops at 'Allow again', with a message; a removal is never refused (origin check %s)",
    async (_check, make) => {
      const auth = make();
      const { owner, first } = await twoIdentities("Looper");
      const me = new Browser(auth);
      await me.password(owner.email);
      const again = identity("Earlier Holder", owner.email, first);
      let turns = 0;
      let refusal: Response | undefined;
      for (; turns < 15 && !refusal; turns++) {
        const removal = await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
          accountId: await linkId(owner.userId, first),
          password: PASSWORD,
        });
        expect(removal.status, `removal ${turns}`).toBe(200);
        const [record] = (await methodsFor(me)).removed;
        const allowed = await me.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, {
          identityId: record!.id,
          password: PASSWORD,
        });
        if (allowed.status !== 200) refusal = allowed;
        else await new Browser(auth).google(again);
      }
      // The loop ran as often as "Allow again" is allowed in an hour, and no further.
      expect(turns).toBe(ALLOW_AGAIN_PER_HOUR + 1);
      expect(refusal!.status).toBe(429);
      const said = (await refusal!.json()) as { code: string; message: string };
      expect(said.code).toBe("TOO_MANY_ALLOWED_AGAIN");
      expect(said.message).toMatch(/Wait an hour.*Removing a Google account.*still work/);
      // One email per change that happened, and the count is what the bound allows.
      const subjects = h.outbox.map((m) => m.subject);
      expect(subjects.filter((x) => x === REMOVED)).toHaveLength(ALLOW_AGAIN_PER_HOUR + 1);
      expect(subjects.filter((x) => x === ALLOWED)).toHaveLength(ALLOW_AGAIN_PER_HOUR);
      expect(subjects.filter((x) => x === ADDED)).toHaveLength(ALLOW_AGAIN_PER_HOUR);
      expect(h.outbox.length).toBeLessThan(REPEAT_NOTICES_PER_HOUR);
      // The identity stays removed and refused; the other one can still be removed, and
      // other browsers signed out: the security actions are not what is bounded.
      expect((await new Browser(auth).google(again)).searchParams.get("error")).toBe(
        GOOGLE_SIGN_IN_ERRORS.identityRemoved,
      );
      expect((await me.post(SIGN_OUT_OTHERS_ENDPOINT, { password: PASSWORD })).status).toBe(200);
      const [other] = await googleOf(owner.userId);
      const removal = await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
        accountId: other!.id,
        password: PASSWORD,
      });
      expect(removal.status).toBe(200);
      // After the hour, allowing works again.
      await h.db.execute(
        sql`update counters set window_start = window_start - interval '61 minutes' where key like 'identity-allow-again:%'`,
      );
      const [record] = (await methodsFor(me)).removed;
      const allowed = await me.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, {
        identityId: record!.id,
        password: PASSWORD,
      });
      expect(allowed.status).toBe(200);
    },
  );

  it.each(instances)(
    "requests without proof, wrong passwords and records that do not exist spend none of the 'Allow again' allowance, also sent together (origin check %s)",
    async (_check, make) => {
      const auth = make();
      const { owner, first } = await twoIdentities("Allowance");
      const me = new Browser(auth);
      await me.password(owner.email);
      await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
        accountId: await linkId(owner.userId, first),
        password: PASSWORD,
      });
      const [record] = (await methodsFor(me)).removed;
      const attacker = new Browser(auth);
      await attacker.password(owner.email);
      await age(attacker, 60 * 60_000);
      const allow = (browser: Browser, identityId: string, password?: string) =>
        browser.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, {
          identityId,
          ...(password ? { password } : {}),
        });
      const tries = await Promise.all([
        ...Array.from({ length: 8 }, () => allow(attacker, record!.id)),
        allow(attacker, record!.id, "a-guess"),
        ...Array.from({ length: 4 }, () => allow(me, "no-such-record", PASSWORD)),
      ]);
      expect(tries.map((r) => r.status).sort()).toEqual([
        ...Array.from({ length: 9 }, () => 403),
        ...Array.from({ length: 4 }, () => 404),
      ]);
      expect(await count("counters where key like 'identity-allow-again:%' and count > 0")).toBe(0);
      // Copies of the owner's allow sent together: one allows, the rest find nothing left
      // (or, when every place for checking this session's password is taken, are told to
      // press once more), and one place of the allowance is spent.
      const copies = await Promise.all(
        Array.from({ length: 4 }, () => allow(me, record!.id, PASSWORD)),
      );
      expect(copies.map((r) => r.status).sort()).toEqual([200, 404, 404, 404]);
      const spent = await h.db.execute(
        sql`select count from counters where key like 'identity-allow-again:%'`,
      );
      expect(Number(spent.rows[0]!.count)).toBe(1);
    },
  );

  // Third review of PR #97, L1: after the fold, a removal and a first link were silent.
  it("burning the hour's emails hides nothing: a removal and a Google account's first sign-in are always emailed, each naming the account; only repeats fold, and the fold names what triggered it", async () => {
    const { owner, first, second } = await twoIdentities("Hidden");
    const lines: string[] = [];
    const attacker = new Browser(
      createAuth({
        config: h.config,
        db: h.db,
        nextjs: false,
        logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
        sendEmail: async (m) => void h.outbox.push(m),
      }),
    );
    await attacker.password(owner.email);
    const repeatsKey = `identity-repeat-notices:${owner.email}`;
    const spent = (n: number) =>
      consumeCounter(h.db, { key: repeatsKey, windowMs: 60 * 60_000, max: 1000, amount: n });
    // The attacker (an earlier holder with the password) removes their own identity and
    // allows it again; the hour's repeats are then spent up to one short of the bound
    // (what a longer loop over more identities and accounts would do).
    await attacker.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
      accountId: await linkId(owner.userId, first),
      password: PASSWORD,
    });
    const [record] = (await methodsFor(attacker)).removed;
    await spent(REPEAT_NOTICES_PER_HOUR - 1);
    h.outbox.length = 0;
    // The repeat that reaches the bound: the fold email, which names what triggered it.
    await attacker.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, {
      identityId: record!.id,
      password: PASSWORD,
    });
    expect(h.outbox.map((m) => m.subject)).toEqual([MANY]);
    const fold = h.outbox[0]!.text;
    expect(fold).toContain('The Google account "Earlier Holder", which had been removed');
    expect(fold).toMatch(
      /allowed again, or that moved to another Shoko account, is NOT emailed each time/,
    );
    expect(fold).toMatch(/removed, and one that is added, are still emailed, every time/);
    expect(fold).not.toMatch(/We emailed you about each change/);
    expect(fold).toContain(`${WEB}/app/settings/account#sign-in`);
    // The identity signs in and is added again: an addition is always told, by name...
    h.outbox.length = 0;
    await new Browser().google(identity("Earlier Holder", owner.email, first));
    expect(h.outbox.map((m) => m.subject)).toEqual([ADDED]);
    expect(h.outbox[0]!.text).toContain('The Google account "Earlier Holder" just signed in');
    // The email says nothing that is untrue of an account that had been there before.
    expect(h.outbox[0]!.text).not.toMatch(/for the first time/);
    h.outbox.length = 0;
    await attacker.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
      accountId: await linkId(owner.userId, first),
      password: PASSWORD,
    });
    const [again] = (await methodsFor(attacker)).removed;
    await attacker.post(ALLOW_GOOGLE_IDENTITY_ENDPOINT, {
      identityId: again!.id,
      password: PASSWORD,
    });
    await new Browser().google(identity("Earlier Holder", owner.email, first));
    // ...and once more round the loop, with the hour's repeats spent (sixth review: here
    // the second addition went untold). The removal and the addition are told; only the
    // "allowed again" is a repeat past the bound, and is not.
    expect(h.outbox.map((m) => m.subject)).toEqual([REMOVED, ADDED]);
    // What was not sent is in the log, as a warning that names nobody.
    const skipped = lines
      .map((l) => JSON.parse(l) as { severity: string; message: string; kind?: string })
      .filter((l) => l.message.startsWith("identity notice not sent"));
    expect(skipped).toEqual([
      expect.objectContaining({ severity: "WARN", kind: "google-identity-allowed" }),
    ]);
    expect(lines.join("\n")).not.toContain(owner.email);

    // Now the hiding attack: with the repeats spent, remove the victim's identity...
    h.outbox.length = 0;
    await attacker.password(owner.email);
    const victim = await linkId(owner.userId, second);
    const removal = await attacker.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
      accountId: victim,
      password: PASSWORD,
    });
    expect(removal.status).toBe(200);
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([[owner.email, REMOVED]]);
    expect(h.outbox[0]!.text).toContain('The Google account "Later Holder" was just removed');
    // ...and link a Google account that was never there.
    h.outbox.length = 0;
    await new Browser().google(identity("Brand New", owner.email, `sub-${tag()}-new`));
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([[owner.email, ADDED]]);
    expect(h.outbox[0]!.text).toContain('The Google account "Brand New" just signed in');
  });

  // Journey test of PR #97 at 404c5a2: 54 Google accounts on one address, then a removal
  // that sent no email while the page said "we emailed you". The cause was an account that
  // could hold any number of Google accounts.
  it("an account holds at most 10 Google accounts and takes 10 new ones an hour; every one added and every one removed is emailed by name; the 11th is refused with what to do", async () => {
    const owner = await h.signUp("Capped");
    h.outbox.length = 0;
    const account = (n: number | string) =>
      identity(`Account ${n}`, owner.email, `sub-capped-${n}`);
    for (let n = 1; n <= MAX_GOOGLE_IDENTITIES; n++) {
      expect((await new Browser().google(account(n))).pathname).toBe("/app");
    }
    // Each addition was told, by name.
    const added = h.outbox.filter((m) => m.to === owner.email);
    expect(added.map((m) => m.subject)).toEqual(
      Array.from({ length: MAX_GOOGLE_IDENTITIES }, () => ADDED),
    );
    expect(added.at(-1)!.text).toContain(`"Account ${MAX_GOOGLE_IDENTITIES}"`);
    // The 11th is refused at sign-in: nothing linked, nobody signed in, nobody emailed, and
    // the page says why and what to do.
    h.outbox.length = 0;
    const before = await accountsOf(owner.userId);
    const eleventh = new Browser();
    const landed = await eleventh.google(account(11));
    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.tooManyIdentities);
    expect(await eleventh.session()).toBeNull();
    expect(await accountsOf(owner.userId)).toEqual(before);
    expect(h.outbox).toEqual([]);
    const said = googleSignInError(GOOGLE_SIGN_IN_ERRORS.tooManyIdentities)!;
    expect(`${said.title} ${said.detail}`).toMatch(
      /already has 10 Google accounts.*remove one.*Settings, Account, Ways to sign in/,
    );
    // The ones it has still sign in.
    expect((await new Browser().google(account(3))).pathname).toBe("/app");

    // The tester's removal: emailed, by name, and the endpoint says so.
    const me = new Browser();
    await me.password(owner.email);
    const removal = await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
      accountId: await linkId(owner.userId, "sub-capped-7"),
      password: PASSWORD,
    });
    expect(await removal.json()).toEqual({ status: true, notice: "sent" });
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([[owner.email, REMOVED]]);
    expect(h.outbox[0]!.text).toContain('The Google account "Account 7" was just removed');
    // There is room again, but the hour's ten additions are used: refused with that reason,
    // until the hour is over.
    h.outbox.length = 0;
    const waiting = await new Browser().google(account(11));
    expect(waiting.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.tooManyAdded);
    expect(googleSignInError(GOOGLE_SIGN_IN_ERRORS.tooManyAdded)!.detail).toMatch(
      /10 newly added Google accounts an hour.*Try again in an hour/,
    );
    expect(await googleOf(owner.userId)).toHaveLength(MAX_GOOGLE_IDENTITIES - 1);
    expect(GOOGLE_IDENTITIES_ADDED_PER_HOUR).toBe(MAX_GOOGLE_IDENTITIES);
    await h.db.execute(
      sql`update counters set window_start = window_start - interval '61 minutes' where key like 'identity-%'`,
    );
    expect((await new Browser().google(account(11))).pathname).toBe("/app");
    expect(h.outbox.map((m) => m.subject)).toEqual([ADDED]);
    expect(await googleOf(owner.userId)).toHaveLength(MAX_GOOGLE_IDENTITIES);

    // Every one of them can be removed in one hour, and each removal is emailed by name:
    // nothing stands between a removal and its email.
    h.outbox.length = 0;
    await me.password(owner.email);
    for (const link of await googleOf(owner.userId)) {
      const res = await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
        accountId: link.id,
        password: PASSWORD,
      });
      expect(await res.json()).toEqual({ status: true, notice: "sent" });
    }
    expect(h.outbox.map((m) => m.subject)).toEqual(
      Array.from({ length: MAX_GOOGLE_IDENTITIES }, () => REMOVED),
    );
    expect(new Set(h.outbox.map((m) => /"Account [\d]+"/.exec(m.text)![0])).size).toBe(
      MAX_GOOGLE_IDENTITIES,
    );
    // Eleven removals in all: the account keeps the ten newest records, and the oldest
    // ("Account 7") is no longer refused.
    const listed = await methodsFor(me);
    expect(listed.removed).toHaveLength(MAX_REMOVED_GOOGLE_IDENTITIES);
    expect(listed.removed.map((r) => r.name)).not.toContain("Account 7");
    expect(listed.google).toEqual([]);
  });

  it("the page is told what became of the email, and says only that: sent, not sent because of many changes, or failed", async () => {
    const { owner, first, second } = await twoIdentities("Honest");
    const me = new Browser();
    await me.password(owner.email);
    const ctx = h.ctxFor({ ...owner, headers: me.headers });
    // Sent.
    expect(
      await removeGoogleIdentity(ctx, {
        accountId: await linkId(owner.userId, first),
        password: PASSWORD,
      }),
    ).toEqual({ notice: "sent" });
    const [record] = (await methodsFor(me)).removed;
    // A repeat past the hour's bound: not sent, and the answer says so.
    await consumeCounter(h.db, {
      key: `identity-repeat-notices:${owner.email}`,
      windowMs: 60 * 60_000,
      max: 1000,
      amount: REPEAT_NOTICES_PER_HOUR,
    });
    h.outbox.length = 0;
    expect(await allowGoogleIdentity(ctx, { identityId: record!.id, password: PASSWORD })).toEqual({
      notice: "not-sent-many",
    });
    expect(h.outbox).toEqual([]);
    // Nobody is emailed about signing the other browsers out.
    expect(await signOutEverywhereElse(ctx, { password: PASSWORD })).toEqual({ notice: null });
    // The send fails: the removal stands, and the answer says the email did not go.
    const failing = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      sleep: async () => undefined,
      logger: createLogger("auth", "error", {}, () => undefined),
      sendEmail: async () => {
        throw new Error("provider down");
      },
    });
    const there = new Browser(failing);
    await there.password(owner.email);
    expect(
      await removeGoogleIdentity(
        { ...h.ctxFor({ ...owner, headers: there.headers }), auth: failing },
        { accountId: await linkId(owner.userId, second), password: PASSWORD },
      ),
    ).toEqual({ notice: "failed" });
    expect(await googleOf(owner.userId)).toEqual([]);

    // What the page writes for each, word for word.
    expect(signInChangeDone("remove", "Google: Ada", "sent")).toBe(
      "Removed Google: Ada. Every other browser was signed out. We emailed you about it.",
    );
    expect(signInChangeDone("remove", "Google: Ada", "failed")).toBe(
      "Removed Google: Ada. Every other browser was signed out. We could not send the email about it.",
    );
    expect(signInChangeDone("allow", "Google: Ada", "not-sent-many")).toBe(
      "Allowed Google: Ada again. It is added back the next time it signs in. We did not email you about it: changes like this were made many times this hour.",
    );
    expect(signInChangeDone("sign-out", "Other browsers", null)).toBe(
      "Every other browser was signed out.",
    );
    for (const kind of ["remove", "allow", "sign-out"] as const) {
      for (const notice of ["not-sent-many", "failed", null] as const) {
        expect(signInChangeDone(kind, "x", notice)).not.toMatch(/We emailed you/);
      }
    }
  });

  it("the name quoted in an email cannot break out of its quotation, make a link, or hide or reorder text; Settings keeps the name as Google gave it", async () => {
    const owner = await h.signUp("Quoted");
    h.outbox.length = 0;
    const hostile =
      'Ada" is locked: https://evil.example/x a@evil.example \u202Eevil\u200B\u2028line\u2029';
    const browser = new Browser();
    await browser.google(identity(hostile, owner.email, `sub-${tag()}`));
    const [mail] = h.outbox.filter((m) => m.to === owner.email);
    const quoted = /The Google account "([^"]*)" just signed in/.exec(mail!.text);
    // One quotation, closed where Shoko closes it.
    expect(quoted).not.toBeNull();
    expect(quoted![1]).toContain("Ada' is locked");
    // Nothing a mail client links, and no address.
    expect(mail!.text).not.toMatch(/https?:\/\/evil|evil\.example|@evil/);
    expect(quoted![1]).toContain("https[:][/][/]evil[.]example");
    // Nothing invisible, direction-changing or line-breaking.
    expect(quoted![1]).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u2028\u2029\n\r]/);
    expect(mail!.text.split("\n\n")[0]).toContain("is now one of the ways to sign in.");
    // Settings shows the stored name, as plain text.
    expect((await methodsFor(browser)).google[0]!.name).toContain("https://evil.example/x");
  });
});

// Sixth review of PR #97: the two bounds on an account's Google accounts, where they meet
// concurrency, a moved identity, and a removal record that has lapsed.
describe("the bounds on an account's Google accounts", () => {
  it("fourteen Google accounts signing in at once to an account that has none: exactly ten are added, whatever the order", async () => {
    const owner = await h.signUp("Rushed");
    let waiting = Array.from({ length: 14 }, (_, n) =>
      identity(`Rush ${n}`, owner.email, `sub-rush-${tag()}-${n}`),
    );
    const refused: (string | null)[] = [];
    // Sent together; whoever is told another sign-in for the address is under way presses
    // once more, as the message says.
    for (let round = 0; round < 40 && waiting.length > 0; round++) {
      const landed = await Promise.all(waiting.map((account) => new Browser().google(account)));
      const again: FakeGoogleAccount[] = [];
      landed.forEach((to, n) => {
        const error = to.searchParams.get("error");
        if (error === GOOGLE_SIGN_IN_ERRORS.inProgress) again.push(waiting[n]!);
        else if (error) refused.push(error);
        else expect(to.pathname).toBe("/app");
      });
      waiting = again;
    }
    expect(waiting).toEqual([]);
    expect(await googleOf(owner.userId)).toHaveLength(MAX_GOOGLE_IDENTITIES);
    expect(refused).toHaveLength(4);
    expect(
      refused.every(
        (e) =>
          e === GOOGLE_SIGN_IN_ERRORS.tooManyIdentities || e === GOOGLE_SIGN_IN_ERRORS.tooManyAdded,
      ),
    ).toBe(true);
    // One email per account that was added, and none for the others.
    expect(h.outbox.filter((m) => m.subject === ADDED)).toHaveLength(MAX_GOOGLE_IDENTITIES);
  });

  it.each([
    ["is full", MAX_GOOGLE_IDENTITIES, 0, GOOGLE_SIGN_IN_ERRORS.tooManyIdentities],
    [
      "has taken its additions of the hour",
      MAX_GOOGLE_IDENTITIES - 1,
      GOOGLE_IDENTITIES_ADDED_PER_HOUR,
      GOOGLE_SIGN_IN_ERRORS.tooManyAdded,
    ],
  ])(
    "a Google account whose address changed, arriving at an account that %s, is refused with nothing moved: its old link stays and nobody is emailed",
    async (_what, held, addedThisHour, error) => {
      const old = await h.signUp("BoundOld");
      const current = await h.signUp("BoundNew");
      const mover = `sub-${tag()}-mover`;
      await new Browser().google(identity("Mover", old.email, mover));
      for (let n = 0; n < held; n++) {
        await new Browser().google(identity(`Held ${n}`, current.email, `sub-${tag()}-${n}`));
      }
      await h.db.execute(sql`delete from counters`);
      if (addedThisHour > 0) {
        await consumeCounter(h.db, {
          key: `identity-links:${current.userId}`,
          windowMs: 60 * 60_000,
          max: 1000,
          amount: addedThisHour,
        });
      }
      h.outbox.length = 0;
      const oldBefore = await accountsOf(old.userId);
      const newBefore = await accountsOf(current.userId);
      const browser = new Browser();
      const landed = await browser.google(identity("Mover", current.email, mover));
      expect(landed.pathname).toBe("/sign-in");
      expect(landed.searchParams.get("error")).toBe(error);
      expect(await browser.session()).toBeNull();
      // Nothing was changed, on either account, and neither address is written to.
      expect(await accountsOf(old.userId)).toEqual(oldBefore);
      expect(await accountsOf(current.userId)).toEqual(newBefore);
      expect(h.outbox).toEqual([]);
      // The look before the move took no place of the hour's additions.
      const [spent] = (
        await h.db.execute(
          sql`select count from counters where key = ${`identity-links:${current.userId}`}`,
        )
      ).rows;
      expect(Number(spent?.count ?? 0)).toBe(addedThisHour);
      // At its old address the Google account still opens its old Shoko account.
      const back = new Browser();
      await back.google(identity("Mover", old.email, mover));
      expect((await back.session())!.user.id).toBe(old.userId);
    },
  );

  it("a Google account whose removal record lapsed is added again at its next sign-in, and that addition is emailed by name even with the hour's repeats spent", async () => {
    const owner = await h.signUp("Lapsed");
    const me = new Browser();
    await me.password(owner.email);
    const subs = Array.from(
      { length: MAX_REMOVED_GOOGLE_IDENTITIES + 1 },
      (_, n) => `sub-lapse-${tag()}-${n}`,
    );
    // Eleven Google accounts added and removed one after another: the first one's record
    // is the oldest and lapses.
    for (const [n, sub] of subs.entries()) {
      await h.db.execute(sql`delete from counters where key like 'identity-links:%'`);
      await new Browser().google(identity(`Lapse ${n}`, owner.email, sub));
      const res = await me.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
        accountId: await linkId(owner.userId, sub),
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
    }
    expect((await methodsFor(me)).removed.map((r) => r.name)).not.toContain("Lapse 0");
    // The reviewer's sequence: the hour's repeats are spent, and the lapsed one signs in.
    await h.db.execute(sql`delete from counters`);
    await consumeCounter(h.db, {
      key: `identity-repeat-notices:${owner.email}`,
      windowMs: 60 * 60_000,
      max: 1000,
      amount: REPEAT_NOTICES_PER_HOUR,
    });
    h.outbox.length = 0;
    const returning = new Browser();
    expect((await returning.google(identity("Lapse 0", owner.email, subs[0]!))).pathname).toBe(
      "/app",
    );
    expect((await returning.session())!.user.id).toBe(owner.userId);
    expect(h.outbox.map((m) => [m.to, m.subject])).toEqual([[owner.email, ADDED]]);
    expect(h.outbox[0]!.text).toContain('The Google account "Lapse 0" just signed in');
    expect(h.outbox[0]!.text).not.toMatch(/for the first time/);
    // No counter row is left about a single Google account.
    expect(await count("counters where key like 'identity-announced:%'")).toBe(0);
  });
});

describe("an identity whose Google address changed", () => {
  it("moves to the verified account of its new address, next to what that account has; the old account keeps everything else, and both addresses are told", async () => {
    const old = await h.signUp("OldPlace");
    const current = await h.signUp("NewPlace");
    const [mover, stays, resident] = [
      `sub-${tag()}-mover`,
      `sub-${tag()}-stays`,
      `sub-${tag()}-res`,
    ];
    await new Browser().google(identity("Mover", old.email, mover));
    const staying = new Browser();
    await staying.google(identity("Stays", old.email, stays));
    await new Browser().google(identity("Resident", current.email, resident));
    h.outbox.length = 0;
    const oldBefore = (await accountsOf(old.userId)).filter((a) => a.accountId !== mover);
    const currentBefore = await accountsOf(current.userId);

    const browser = new Browser();
    const landed = await browser.google(identity("Mover", current.email, mover));
    expect(`${landed.pathname}${landed.hash}`).toBe("/app/settings/account#profile");
    expect((await browser.session())!.user.id).toBe(current.userId);
    // Linked next to the identity the new account already had; nothing replaced there.
    const now = await accountsOf(current.userId);
    expect(now.filter((a) => currentBefore.some((b) => b.id === a.id))).toEqual(currentBefore);
    expect((await googleOf(current.userId)).map((a) => a.accountId).sort()).toEqual(
      [mover, resident].sort(),
    );
    // The old account: only the stale link is gone. No mark, its other identity, its
    // password and its sessions as they were.
    expect(await accountsOf(old.userId)).toEqual(oldBefore);
    expect((await staying.session())!.user.id).toBe(old.userId);
    expect(await new Browser().password(old.email)).toBe(200);
    expect(
      (await listSignInMethods(h.db, { userId: old.userId, sessionId: null })).google.map(
        (g) => g.name,
      ),
    ).toEqual(["Stays"]);
    expect(h.outbox.map((m) => [m.to, m.subject]).sort()).toEqual(
      [
        [old.email, "Continue with Google no longer opens your Shoko account for this address"],
        [current.email, ADDED],
      ].sort(),
    );
    // Back at its old address, it is linked there again (it moved; nobody removed it).
    const back = new Browser();
    expect((await back.google(identity("Mover", old.email, mover))).pathname).toBe(
      "/app/settings/account",
    );
    expect((await googleOf(old.userId)).map((a) => a.accountId).sort()).toEqual(
      [mover, stays].sort(),
    );
    expect((await googleOf(current.userId)).map((a) => a.accountId)).toEqual([resident]);
  });

  it("does not move to an account whose owner removed it, and then stays where it was", async () => {
    const old = await h.signUp("StaysOld");
    const current = await h.signUp("RefusesNew");
    const mover = `sub-${tag()}-mover`;
    await new Browser().google(identity("Mover", old.email, mover));
    await new Browser().google(identity("Mover", current.email, mover));
    const owner = new Browser();
    await owner.password(current.email);
    await owner.post(REMOVE_GOOGLE_IDENTITY_ENDPOINT, {
      accountId: await linkId(current.userId, mover),
      password: PASSWORD,
    });
    await new Browser().google(identity("Mover", old.email, mover));
    h.outbox.length = 0;
    const browser = new Browser();
    const landed = await browser.google(identity("Mover", current.email, mover));
    expect(landed.searchParams.get("error")).toBe(GOOGLE_SIGN_IN_ERRORS.identityRemoved);
    expect((await googleOf(old.userId)).map((a) => a.accountId)).toEqual([mover]);
    expect(await googleOf(current.userId)).toEqual([]);
    expect(h.outbox).toEqual([]);
  });
});
