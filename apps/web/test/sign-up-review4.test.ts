/**
 * Re-check of the third security review's sign-up fixes (review 4):
 *
 * - R1: a sign-up for a never-verified address deleted the user, killing every link and
 *   reset token in the owner's inbox; with the per-address budgets started by the attacker,
 *   the owner could be kept out for good. Now the account is re-claimed in place.
 * - R4: the proof check and the verification were two steps; a re-claiming sign-up could
 *   land between them. Now both run under one per-address lock.
 * - R5: opening a link outside the signing-up browser minted a reset token on GET (mail
 *   scanners minted live tokens). Now nothing is minted; the page posts the link's token.
 * - R2: `Origin: https://host/` (or upper case, or a port) skipped every sign-up limit.
 * - R3: sign-in trimmed the address before Better Auth validated it, which told pending
 *   sign-ups apart. A sweep of odd inputs checks every endpoint answers alike.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq, like, sql } from "drizzle-orm";
import { schema } from "@shoko/db";
import { createAuth } from "@shoko/auth";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB, ...headers },
      body: JSON.stringify(body),
    }),
  );
const hasSession = (res: Response) =>
  res.headers.getSetCookie().some((c) => c.includes("session_token"));
const open = (link: string, cookie?: string) =>
  h.auth.handler(new Request(link, { redirect: "manual", headers: cookie ? { cookie } : {} }));
const signInStatus = async (email: string, password: string) =>
  (await post("/sign-in/email", { email, password })).status;
const userRow = async (email: string) =>
  (await h.db.select().from(schema.users).where(eq(schema.users.email, email)))[0];
const linksTo = (email: string, marker: string) =>
  h.outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+/g) ?? [])
    .filter((u) => u.includes(marker));

const ATTACKER = { "x-shoko-client-ip": "203.0.113.7" };
const OWNER = { "x-shoko-client-ip": "198.51.100.9" };
const OTHER_ATTACKER = { "x-shoko-client-ip": "203.0.113.99" };
const OWNER_PASSWORD = "owners-own-password";

/** The reviewer's attacker round: 3 sign-ups, 3 resends, 3 resets, 1 more sign-up. */
async function attackerRound(victim: string) {
  for (let i = 0; i < 3; i++) {
    await post(
      "/sign-up/email",
      { name: "x", email: victim, password: `attacker-${i}-pass` },
      ATTACKER,
    );
  }
  for (let i = 0; i < 3; i++) await post("/send-verification-email", { email: victim }, ATTACKER);
  for (let i = 0; i < 3; i++) {
    await post(
      "/request-password-reset",
      { email: victim, redirectTo: "/reset-password" },
      ATTACKER,
    );
  }
  await post(
    "/sign-up/email",
    { name: "x", email: victim, password: "attacker-final-pass" },
    ATTACKER,
  );
}

