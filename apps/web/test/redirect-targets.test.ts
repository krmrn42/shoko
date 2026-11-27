/**
 * Every place a caller can name where the browser goes next, through the real endpoints,
 * with every hostile form of `packages/auth/test/hostile-redirects.ts` (issue #62, fourth
 * review, F1; issue #67). The property: no response ever carries a Location that a browser would take
 * off this site, and a refusal is the same before anything is counted, created or sent.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { REDIRECT_TARGET_FIELDS, createAuth, type Auth } from "@shoko/auth";
import { createLogger } from "@shoko/config/logger";
import { HOSTILE, browserDestination } from "../../../packages/auth/test/hostile-redirects";
import { safeNext } from "../lib/safe-next";
import { signInNotice } from "../lib/sign-in-notice";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
let auth: Auth;
const lines: string[] = [];
beforeAll(async () => {
  h = await setupDashboardTest();
  auth = createAuth({
    config: h.config,
    db: h.db,
    nextjs: false,
    logger: createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: false }),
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
      "POST /link-social callbackURL",
      (t) => post("/link-social", { provider: "google", callbackURL: t }),
    ],
    [
      "POST /link-social errorCallbackURL",
      (t) => post("/link-social", { provider: "google", callbackURL: "/app", errorCallbackURL: t }),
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
