/**
 * Review 5 of the sign-up fixes:
 *
 * - A: per-address email budgets were taken in hooks.before, before Better Auth's own
 *   checks; a request it then refused (a sign-up from a foreign Origin, a resend carrying
 *   someone else's session, an address in KELVIN SIGN spelling) spent the owner's budget
 *   without sending anything. Now Shoko counts only what Better Auth will act on, runs its
 *   CSRF decision first for sign-up, and gives back everything a refused request took.
 * - B: the creating sign-up's proof was bound after the request, to whatever password was
 *   current; a re-claim landing in between bound the creator's browser to the attacker's
 *   password. Now it is bound under the address lock, only to the hash the sign-up created.
 * - Info: links never verify an already-verified account; a re-claim starts the user row
 *   afresh; a verification link only leads to the dashboard or an invitation.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createAuth, type Auth } from "@shoko/auth";
import { verifyWithProof } from "@shoko/auth/accounts";
import { schema } from "@shoko/db";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
/** Better Auth's Origin and CSRF checks on, as in production (off under NODE_ENV=test). */
let checked: Auth;
const outbox: { to: string; subject: string; text: string }[] = [];
let duringEmail: ((to: string) => Promise<void>) | null = null;
beforeAll(async () => {
  h = await setupDashboardTest();
  checked = createAuth({
    config: h.config,
    db: h.db,
    nextjs: false,
    originCheck: true,
    sendEmail: async (m) => {
      if (duringEmail && m.text.includes("/verify-email")) {
        const f = duringEmail;
        duringEmail = null;
        await f(m.to);
      }
      outbox.push(m);
    },
  });
});

const call = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  checked.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const hasSession = (res: Response) =>
  res.headers.getSetCookie().some((c) => c.includes("session_token"));
const signInStatus = async (email: string, password: string) =>
  (await call("/sign-in/email", { email, password }, { Origin: WEB })).status;
const linksTo = (email: string) =>
  outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? []);
const open = (link: string, cookie?: string) =>
  checked.handler(new Request(link, { redirect: "manual", headers: cookie ? { cookie } : {} }));

/** Every counter, user, credential and proof row, to compare before and after. */
async function snapshot() {
  const q = async (text: string) => JSON.stringify((await h.db.execute(sql.raw(text))).rows);
  return {
    counters: await q("select key, count from counters order by key"),
    users: await q(
      "select id, email, name, image, email_verified, created_at from users order by id",
    ),
    accounts: await q("select id, user_id, password from accounts order by id"),
    proofs: await q("select * from sign_up_proofs order by user_id"),
    verifications: await q("select identifier, value from verifications order by identifier"),
  };
}