describe("R1: the owner always gets in with what is in the inbox", () => {
  it("the reviewer's hourly lockout: every link and reset in the inbox still works", async () => {
    const victim = `owner-${Date.now()}@corp.example`;
    await attackerRound(victim);
    const account = (await userRow(victim))!;
    // One client network takes at most 2 of each per-address budget.
    const sent = h.outbox.filter((m) => m.to === victim);
    expect(sent.filter((m) => m.text.includes("/verify-email")).length).toBe(4);
    expect(sent.filter((m) => m.text.includes("/reset-password")).length).toBe(2);
    // An hour later the attacker repeats first.
    await h.db.execute(
      sql`update counters set window_start = window_start - interval '61 minutes' where key like ${`%${victim}%`} or key like 'signup-ip:%'`,
    );
    await attackerRound(victim);
    expect((await userRow(victim))!.id).toBe(account.id);

    // The owner can still get in from the inbox: the very first verification link, opened
    // anywhere, asks for a password and signs in...
    const first = linksTo(victim, "/verify-email")[0]!;
    const page = new URL((await open(first)).headers.get("location")!);
    expect(page.pathname).toBe("/choose-password");
    const chosen = await post("/verify-email/choose-password", {
      token: page.searchParams.get("token"),
      newPassword: OWNER_PASSWORD,
    });
    expect(chosen.status).toBe(200);
    expect(hasSession(chosen)).toBe(true);
    expect(await signInStatus(victim, OWNER_PASSWORD)).toBe(200);
    expect(await signInStatus(victim, "attacker-final-pass")).toBe(401);
    // ...and verifying forgot every outstanding reset link the attacker had sent.
    for (const link of linksTo(victim, "/reset-password")) {
      const token = new URL(link).searchParams.get("token");
      expect((await post("/reset-password", { token, newPassword: "someone-else-x" })).status).toBe(
        400,
      );
    }
  });

  it("a reset link sent while the attacker kept signing up verifies the owner's password", async () => {
    const victim = `reset-owner-${Date.now()}@corp.example`;
    const signUp = (password: string) =>
      post("/sign-up/email", { name: "x", email: victim, password }, OTHER_ATTACKER);
    expect((await signUp("attacker-0-pass")).status).toBe(200);
    await post("/request-password-reset", { email: victim }, OTHER_ATTACKER);
    expect((await signUp("attacker-1-pass")).status).toBe(200);
    const token = new URL(linksTo(victim, "/reset-password")[0]!).searchParams.get("token");
    const reset = await post("/reset-password", { token, newPassword: OWNER_PASSWORD }, OWNER);
    expect(reset.status).toBe(200);
    expect(await reset.json()).toMatchObject({ signedIn: true });
    expect((await userRow(victim))!.emailVerified).toBe(true);
    expect(await signInStatus(victim, "attacker-1-pass")).toBe(401);
  });

  it("re-claiming keeps nothing of the earlier sign-up but the ids", async () => {
    const victim = await h.signUpUnverified("Squat", "squatters-own-password");
    const before = (await userRow(victim))!;
    const org = (
      await h.db
        .select()
        .from(schema.organizationStates)
        .where(eq(schema.organizationStates.createdByUserId, before.id))
    )[0]!;
    await post("/sign-up/email", { name: "Real Owner", email: victim, password: OWNER_PASSWORD });
    const after = (await userRow(victim))!;
    expect(after.id).toBe(before.id);
    expect(after.name).toBe("Real Owner");
    const [renamed] = await h.db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, org.organizationId));
    expect(renamed!.name).toBe("Real Owner");
    // One proof, for the newest browser only.
    expect(
      await h.db
        .select()
        .from(schema.signUpProofs)
        .where(eq(schema.signUpProofs.userId, before.id)),
    ).toHaveLength(1);
    expect(h.outbox.filter((m) => m.to === victim).pop()?.subject).toMatch(/Verify your email/);
  });
});

