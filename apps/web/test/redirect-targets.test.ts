/**
 * Every place a caller can name where the browser goes next, through the real endpoints,
 * with every hostile form of `packages/auth/test/hostile-redirects.ts` (issue #62, fourth
 * review, F1; issue #67). The property: no response ever carries a Location that a browser would take
 * off this site, and a refusal is the same before anything is counted, created or sent.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { REDIRECT_TARGET_FIELDS, createAuth, type Auth } from "@shoko/auth";
import { createLogger } from "@shoko/config/logger";
import { HOSTILE, browserDestination } from "../../../packages/auth/test/hostile-redirects";
import { safeNext } from "../lib/safe-next";
import { signInNotice } from "../lib/sign-in-notice";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
/** The same, with Better Auth's own origin check on, as production runs it. */
let checked: Auth;
let auth: Auth;
const lines: string[] = [];
beforeAll(async () => {
  // With a Google client, so the social sign-in endpoint is the one production serves.
  h = await setupDashboardTest({
    GOOGLE_CLIENT_ID: "redirects.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "redirects-secret-0001",
    FAKE_GOOGLE_URL: "http://localhost:4196",
  });
  auth = createAuth({
    config: h.config,
    db: h.db,
    nextjs: false,
    logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
    sendEmail: async (m) => void h.outbox.push(m),
  });
  checked = createAuth({
    config: h.config,
    db: h.db,
    nextjs: false,
    originCheck: true,
    logger: createLogger("auth", "debug", {}, () => undefined, { redact: false }),
    sendEmail: async (m) => void h.outbox.push(m),
  });
});

/** Forms a URL can carry (the 100,000-character ones are for the function's own test). */
const FORMS = HOSTILE.filter(([, value]) => value.length < 3000);

const onSite = (res: Response, what: string) => {
  expect(res.status, what).toBeLessThan(500);
  const location = res.headers.get("location");
  if (location === null) return;
  expect(browserDestination(location, WEB).origin, `${what} -> ${JSON.stringify(location)}`).toBe(
    new URL(WEB).origin,
  );
};
const counts = async () =>
  JSON.stringify(
    (
      await h.db.execute(
        sql`select (select count(*) from users) u, (select count(*) from verifications) v, (select count(*) from counters) c, (select count(*) from sessions) s`,
      )
    ).rows,
  );

describe("the fields Better Auth takes a redirect target in", () => {
  it("are the ones this test sends", () => {
    expect([...REDIRECT_TARGET_FIELDS].sort()).toEqual(
      ["callbackURL", "errorCallbackURL", "newUserCallbackURL", "redirectTo"].sort(),
    );
  });
});

describe("a verification link's callbackURL", () => {
  it("never leads off this site: dead token, used token with a signed-in victim, live link in the browser that signed up", async () => {
    // The attacker's own account: its verification token is theirs to hand out, and stays
    // readable after use.
    const attacker = await h.signUpUnverified("Attacker");
    const used = new URL(h.linkFor(attacker, "/verify-email")).searchParams.get("token")!;
    await h.verifyEmail(attacker);
    const victim = await h.signUp("Victim");
    lines.length = 0;
    for (const [what, target] of FORMS) {
      const url = (token: string) =>
        `${WEB}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(target)}`;
      onSite(
        await auth.handler(new Request(url("garbage"), { redirect: "manual" })),
        `dead, ${what}`,
      );
      const signedIn = await auth.handler(
        new Request(url(used), {
          redirect: "manual",
          headers: { cookie: victim.headers.get("cookie")! },
        }),
      );
      onSite(signedIn, `used token and a signed-in victim, ${what}`);
      // Issue #67: the same link opened by someone who is signed out.
      const signedOut = await auth.handler(new Request(url(used), { redirect: "manual" }));
      onSite(signedOut, `used token, signed out, ${what}`);
      expect(signedOut.headers.get("location"), what).toBe(
        `${WEB}/sign-in?notice=verification_link`,
      );
      // A fresh sign-up whose own link is opened with the hostile target swapped in.
      const fresh = await h.signUpUnverified("Fresh");
      const live = new URL(h.linkFor(fresh, "/verify-email")).searchParams.get("token")!;
      const opened = await auth.handler(
        new Request(url(live), {
          redirect: "manual",
          headers: { cookie: h.signUpCookies.get(fresh)! },
        }),
      );
      onSite(opened, `live link, ${what}`);
      // A link that is not Shoko's signs nobody in.
      expect(opened.headers.getSetCookie().join(";"), what).not.toContain("session_token");
    }
    const entries = lines.map((l) => JSON.parse(l) as { severity: string });
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
  });

  it("a real link still works, and a path is normalised before Better Auth sees it", async () => {
    const email = await h.signUpUnverified("Normal");
    const token = new URL(h.linkFor(email, "/verify-email")).searchParams.get("token")!;
    const res = await auth.handler(
      new Request(
        `${WEB}/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent("/app/../app/libraries")}`,
        { redirect: "manual", headers: { cookie: h.signUpCookies.get(email)! } },
      ),
    );
    expect(res.headers.get("location")).toBe("/app/libraries");
    expect(res.headers.getSetCookie().join(";")).toContain("session_token");
  });
});

