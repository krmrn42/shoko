/**
 * Second security review N5: invitations were an unlimited email relay with attacker-chosen
 * text (the organization's name in the subject), and one provider 429 from a burst of
 * invitations opened a 60-second outage that blocked sign-up, verification and password
 * reset for everyone. Both reviewer proofs of concept are reproduced here as regressions.
 */
import { randomBytes } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createAuth, type Auth } from "@shoko/auth";
import { EmailSendError, type EmailMessage } from "@shoko/auth/email";
import {
  INVITATION_EMAILS_PER_MINUTE,
  INVITATION_EMAILS_PER_NEW_SENDER_PER_DAY,
  INVITATION_EMAILS_PER_ORG_PER_HOUR,
  INVITATION_EMAILS_PER_RECIPIENT_PER_DAY,
  INVITATION_EMAILS_PER_SENDER_PER_HOUR,
} from "@shoko/auth/limits";
import { parseConfig, type Config } from "@shoko/config";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { setupTestDatabase } from "@shoko/db/testing";
import type { DashboardContext } from "../lib/dashboard/context";
import { inviteMember } from "../lib/dashboard/members";
import { renameOrganization } from "../lib/dashboard/organization";

const WEB = "http://web.test";
const PASSWORD = "a-long-test-password";
const DAY = 24 * 60 * 60_000;

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
let config: Config;
let auth: Auth;
const outbox: EmailMessage[] = [];
/** The provider: answers 429 above `perSecond` sends a second when set. */
let perSecond: number | null = null;
let stamps: number[] = [];

beforeAll(async () => {
  t = await setupTestDatabase();
  await t.truncateAll();
  config = parseConfig({
    DATABASE_URL: "postgres://unused/unused",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
    WORKER_SHARED_SECRET: "test-worker-secret-0001",
    WEB_PUBLIC_URL: WEB,
    MCP_PUBLIC_URL: "http://localhost:3998",
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  });
  auth = createAuth({
    config,
    db: t.db,
    nextjs: false,
    sendEmail: async (message) => {
      const now = Date.now();
      stamps = stamps.filter((s) => now - s < 1000);
      stamps.push(now);
      if (perSecond !== null && stamps.length > perSecond) {
        throw new EmailSendError("Resend rejected the email (429)", { status: 429, outage: true });
      }
      outbox.push(message);
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 50))),
  });
});

beforeEach(async () => {
  perSecond = null;
  stamps = [];
  outbox.length = 0;
  await t.db.delete(schema.counters);
});

const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify(body),
    }),
  );