describe("A: a refused request spends nothing", () => {
  it("the reviewer's silent drain: the owner still gets every email", async () => {
    const victim = `kate-${Date.now()}@corp.test`;
    const kelvin = victim.replace("k", "\u212a");
    expect(kelvin.toLowerCase()).toBe(victim);
    const attacker = await h.signUp("Mallory");
    for (const net of ["10.61.0.1", "10.62.0.1"]) {
      for (let i = 0; i < 2; i++) {
        const ip = { "x-shoko-client-ip": net };
        const s = await call(
          "/sign-up/email",
          { name: "x", email: victim, password: "attacker-password-1" },
          { Origin: "https://evil.example", ...ip },
        );
        expect(s.status).toBe(403);
        const r = await call(
          "/send-verification-email",
          { email: victim },
          { Origin: WEB, cookie: attacker.headers.get("cookie")!, ...ip },
        );
        expect(r.status).toBe(400);
        for (const path of ["/request-password-reset", "/send-verification-email"]) {
          expect((await call(path, { email: kelvin }, { Origin: WEB, ...ip })).status).toBe(400);
        }
      }
    }
    const { rows } = await h.db.execute<{ key: string }>(
      sql`select key from counters where key like ${`%${victim}%`} and count > 0`,
    );
    expect(rows).toEqual([]);
    expect(
      (await h.db.select().from(schema.users).where(eq(schema.users.email, victim))).length,
    ).toBe(0);
    const owner = { Origin: WEB, "x-shoko-client-ip": "10.63.0.1" };
    expect(
      (
        await call(
          "/sign-up/email",
          { name: "Kate", email: victim, password: "owners-password-1" },
          owner,
        )
      ).status,
    ).toBe(200);
    expect((await call("/send-verification-email", { email: victim }, owner)).status).toBe(200);
    expect((await call("/request-password-reset", { email: victim }, owner)).status).toBe(200);
    expect(outbox.filter((m) => m.to === victim)).toHaveLength(3);
  });

  it("every auth endpoint: requests that end in 4xx change no counter, user, credential, proof or token", async () => {
    const pending = `kate-pending-${Date.now()}@corp.test`;
    const signUp = await call(
      "/sign-up/email",
      { name: "P", email: pending, password: "pendings-password-1" },
      { Origin: WEB },
    );
    expect(signUp.status).toBe(200);
    const verified = await h.signUp("Verified4xx");
    const kelvin = pending.replace("k", "\u212a");
    const foreign = { Origin: "https://evil.example" };
    const ours = { Origin: WEB };
    const cases: Array<[string, unknown, Record<string, string>]> = [
      // Sign-up: Better Auth's CSRF decision, and its validation.
      ["/sign-up/email", { name: "x", email: pending, password: "attacker-password-1" }, foreign],
      [
        "/sign-up/email",
        { name: "x", email: pending, password: "attacker-password-1" },
        { ...ours, "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate" },
      ],
      [
        "/sign-up/email",
        { name: "x", email: pending, password: "attacker-password-1" },
        { ...foreign, cookie: "a=1" },
      ],
      ["/sign-up/email", { name: "x", email: pending, password: "short" }, ours],
      ["/sign-up/email", { name: "x", email: ` ${pending}`, password: "long-enough-pw" }, ours],
      ["/sign-up/email", { name: "x", email: kelvin, password: "long-enough-pw" }, ours],
      [
        "/sign-up/email",
        {
          name: "x",
          email: pending,
          password: "long-enough-pw",
          callbackURL: "https://evil.example/x",
        },
        ours,
      ],
      // Resend: another account's session, odd spellings, a foreign callback.
      [
        "/send-verification-email",
        { email: pending },
        { ...ours, cookie: verified.headers.get("cookie")! },
      ],
      ["/send-verification-email", { email: kelvin }, ours],
      ["/send-verification-email", { email: `${pending} ` }, ours],
      ["/send-verification-email", { email: pending, callbackURL: "https://evil.example/x" }, ours],
      // Reset: odd spellings, a foreign redirect.
      ["/request-password-reset", { email: kelvin }, ours],
      ["/request-password-reset", { email: ` ${pending}` }, ours],
      ["/request-password-reset", { email: pending, redirectTo: "https://evil.example/x" }, ours],
      [
        "/request-password-reset",
        { email: verified.email, redirectTo: "https://evil.example/x" },
        ours,
      ],
      // Sign-in, reset and choose-password with nothing valid.
      ["/sign-in/email", { email: ` ${pending}`, password: "pendings-password-1" }, ours],
      ["/sign-in/email", { email: pending, password: "pendings-password-1" }, foreign],
      ["/reset-password", { token: "not-a-token", newPassword: "long-enough-pw" }, ours],
      [
        "/verify-email/choose-password",
        { token: "not-a-token", newPassword: "long-enough-pw" },
        ours,
      ],
    ];
    for (const [path, body, headers] of cases) {
      const before = await snapshot();
      const res = await call(path, body, { "x-shoko-client-ip": "10.64.0.1", ...headers });
      const label = `${path} ${JSON.stringify(body)} ${JSON.stringify(headers)}`;
      expect(res.status, label).toBeGreaterThanOrEqual(400);
      expect(res.status, label).toBeLessThan(500);
      expect(await snapshot(), label).toEqual(before);
    }
  }, 120_000);

  it("sign-up counts exactly when Better Auth's CSRF check lets it through", async () => {
    const combos: Array<[Record<string, string>, number]> = [
      [{}, 200],
      [{ Origin: WEB }, 200],
      [{ Origin: "https://evil.example" }, 403],
      [{ Referer: "https://evil.example/page" }, 403],
      [{ "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", Origin: WEB }, 200],
      [{ "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate" }, 403],
      [
        {
          "Sec-Fetch-Site": "cross-site",
          "Sec-Fetch-Mode": "cors",
          Origin: "https://evil.example",
        },
        403,
      ],
      [{ cookie: "a=1" }, 403],
      [{ cookie: "a=1", Origin: WEB }, 200],
    ];
    for (const [i, [headers, expected]] of combos.entries()) {
      const email = `csrf-${i}-${Date.now()}@corp.test`;
      const ip = `10.65.${i}.1`;
      const res = await call(
        "/sign-up/email",
        { name: "x", email, password: "long-enough-pw" },
        { "x-shoko-client-ip": ip, ...headers },
      );
      expect(res.status, JSON.stringify(headers)).toBe(expected);
      const { rows } = await h.db.execute<{ n: number }>(
        sql`select count(*)::int as n from counters where (key like ${`%${email}%`} or key like ${`signup-ip:${ip}%`}) and count > 0`,
      );
      expect(rows[0]!.n > 0, JSON.stringify(headers)).toBe(expected === 200);
    }
  });
});