describe("R4: check and verification are one step", () => {
  /** Hold the first query matching `pattern` on any pooled client until released. */
  async function holdQuery(pattern: RegExp) {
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
      if (armed && pattern.test(text)) {
        armed = false;
        reached();
        return gate.then(() => original.apply(this, args));
      }
      return original.apply(this, args);
    };
    return {
      atGate,
      release: () => {
        release();
        proto.query = original;
      },
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 300));

  it("a sign-up arriving while the owner's verification runs waits, then changes nothing", async () => {
    const victim = await h.signUpUnverified("Owner", OWNER_PASSWORD);
    const owner = h.signUpCookies.get(victim)!;
    const hold = await holdQuery(/update "users" set "email_verified"/i);
    const verifying = open(h.linkFor(victim, "/verify-email"), owner);
    await hold.atGate;
    const attacker = post("/sign-up/email", {
      name: "x",
      email: victim,
      password: "attackers-pass",
    });
    await settle();
    hold.release();
    const [res] = await Promise.all([verifying, attacker]);
    expect(hasSession(res)).toBe(true);
    expect((await userRow(victim))!.emailVerified).toBe(true);
    expect(await signInStatus(victim, OWNER_PASSWORD)).toBe(200);
    expect(await signInStatus(victim, "attackers-pass")).toBe(401);
  });

  it("a verification arriving while a re-claiming sign-up runs waits, then asks for a password", async () => {
    const victim = await h.signUpUnverified("Owner", OWNER_PASSWORD);
    const owner = h.signUpCookies.get(victim)!;
    const hold = await holdQuery(/update "accounts" set "password"/i);
    const attacker = post("/sign-up/email", {
      name: "x",
      email: victim,
      password: "attackers-pass",
    });
    await hold.atGate;
    const verifying = open(h.linkFor(victim, "/verify-email"), owner);
    await settle();
    hold.release();
    const [res] = await Promise.all([verifying, attacker]);
    expect(hasSession(res)).toBe(false);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/choose-password");
    expect((await userRow(victim))!.emailVerified).toBe(false);
    expect(await signInStatus(victim, "attackers-pass")).toBe(401);
  });

  it("a reset racing a re-claiming sign-up does not verify the sign-up's password", async () => {
    const victim = await h.signUpUnverified("Owner", OWNER_PASSWORD);
    await post("/request-password-reset", { email: victim });
    const token = new URL(h.linkFor(victim, "/reset-password")).searchParams.get("token");
    // Hold the reset's verification (after Better Auth stored the new password) while the
    // attacker re-claims the address.
    const hold = await holdQuery(/pg_advisory_xact_lock/i);
    const resetting = post("/reset-password", { token, newPassword: "owners-new-password" });
    await hold.atGate;
    const attacker = post("/sign-up/email", {
      name: "x",
      email: victim,
      password: "attackers-pass",
    });
    await settle();
    hold.release();
    const [reset] = await Promise.all([resetting, attacker]);
    // Whichever order the lock gave them, the attacker's password is never verified.
    const row = (await userRow(victim))!;
    if (row.emailVerified) {
      expect(reset.status).toBe(200);
      expect(await signInStatus(victim, "owners-new-password")).toBe(200);
    } else {
      expect(reset.status).toBe(409);
    }
    expect(await signInStatus(victim, "attackers-pass")).toBe(401);
  });
});