describe("every other endpoint that takes a redirect target", () => {
  const email = () => `target-${randomBytes(4).toString("hex")}@example.test`;
  const requests: [string, (target: string) => Request][] = [
    [
      "POST /sign-in/social callbackURL",
      (t) => post("/sign-in/social", { provider: "google", callbackURL: t }),
    ],
    [
      "POST /sign-in/social errorCallbackURL",
      (t) =>
        post("/sign-in/social", { provider: "google", callbackURL: "/app", errorCallbackURL: t }),
    ],
    [
      "POST /sign-in/social newUserCallbackURL",
      (t) =>
        post("/sign-in/social", { provider: "google", callbackURL: "/app", newUserCallbackURL: t }),
    ],
    [
      "POST /sign-up/email callbackURL",
      (t) =>
        post("/sign-up/email", {
          name: "T",
          email: email(),
          password: "a-long-test-password",
          callbackURL: t,
        }),
    ],
    [
      "POST /send-verification-email callbackURL",
      (t) => post("/send-verification-email", { email: email(), callbackURL: t }),
    ],
    [
      "POST /request-password-reset redirectTo",
      (t) => post("/request-password-reset", { email: email(), redirectTo: t }),
    ],
    [
      "POST /sign-in/email callbackURL",
      (t) =>
        post("/sign-in/email", {
          email: email(),
          password: "a-long-test-password",
          callbackURL: t,
        }),
    ],
    [
      "GET /reset-password/:token callbackURL",
      (t) =>
        new Request(
          `${WEB}/api/auth/reset-password/any-token?callbackURL=${encodeURIComponent(t)}`,
          { redirect: "manual" },
        ),
    ],
    ["POST /sign-out callbackURL", (t) => post("/sign-out", { callbackURL: t })],
    [
      "POST /change-email callbackURL",
      (t) => post("/change-email", { newEmail: email(), callbackURL: t }),
    ],
    ["POST /delete-user callbackURL", (t) => post("/delete-user", { callbackURL: t })],
    [
      "GET /delete-user/callback callbackURL",
      (t) =>
        new Request(
          `${WEB}/api/auth/delete-user/callback?token=any-token&callbackURL=${encodeURIComponent(t)}`,
          { redirect: "manual" },
        ),
    ],
    [
      "GET /callback/google with a made-up state and a callbackURL",
      (t) =>
        new Request(
          `${WEB}/api/auth/callback/google?code=x&state=y&callbackURL=${encodeURIComponent(t)}`,
          { redirect: "manual" },
        ),
    ],
  ];
  // On this branch Shoko switches these endpoints off (DISABLED_PATHS in @shoko/auth): they
  // answer 404 before any hook, whatever the target, so there is nothing to redirect.
  const switchedOff: [string, (target: string) => Request][] = [
    [
      "POST /link-social callbackURL",
      (t) => post("/link-social", { provider: "google", callbackURL: t }),
    ],
    [
      "POST /link-social errorCallbackURL",
      (t) => post("/link-social", { provider: "google", callbackURL: "/app", errorCallbackURL: t }),
    ],
  ];
  function post(path: string, body: unknown): Request {
    return new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify(body),
    });
  }

  it.each(requests)(
    "%s: refused with one answer, nothing counted, created or sent",
    async (name, build) => {
      const before = await counts();
      h.outbox.length = 0;
      const answers = new Set<string>();
      for (const [what, target] of FORMS) {
        const res = await auth.handler(build(target));
        onSite(res, `${name}, ${what}`);
        expect(res.headers.getSetCookie(), `${name}, ${what}`).toEqual([]);
        answers.add(`${res.status} ${await res.text()}`);
      }
      expect([...answers]).toEqual([
        '403 {"message":"Invalid callbackURL","code":"INVALID_CALLBACK_URL"}',
      ]);
      expect(await counts()).toBe(before);
      expect(h.outbox).toEqual([]);
    },
  );

  it.each(switchedOff)(
    "%s: the endpoint is switched off, whatever the target",
    async (name, build) => {
      for (const [what, target] of [
        ...FORMS,
        ["a path on this site", "/app"] as [string, string],
      ]) {
        for (const instance of [auth, checked]) {
          const res = await instance.handler(build(target));
          expect(res.status, `${name}, ${what}`).toBe(404);
          expect(res.headers.get("location"), `${name}, ${what}`).toBeNull();
        }
      }
    },
  );

  // Issue #67, review of PR #68 (L1). Better Auth switches its origin check off under
  // NODE_ENV=test, which is how the tests above run; production has it on. With it on,
  // Better Auth 1.7.27 itself refuses `//host` and `/<TAB>/host`, but accepts a dot segment
  // (`/.//host`, `/%2e//host`, `/x/..//host`) and then normalises it into `//host` when it
  // appends `?error=` to the target. The hook has to close that; the answer may be Better
  // Auth's own refusal or the hook's, so only the property is asserted.
  it("with Better Auth's origin check on, as in production, nothing leaves the site either", async () => {
    const attacker = await h.signUpUnverified("Attackerchecked");
    const used = new URL(h.linkFor(attacker, "/verify-email")).searchParams.get("token")!;
    await h.verifyEmail(attacker);
    const victim = await h.signUp("Victimchecked");
    const verify = (token: string, target: string, cookie?: string) =>
      new Request(
        `${WEB}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(target)}`,
        { redirect: "manual", headers: cookie ? { cookie } : {} },
      );
    for (const [what, target] of FORMS) {
      onSite(await checked.handler(verify("garbage", target)), `checked, dead token, ${what}`);
      onSite(await checked.handler(verify(used, target)), `checked, used token, ${what}`);
      onSite(
        await checked.handler(verify(used, target, victim.headers.get("cookie")!)),
        `checked, used token and a signed-in victim, ${what}`,
      );
      for (const [name, build] of requests) {
        onSite(await checked.handler(build(target)), `checked, ${name}, ${what}`);
      }
    }
    // The form that got through on main: no token, no account.
    const res = await checked.handler(verify("garbage", "/.//evil.example"));
    expect(res.headers.get("location")).toBe(`${WEB}/sign-in?notice=verification_link`);
    // And a real link still works with the check on.
    const email = await h.signUpUnverified("Normalchecked");
    const token = new URL(h.linkFor(email, "/verify-email")).searchParams.get("token")!;
    const opened = await checked.handler(
      verify(token, "/app/libraries", h.signUpCookies.get(email)!),
    );
    expect(opened.headers.get("location")).toBe("/app/libraries");
    expect(opened.headers.getSetCookie().join(";")).toContain("session_token");
  });

  it("a path on this site is accepted by each of them", async () => {
    for (const [name, build] of requests) {
      const res = await auth.handler(build("/app/libraries"));
      // (Without a provider the social endpoints answer that there is none, a 404.)
      expect(res.status, name).toBeLessThan(500);
      const body = await res.text();
      expect(body, name).not.toContain("INVALID_CALLBACK_URL");
    }
  });
});

