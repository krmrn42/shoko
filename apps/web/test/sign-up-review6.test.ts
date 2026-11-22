/**
 * Review 6 of the sign-up fixes:
 *
 * - F1: `addressKey` refused addresses over 320 characters, every caller then let Better
 *   Auth go on, and Better Auth's z.email() has no cap: such sign-ups, resends and resets
 *   were served with no limit. Now an address Shoko cannot key is refused (fail closed).
 * - F2: a failed send gave back the sign-up slots although the account existed, and an
 *   address the provider refuses outright made every sign-up free. Now only the email
 *   budgets are given back, such accounts are deleted, and a network is stopped after a few.
 * - F3: on the re-claim path a failed send skipped the cookie and the refund, so a pending
 *   address answered differently while the provider failed. Now all paths answer alike.
 * - Hardening: account age for anti-abuse checks counts from verification; the invitation
 *   recipient budget is keyed like the others.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createAuth, type Auth } from "@shoko/auth";
import { addressKey } from "@shoko/auth/address";
import { EmailSendError } from "@shoko/auth/email";
import { invitationEmailRefusal } from "@shoko/auth/limits";
import { schema } from "@shoko/db";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
let auth: Auth;
const outbox: { to: string; text: string }[] = [];
let failure: "none" | "all" | "refused-only" = "none";
beforeAll(async () => {
  h = await setupDashboardTest();
  auth = createAuth({
    config: h.config,
    db: h.db,
    nextjs: false,
    originCheck: true,
    sleep: async () => undefined,
    sendEmail: async (m) => {
      if (failure === "all" || (failure === "refused-only" && m.to.includes("refused"))) {
        throw new EmailSendError("Resend rejected the email (422)", { status: 422, outage: false });
      }
      outbox.push(m);
    },
  });
});

const call = (path: string, body: unknown, ip: string, headers: Record<string, string> = {}) =>
  auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        "x-shoko-client-ip": ip,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
const rows = async <T>(q: ReturnType<typeof sql>) => (await h.db.execute(q)).rows as T[];
async function snapshot() {
  const q = async (text: string) => JSON.stringify((await h.db.execute(sql.raw(text))).rows);
  return {
    counters: await q("select key, count from counters order by key"),
    users: await q("select id, email, name, email_verified from users order by id"),
    accounts: await q("select id, user_id, password from accounts order by id"),
    proofs: await q("select * from sign_up_proofs order by user_id"),
    verifications: await q("select identifier, value from verifications order by identifier"),
    emails: outbox.length,
  };
}

describe("F1: an address Shoko cannot key is refused, never served unlimited", () => {
  it("the reviewer's long addresses: refused on every endpoint, nothing done", async () => {
    const before = await snapshot();
    for (let i = 0; i < 12; i++) {
      const email = `${"a".repeat(260)}${i}-${Date.now()}@example.com`;
      for (const path of [
        "/sign-up/email",
        "/send-verification-email",
        "/request-password-reset",
        "/sign-in/email",
      ]) {
        const res = await call(path, { name: "x", email, password: "long-enough-pw" }, "10.71.0.1");
        expect(res.status, path).toBe(400);
        expect(((await res.json()) as { code: string }).code, path).toBe("INVALID_EMAIL");
      }
    }
    expect(await snapshot()).toEqual(before);
  });

  it("generated inputs: either refused with nothing done, or keyed and counted", async () => {
    // A small seeded generator: lengths around the cap, Unicode look-alikes, spaces, case.
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const parts = ["a", "K", "K", "ſ", ".", "+", "-", "_", " ", "İ", "é", "'", '"'];
    const inputs: string[] = [];
    for (let i = 0; i < 48; i++) {
      const localLength = [1, 5, 60, 64, 65, 200, 240, 250][rnd(8)]!;
      let local = "";
      while (local.length < localLength) local += parts[rnd(parts.length)]!;
      const domain = [
        "corp.test",
        "CORP.TEST",
        "xn--bcher-kva.example",
        "bücher.example",
        "1.2.3.4",
      ][rnd(5)]!;
      inputs.push(`${local}${i}@${domain}`);
    }
    let n = 0;
    for (const input of inputs) {
      const key = addressKey(input);
      for (const path of [
        "/sign-up/email",
        "/send-verification-email",
        "/request-password-reset",
      ]) {
        const ip = `10.72.${Math.floor(n / 250)}.${n++ % 250}`;
        const before = await snapshot();
        const res = await call(path, { name: "x", email: input, password: "long-enough-pw" }, ip);
        if (key === null) {
          expect(res.status, `${path} ${JSON.stringify(input)}`).toBe(400);
          expect(await snapshot(), `${path} ${JSON.stringify(input)}`).toEqual(before);
        } else {
          expect(res.status, `${path} ${JSON.stringify(input)}`).toBeLessThan(500);
          const kind = {
            "/sign-up/email": "signup",
            "/send-verification-email": "resend",
            "/request-password-reset": "reset",
          }[path];
          const counted = await rows<{ n: number }>(
            sql`select count(*)::int as n from counters where key = ${`${kind}-email:${key}`} and count > 0`,
          );
          expect(counted[0]!.n, `${path} ${JSON.stringify(input)} counted`).toBe(1);
        }
      }
    }
  }, 300_000);
});

describe("F2: a failed send gives back only the email budgets", () => {
  it("addresses the provider refuses: no accounts kept, slots kept, the network stopped", async () => {
    failure = "refused-only";
    try {
      const ip = "10.73.0.1";
      const statuses: number[] = [];
      for (let i = 0; i < 15; i++) {
        const email = `refused-${i}-${Date.now()}@corp.test`;
        statuses.push(
          (await call("/sign-up/email", { name: "x", email, password: "long-enough-pw" }, ip))
            .status,
        );
      }
      // Three rejected addresses, then the network's sign-ups are refused.
      expect(statuses.slice(0, 3)).toEqual([503, 503, 503]);
      expect(new Set(statuses.slice(3))).toEqual(new Set([429]));
      const kept = await rows<{ n: number }>(
        sql`select count(*)::int as n from users where email like 'refused-%'`,
      );
      expect(kept[0]!.n).toBe(0);
      const slot = await rows<{ count: string }>(
        sql`select count from counters where key like ${"signup-ip:10.73.0.1%"}`,
      );
      expect(Number(slot[0]!.count)).toBe(3);
      // The same network's ordinary sign-ups are refused for the hour too.
      const ok = await call(
        "/sign-up/email",
        { name: "x", email: `ok-${Date.now()}@corp.test`, password: "long-enough-pw" },
        ip,
      );
      expect(ok.status).toBe(429);
    } finally {
      failure = "none";
    }
  });
});

describe("F3: while sends fail, every address state answers alike", () => {
  it("fresh, pending and verified: same status, body, cookie and counters", async () => {
    const verified = await h.signUp("SendFail");
    const pending = `pend-${Date.now()}@corp.test`;
    await call(
      "/sign-up/email",
      { name: "P", email: pending, password: "long-enough-pw" },
      "10.74.0.9",
    );
    failure = "all";
    try {
      const answers: string[] = [];
      for (const [i, email] of [
        `fresh-${Date.now()}@corp.test`,
        pending,
        verified.email,
      ].entries()) {
        await h.db.delete(schema.counters);
        const ip = `10.74.0.${i + 1}`;
        const res = await call(
          "/sign-up/email",
          { name: "x", email, password: "another-long-pw" },
          ip,
        );
        const counters = await rows<{ key: string; count: string }>(
          // The global brake counts only sign-ups that create or re-claim an account (N6); it is
          // never visible to a client, so it is left out of the comparison.
          sql`select key, count from counters where count > 0 and key <> 'signup-global' order by key`,
        );
        answers.push(
          JSON.stringify([
            res.status,
            ((await res.json()) as { code: string }).code,
            res.headers
              .getSetCookie()
              .map((c) => c.split("=")[0])
              .sort(),
            counters.map(
              (c) => `${c.key.replace(email, "<address>").replace(ip, "<ip>")}=${c.count}`,
            ),
          ]),
        );
      }
      expect(answers[1]).toBe(answers[0]);
      expect(answers[2]).toBe(answers[0]);
      expect(JSON.parse(answers[0]!)[0]).toBe(503);
    } finally {
      failure = "none";
    }
  });
});

describe("hardening", () => {
  it("account age counts from verification", async () => {
    const email = await h.signUpUnverified("Parked");
    await h.db
      .update(schema.users)
      .set({ createdAt: new Date(Date.now() - 10 * 86_400_000) })
      .where(eq(schema.users.email, email));
    await h.verifyEmail(email);
    const [row] = await h.db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(Date.now() - row!.createdAt.getTime()).toBeLessThan(60_000);
  });

  it("the invitation recipient budget is keyed like the others", async () => {
    const to = `kate-${Date.now()}@corp.test`;
    const kelvin = to.replace("k", "K");
    const base = { senderId: "s", senderCreatedAt: new Date(0), organizationId: "o" };
    expect(await invitationEmailRefusal(h.db, { ...base, to: kelvin })).toBe("recipient");
    const spent = await rows<{ n: number }>(
      sql`select count(*)::int as n from counters where key = ${`invite-to:${to}`}`,
    );
    expect(spent[0]!.n).toBe(0);
    expect(
      await invitationEmailRefusal(h.db, { ...base, organizationId: "o2", senderId: "s2", to }),
    ).toBeNull();
  });
});