describe("B: the creating sign-up's proof is bound to its own password only", () => {
  it("the reviewer's race: a re-claim while the owner's email is being sent", async () => {
    const victim = `race-${Date.now()}@corp.test`;
    let attacker = 0;
    duringEmail = async () => {
      attacker = (
        await call(
          "/sign-up/email",
          { name: "Mallory", email: victim, password: "attacker-password-1" },
          { Origin: WEB, "x-shoko-client-ip": "10.66.0.2" },
        )
      ).status;
    };
    const owner = await call(
      "/sign-up/email",
      { name: "Owner", email: victim, password: "owners-password-1" },
      { Origin: WEB, "x-shoko-client-ip": "10.66.0.1" },
    );
    expect([owner.status, attacker]).toEqual([200, 200]);
    for (const link of linksTo(victim)) {
      const res = await open(link, cookieOf(owner));
      expect(hasSession(res)).toBe(false);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/choose-password");
    }
    expect(await signInStatus(victim, "attacker-password-1")).toBe(401);
  });

  it("a re-claim landing between account creation and the proof binding: nothing is bound", async () => {
    const victim = `bind-${Date.now()}@corp.test`;
    // Hold the creating sign-up just before it binds its proof (its first address lock).
    const client = await h.db.$client.connect();
    const proto = Object.getPrototypeOf(client) as { query: (...a: unknown[]) => unknown };
    client.release();
    const original = proto.query;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let reached!: () => void;
    const atGate = new Promise<void>((r) => (reached = r));
    let armed = true;
    proto.query = function (this: unknown, ...args: unknown[]) {
      const text =
        typeof args[0] === "string" ? args[0] : ((args[0] as { text?: string })?.text ?? "");
      if (armed && /pg_advisory_xact_lock/.test(text)) {
        armed = false;
        reached();
        return gate.then(() => original.apply(this, args));
      }
      return original.apply(this, args);
    };
    try {
      const owner = call(
        "/sign-up/email",
        { name: "Owner", email: victim, password: "owners-password-1" },
        { Origin: WEB, "x-shoko-client-ip": "10.67.0.1" },
      );
      await atGate;
      const attacker = await call(
        "/sign-up/email",
        { name: "Mallory", email: victim, password: "attacker-password-1" },
        { Origin: WEB, "x-shoko-client-ip": "10.67.0.2" },
      );
      expect(attacker.status).toBe(200);
      release();
      const ownerRes = await owner;
      expect(ownerRes.status).toBe(200);
      for (const link of linksTo(victim)) {
        expect(hasSession(await open(link, cookieOf(ownerRes)))).toBe(false);
      }
      // The attacker's own browser holds the current proof, but never gets the links.
      expect(await signInStatus(victim, "attacker-password-1")).toBe(401);
    } finally {
      release();
      proto.query = original;
    }
  });
});

describe("info items", () => {
  it("a link never verifies an already-verified account", async () => {
    const person = await h.signUp("AlreadyVerified");
    expect(
      await verifyWithProof(h.db, { userId: person.userId, email: person.email, secret: "x" }),
    ).toBe(false);
  });

  it("a re-claim starts the user row afresh", async () => {
    const victim = await h.signUpUnverified("Old", "squatters-password");
    const old = new Date(Date.now() - 5 * 86_400_000);
    await h.db
      .update(schema.users)
      .set({ image: "https://evil.example/face.png", createdAt: old })
      .where(eq(schema.users.email, victim));
    await call(
      "/sign-up/email",
      { name: "New", email: victim, password: "owners-password-1" },
      {
        Origin: WEB,
        "x-shoko-client-ip": "10.68.0.1",
      },
    );
    const [row] = await h.db.select().from(schema.users).where(eq(schema.users.email, victim));
    expect(row!.name).toBe("New");
    expect(row!.image).toBeNull();
    expect(row!.createdAt.getTime()).toBeGreaterThan(old.getTime() + 4 * 86_400_000);
  });

  it("a verification link leads only to the dashboard or an invitation", async () => {
    const cases: Array<[string, string]> = [
      ["/api/auth/oauth2/authorize?client_id=evil", "/app"],
      ["/", "/app"],
      ["/app/libraries", "/app/libraries"],
      ["/accept-invitation/abc123", "/accept-invitation/abc123"],
    ];
    for (const [i, [callbackURL, expected]] of cases.entries()) {
      const email = `cb-${i}-${Date.now()}@corp.test`;
      // Better Auth itself refuses a foreign callbackURL; with no Origin check, as here, it
      // reaches the email and Shoko rewrites it.
      await h.auth.handler(
        new Request(`${WEB}/api/auth/sign-up/email`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: WEB,
            "x-shoko-client-ip": `10.69.${i}.1`,
          },
          body: JSON.stringify({ name: "x", email, password: "long-enough-pw", callbackURL }),
        }),
      );
      const link = h.linkFor(email, "/verify-email");
      expect(new URL(link).searchParams.get("callbackURL"), callbackURL).toBe(expected);
    } // A target that is not a path on this site never gets that far (issue #62, fourth
    // review): the sign-up is refused before anything is counted, created or sent.
    const email = `cb-foreign-${Date.now()}@corp.test`;
    const refused = await h.auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({
          name: "x",
          email,
          password: "long-enough-pw",
          callbackURL: "https://evil.example/",
        }),
      }),
    );
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe("INVALID_CALLBACK_URL");
    expect(() => h.linkFor(email, "/verify-email")).toThrow();
  });
});