// The rule must not get in the way of what Shoko's own pages send. On main no page sends
// its query as a redirect target (only `next`, through `safeNext`); the signed authorization
// query travels as `oauth_query`, which is not a redirect target and is not touched.
describe("an MCP authorization through sign-in by email", () => {
  it.each([
    ["a 4000-character state", "s".repeat(4000)],
    ["a state with a backslash and slashes", "a\\b//evil.example/..\t%5C%09"],
  ])("completes with %s, and the state comes back unchanged", async (_what, state) => {
    const person = await h.signUp("Agentowner");
    const redirectUri = "http://127.0.0.1:8765/callback";
    const registered = await auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "State test client",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        }),
      }),
    );
    const { client_id: clientId } = (await registered.json()) as { client_id: string };
    const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "openid offline_access libraries:read",
      state,
      code_challenge: createHash("sha256").update("verifier-verifier").digest("base64url"),
      code_challenge_method: "S256",
      resource: h.config.mcp.resource,
    }).toString();
    // Signed out: the authorization server sends the browser to sign-in with its query.
    const toSignIn = await auth.handler(
      new Request(authorize, {
        headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
        redirect: "manual",
      }),
    );
    const signInUrl = new URL(toSignIn.headers.get("location")!, WEB);
    expect(signInUrl.origin + signInUrl.pathname).toBe(`${WEB}/sign-in`);
    // The page's `next` is the dashboard, whatever the query holds.
    expect(safeNext(signInUrl.searchParams.get("next"), WEB)).toBe("/app");
    // What the sign-in form posts: the credentials and the page's query.
    const post = (path: string, body: unknown, cookie = "") =>
      auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: WEB, cookie },
          body: JSON.stringify(body),
        }),
      );
    const signedIn = await post("/sign-in/email", {
      email: person.email,
      password: "a-long-test-password",
      oauth_query: signInUrl.search.slice(1),
    });
    expect(signedIn.status).toBe(200);
    const cookie = h.cookieOf(signedIn);
    const next = (await signedIn.json()) as { url: string; redirect: boolean };
    const consentUrl = new URL(next.url, WEB);
    expect(consentUrl.origin + consentUrl.pathname).toBe(`${WEB}/consent`);
    const consent = await post(
      "/oauth2/consent",
      { accept: true, oauth_query: consentUrl.search.slice(1) },
      cookie,
    );
    expect(consent.status).toBe(200);
    const back = new URL(((await consent.json()) as { url: string }).url);
    expect(back.origin + back.pathname).toBe(redirectUri);
    expect(back.searchParams.get("code")).toBeTruthy();
    expect(back.searchParams.get("state")).toBe(state);
  });
});

describe("the notice for a verification link that signed nobody in", () => {
  it("has one wording, which says nothing about the address", () => {
    const notice = signInNotice("verification_link")!;
    expect(notice.title).toBe("That verification link did not sign you in.");
    expect(`${notice.title} ${notice.detail}`).not.toMatch(/already used|expired|another way/);
    expect(signInNotice("anything-else")).toBeNull();
    expect(signInNotice(null)).toBeNull();
  });
});

describe("the pages' `next`", () => {
  it("is a path on this site for every hostile form (sign-in, sign-up, reset and choose password use this function)", () => {
    for (const [what, target] of HOSTILE) {
      const next = safeNext(target, WEB);
      expect(next, what).toBe("/app");
    }
    expect(safeNext("/accept-invitation/abc", WEB)).toBe("/accept-invitation/abc");
  });
});