const fresh = (name: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${randomBytes(3).toString("hex")}@example.test`;

/** A verified, signed-in account; `ageDays` backdates it. */
async function person(name: string, ageDays = 0): Promise<DashboardContext & { email: string }> {
  const email = fresh(name);
  // The link verifies in the browser that signed up: send the sign-up's cookie (F1).
  const signUpCookie = (await post("/sign-up/email", { name, email, password: PASSWORD })).headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const link = outbox
    .filter((m) => m.to === email)
    .pop()!
    .text.match(/https?:\/\/\S+verify-email\S+/)![0];
  const res = await auth.handler(
    new Request(link, { redirect: "manual", headers: { cookie: signUpCookie } }),
  );
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const headers = new Headers({ cookie, origin: WEB });
  const session = (await auth.api.getSession({ headers }))!;
  if (ageDays > 0) {
    await t.db
      .update(schema.users)
      .set({ createdAt: new Date(Date.now() - ageDays * DAY) })
      .where(eq(schema.users.id, session.user.id));
  }
  await t.db.delete(schema.counters);
  outbox.length = 0;
  return {
    email,
    db: t.db,
    config,
    auth,
    headers,
    actor: {
      userId: session.user.id,
      organizationId: session.session.activeOrganizationId as string,
    },
    jobs: {
      enqueueSync: vi.fn(),
      enqueueLibraryDeletion: vi.fn(),
      enqueueConnectionRevocation: vi.fn(),
    },
  };
}

const invite = (ctx: DashboardContext, email: string) =>
  inviteMember(ctx, { email, role: "member" });

describe("invitation email volume (N5)", () => {
  it("the reviewer's spammer: one address gets at most 3 invitation emails a day; a new account sends 5", async () => {
    const spammer = await person("Spammer");
    const target = "target@victim.example";
    const results = [];
    for (let i = 0; i < 30; i++) results.push(await invite(spammer, target));
    const toTarget = outbox.filter((m) => m.to === target).length;
    expect(toTarget).toBeLessThanOrEqual(INVITATION_EMAILS_PER_RECIPIENT_PER_DAY);
    // Every invitation still exists and has a link; the later ones say they were not emailed.
    expect(results.every((r) => r.link.includes("/accept-invitation/"))).toBe(true);
    expect(results.at(-1)!.emailed).toBe(false);
    // (Better Auth itself caps pending invitations per organization at 100.)
    for (let i = 0; i < 60; i++) await invite(spammer, `t${i}@victim.example`);
    // An account younger than a day sends at most 5 invitation emails, all recipients together.
    expect(outbox.length).toBeLessThanOrEqual(INVITATION_EMAILS_PER_NEW_SENDER_PER_DAY);
  });

  it("an established sender: 20 an hour", async () => {
    const sender = await person("Established", 3);
    const emailed = [];
    for (let i = 0; i < INVITATION_EMAILS_PER_SENDER_PER_HOUR + 2; i++) {
      emailed.push((await invite(sender, fresh(`r${i}`))).emailed);
    }
    expect(emailed.filter(Boolean)).toHaveLength(INVITATION_EMAILS_PER_SENDER_PER_HOUR);
    expect(emailed.at(-1)).toBe(false);
  });

  it("an organization: 20 an hour across its senders", async () => {
    const owner = await person("Owner", 3);
    const admin = await person("Admin", 3);
    await auth.api.addMember({
      body: {
        userId: admin.actor.userId,
        organizationId: owner.actor.organizationId,
        role: "admin",
      },
    });
    const adminHere = {
      ...admin,
      actor: { ...admin.actor, organizationId: owner.actor.organizationId },
    };
    let emailed = 0;
    for (let i = 0; i < 15; i++) {
      if ((await invite(owner, fresh(`o${i}`))).emailed) emailed++;
      if ((await invite(adminHere, fresh(`a${i}`))).emailed) emailed++;
    }
    expect(emailed).toBe(INVITATION_EMAILS_PER_ORG_PER_HOUR);
  });

  it("everyone together: 30 a minute, so account emails keep the provider's capacity", async () => {
    const sender = await person("Global", 3);
    await consumeCounter(t.db, {
      key: "invite-global",
      windowMs: 60_000,
      max: INVITATION_EMAILS_PER_MINUTE,
      amount: INVITATION_EMAILS_PER_MINUTE,
    });
    expect((await invite(sender, fresh("late"))).emailed).toBe(false);
    expect(outbox).toHaveLength(0);
  });
});

describe("invitation email content (N5)", () => {
  it("has a fixed subject and shows names as quoted, defused, capped text", async () => {
    const spammer = await person(`Mallory <https://evil.example/login> ${"x".repeat(40)}`);
    await renameOrganization(spammer, "Locked! See https://evil.example or help@evil.example");
    const target = fresh("victim");
    await invite(spammer, target);
    const [message] = outbox.filter((m) => m.to === target);
    expect(message!.subject).toBe("You are invited to an organization on Shoko");
    expect(message!.text).not.toMatch(/https?:\/\/evil|evil\.example|@evil/);
    expect(message!.text).toContain(
      'Organization name: "Locked! See https[:][/][/]evil[.]example or help[@]evil[.]example"',
    );
    // Cut to 60 characters (before defusing), angle brackets dropped.
    expect(message!.text).toContain(
      `Invited by: "Mallory https[:][/][/]evil[.]example[/]login ${"x".repeat(24)}…"`,
    );
    expect(message!.text).toContain("typed by the person who sent the invitation");
    // The only link is Shoko's own.
    expect(message!.text.match(/https?:\/\/\S+/g)).toEqual([
      expect.stringMatching(new RegExp(`^${WEB}/accept-invitation/`)),
    ]);
  });
});

describe("a provider 429 on invitations is the sender's problem (N5)", () => {
  it("the reviewer's outage: a burst of invitations no longer blocks sign-up and reset for everyone", async () => {
    const attacker = await person("Burst", 3);
    perSecond = 2;
    const results = await Promise.allSettled(
      [0, 1, 2, 3, 4].map((i) => invite(attacker, fresh(`x${i}`))),
    );
    // Every invitation is created; some were not emailed.
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    // A stranger, a second later.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const signUp = await post("/sign-up/email", {
      name: "B",
      email: fresh("stranger"),
      password: PASSWORD,
    });
    expect(signUp.status).toBe(200);
    const reset = await post("/request-password-reset", { email: attacker.email });
    expect(reset.status).toBe(200);
  });

  it("a 429 pauses that organization's invitation emails for a minute, not anyone else's", async () => {
    const throttled = await person("Throttled", 3);
    const other = await person("Other", 3);
    perSecond = 0;
    expect((await invite(throttled, fresh("first"))).emailed).toBe(false);
    perSecond = null;
    expect((await invite(throttled, fresh("second"))).emailed).toBe(false);
    expect((await invite(other, fresh("elsewhere"))).emailed).toBe(true);
  });
});