describe("R5: opening a link creates nothing", () => {
  it("a mail scanner's cookieless GET mints no token; verifying forgets reset links", async () => {
    const owner = await h.signUpUnverified("Scanned", OWNER_PASSWORD);
    const link = h.linkFor(owner, "/verify-email");
    const resets = () =>
      h.db
        .select()
        .from(schema.verifications)
        .where(like(schema.verifications.identifier, "reset-password:%"));
    const before = (await resets()).length;
    for (let i = 0; i < 5; i++) {
      const scan = await open(link);
      expect(new URL(scan.headers.get("location")!).pathname).toBe("/choose-password");
    }
    expect((await resets()).length).toBe(before);
    // A reset link requested before verifying dies when the owner verifies.
    await post("/request-password-reset", { email: owner });
    const token = new URL(h.linkFor(owner, "/reset-password")).searchParams.get("token");
    await h.verifyEmail(owner);
    expect((await post("/reset-password", { token, newPassword: "someone-elses-pw" })).status).toBe(
      400,
    );
    // The scanner's URL cannot set a password on the verified account either.
    const page = new URL((await open(link)).headers.get("location") ?? "/", WEB);
    const late = await post("/verify-email/choose-password", {
      token: new URL(link).searchParams.get("token"),
      newPassword: "someone-elses-pw",
    });
    expect(late.status).toBe(400);
    expect(((await late.json()) as { code: string }).code).toBe("ALREADY_VERIFIED");
    // Verification links only ever lead to the dashboard or an invitation (review 5); one
    // that signs nobody in says so on the sign-in page, which goes on to that place.
    expect(page.pathname).toBe("/sign-in");
    expect(Object.fromEntries(page.searchParams)).toEqual({
      notice: "verification_link",
      next: "/app",
    });
    expect(await signInStatus(owner, OWNER_PASSWORD)).toBe(200);
  });

  it("the choose-password endpoint refuses bad tokens and short passwords, and checks the origin", async () => {
    const owner = await h.signUpUnverified("Tok", OWNER_PASSWORD);
    const token = new URL(h.linkFor(owner, "/verify-email")).searchParams.get("token")!;
    const tampered = `${token.slice(0, -2)}xx`;
    const bad = await post("/verify-email/choose-password", {
      token: tampered,
      newPassword: "long-enough-pw",
    });
    expect(bad.status).toBe(400);
    const short = await post("/verify-email/choose-password", { token, newPassword: "short" });
    expect(((await short.json()) as { code: string }).code).toBe("PASSWORD_TOO_SHORT");
    // Better Auth's Origin check applies (it is off under NODE_ENV=test unless asked for).
    const checked = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      sendEmail: async () => undefined,
      originCheck: true,
    });
    const crossSite = await checked.handler(
      new Request(`${WEB}/api/auth/verify-email/choose-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          cookie: h.signUpCookies.get(owner)!,
        },
        body: JSON.stringify({ token, newPassword: "long-enough-pw" }),
      }),
    );
    expect(crossSite.status).toBe(403);
    expect((await userRow(owner))!.emailVerified).toBe(false);
  });
});

describe("R2: an Origin spelled differently gets the same limits", () => {
  it("trailing slash, upper case and an explicit port all count and re-claim", async () => {
    for (const [i, origin] of [`${WEB}/`, WEB.toUpperCase(), `${WEB}:80`].entries()) {
      const statuses: number[] = [];
      for (let n = 0; n < 7; n++) {
        const res = await post(
          "/sign-up/email",
          {
            name: "x",
            email: `o${i}-${n}-${Date.now()}@example.test`,
            password: "a-long-test-password",
          },
          { Origin: origin, "x-shoko-client-ip": `10.98.${i}.1` },
        );
        statuses.push(res.status);
      }
      expect(statuses.slice(5)).toEqual([429, 429]);
    }
    const squatted = await h.signUpUnverified("Squat", "squatters-own-password");
    await post(
      "/sign-up/email",
      { name: "Owner", email: squatted, password: OWNER_PASSWORD },
      { Origin: `${WEB}/` },
    );
    expect(await signInStatus(squatted, "squatters-own-password")).toBe(401);
    expect(
      (await h.db.select().from(schema.counters).where(like(schema.counters.key, "signup-email:%")))
        .length,
    ).toBeGreaterThan(0);
  });
});

describe("R3: odd inputs answer alike for every address state", () => {
  it("sign-up, sign-in, resend and reset", async () => {
    const verified = (await h.signUp("Sweep")).email;
    const pending = await h.signUpUnverified("SweepPending");
    const fresh = () => `sweep-${Math.random().toString(36).slice(2, 8)}@example.test`;
    const variants = (email: string) => [
      email,
      ` ${email}`,
      `${email} `,
      email.toUpperCase(),
      `${email}\u200b`,
      `${"a".repeat(300)}${email}`,
      email.replace("@", "@İ"),
    ];
    const shape = async (res: Response) => {
      const text = await res.text();
      let keys: string[];
      try {
        keys = Object.keys(JSON.parse(text) as object).sort();
      } catch {
        keys = ["<not json>"];
      }
      const cookies = res.headers
        .getSetCookie()
        .map((c) => c.split("=")[0])
        .sort();
      return JSON.stringify([res.status, keys, cookies]);
    };
    const calls = {
      "sign-up": (email: string, ip: string) =>
        post(
          "/sign-up/email",
          { name: "x", email, password: "a-long-test-password" },
          { "x-shoko-client-ip": ip },
        ),
      "sign-in": (email: string, ip: string) =>
        post(
          "/sign-in/email",
          { email, password: "a-wrong-password" },
          { "x-shoko-client-ip": ip },
        ),
      resend: (email: string, ip: string) =>
        post("/send-verification-email", { email }, { "x-shoko-client-ip": ip }),
      reset: (email: string, ip: string) =>
        post("/request-password-reset", { email }, { "x-shoko-client-ip": ip }),
    };
    let n = 0;
    for (const [name, call] of Object.entries(calls)) {
      for (let v = 0; v < variants("x@y.z").length; v++) {
        // Every address starts each variant with fresh budgets (a fixed budget per address
        // is the same for every state; earlier variants must not have spent some of them).
        await h.db.delete(schema.counters);
        const answers: string[] = [];
        for (const base of [verified, pending, fresh()]) {
          answers.push(await shape(await call(variants(base)[v]!, `10.97.${n++ % 250}.${v}`)));
        }
        expect(new Set(answers).size, `${name} variant ${v}: ${answers.join(" | ")}`).toBe(1);
      }
    }
    // About 90 requests: well over the 30 s default on a slow runner (review 5).
  }, 120_000);
});
