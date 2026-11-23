/**
 * Launch gap C: when an email does not go out (Resend down or refusing), people see a retry
 * message instead of "check your email" or a 500, the log line carries no address, and the
 * answer does not tell a registered address from an unknown one. Second review N5: account
 * emails retry, only their own repeated failures declare an outage, and invitations never
 * fail the request or block account emails.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createAuth, EMAIL_NOT_SENT_MESSAGE, type Auth } from "@shoko/auth";
import { AUTH_FAILURES_FOR_OUTAGE } from "@shoko/auth/email-delivery";
import { EmailSendError, sendEmail, type EmailMessage } from "@shoko/auth/email";
import { parseConfig, type Config } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import type { DashboardContext } from "../lib/dashboard/context";
import { inviteMember } from "../lib/dashboard/members";

const WEB = "http://web.test";
const PASSWORD = "a-long-test-password";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
let config: Config;
let auth: Auth;
const outbox: EmailMessage[] = [];
/** What the next sends fail with; null delivers to the outbox. */
let failWith: Error | null = null;
/** Every line the auth logger wrote, unredacted (as outside production). */
const logLines: string[] = [];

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
    // Warn and up: Better Auth's own info line about sign-ups for existing addresses quotes
    // the address and is redacted in production by the logger (I7), not by this change.
    logger: createLogger("auth", "warn", {}, (line) => logLines.push(line), { redact: false }),
    sendEmail: async (message) => {
      if (failWith) throw failWith;
      outbox.push(message);
    },
    // Account emails retry with a short backoff; no need to wait for it here.
    sleep: async () => undefined,
  });
});

beforeEach(async () => {
  failWith = null;
  logLines.length = 0;
  // Each test starts outside an outage window.
  await t.db.delete(schema.counters);
});

const resendDown = () =>
  new EmailSendError("Resend rejected the email (503)", { status: 503, outage: true });

const post = (path: string, body: unknown, cookie?: string) =>
  auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );

const fresh = (name: string) => `${name}-${randomBytes(3).toString("hex")}@example.test`;

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/** A verified, signed-in account (emails delivered while it is created). */
async function verifiedPerson(name: string) {
  const email = fresh(name);
  // The sign-up's cookie: the link verifies in the browser that signed up (F1).
  const signUpCookie = cookieOf(await post("/sign-up/email", { name, email, password: PASSWORD }));
  const link = outbox
    .filter((m) => m.to === email)
    .pop()!
    .text.match(/https?:\/\/\S+verify-email\S+/)![0];
  const cookie = cookieOf(
    await auth.handler(
      new Request(link, { redirect: "manual", headers: { cookie: signUpCookie } }),
    ),
  );
  const headers = new Headers({ cookie, origin: WEB });
  const session = (await auth.api.getSession({ headers }))!;
  return {
    email,
    headers,
    ctx: {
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
    } satisfies DashboardContext,
  };
}

/** The retry answer, and nothing in the log that names `addresses`. */
async function expectRetry(res: Response, ...addresses: string[]) {
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "EMAIL_NOT_SENT", message: EMAIL_NOT_SENT_MESSAGE });
  expectCleanLog(...addresses);
}

function expectCleanLog(...addresses: string[]) {
  const log = logLines.join("\n");
  for (const address of addresses) {
    expect(log).not.toContain(address);
    expect(log).not.toContain(address.split("@")[0]);
  }
}

describe("a send that fails", () => {
  it("password reset: the retry message, and the log line has no address", async () => {
    const person = await verifiedPerson("reset");
    failWith = resendDown();
    await expectRetry(await post("/request-password-reset", { email: person.email }), person.email);
    const line = logLines.map((l) => JSON.parse(l)).find((l) => l.message === "email not sent");
    expect(line).toMatchObject({
      severity: "ERROR",
      kind: "password-reset",
      outage: true,
      declaredOutage: false,
      attempts: 3,
      status: 503,
      reason: "Resend rejected the email (503)",
    });
  });

  it("never logs an unknown error's message, which might quote the address", async () => {
    const person = await verifiedPerson("leaky");
    failWith = new Error(`mailbox ${person.email} rejected`);
    await expectRetry(await post("/request-password-reset", { email: person.email }), person.email);
    expect(logLines.join("\n")).toContain('"reason":"Error"');
  });

  it("sign-up: the same answer for a new and a registered address", async () => {
    const known = await verifiedPerson("known");
    failWith = resendDown();
    const newcomer = fresh("newcomer");
    const a = await post("/sign-up/email", { name: "N", email: newcomer, password: PASSWORD });
    await t.db.delete(schema.counters); // leave the outage window: test the second path itself
    const b = await post("/sign-up/email", { name: "K", email: known.email, password: PASSWORD });
    await expectRetry(a, newcomer, known.email);
    await expectRetry(b, newcomer, known.email);
  });

  it("verification link resend (public endpoint): the retry message", async () => {
    const email = fresh("unverified");
    await post("/sign-up/email", { name: "U", email, password: PASSWORD });
    failWith = resendDown();
    await expectRetry(await post("/send-verification-email", { email }), email);
  });

  it("invitation: created anyway, the dashboard says it was not emailed, no outage", async () => {
    const owner = await verifiedPerson("owner");
    failWith = resendDown();
    const invitee = fresh("invitee");
    const invite = await inviteMember(owner.ctx, { email: invitee, role: "member" });
    expect(invite).toMatchObject({ emailed: false, link: expect.stringContaining(invite.id) });
    expectCleanLog(invitee, owner.email);
    // Invitations never declare an outage: account emails go on.
    failWith = null;
    expect((await post("/request-password-reset", { email: fresh("someone") })).status).toBe(200);
    // Once email works again, inviting again sends it (the invitation is reused).
    await inviteMember(owner.ctx, { email: invitee, role: "member" });
    expect(outbox.filter((m) => m.to === invitee)).toHaveLength(1);
  });

  it("a failure that may pass is retried: a 429 then a success sends the email", async () => {
    let failures = 2;
    const sleeps: number[] = [];
    const retrying = createAuth({
      config,
      db: t.db,
      nextjs: false,
      logger: createLogger("auth", "warn", {}, (line) => logLines.push(line), { redact: false }),
      sendEmail: async (message) => {
        if (failures-- > 0) {
          throw new EmailSendError("Resend rejected the email (429)", {
            status: 429,
            outage: true,
            retryAfterMs: 1000,
          });
        }
        outbox.push(message);
      },
      sleep: async (ms) => void sleeps.push(ms),
    });
    const email = fresh("retried");
    const res = await retrying.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ name: "R", email, password: PASSWORD }),
      }),
    );
    expect(res.status).toBe(200);
    expect(sleeps).toEqual([1000, 1000]);
    expect(outbox.filter((m) => m.to === email)).toHaveLength(1);
    expect(logLines.join("\n")).not.toContain("email not sent");
  });
});

/** Fail account emails until the provider is declared down (each sign-up sends one). */
async function declareOutage() {
  failWith = resendDown();
  for (let i = 0; i < AUTH_FAILURES_FOR_OUTAGE; i++) {
    await post("/sign-up/email", { name: "F", email: fresh("failing"), password: PASSWORD });
  }
}

describe("no existence oracle while email is down", () => {
  it("one failed send does not declare an outage; repeated ones do", async () => {
    const person = await verifiedPerson("single");
    failWith = resendDown();
    await expectRetry(await post("/request-password-reset", { email: person.email }), person.email);
    failWith = null;
    expect((await post("/request-password-reset", { email: fresh("next") })).status).toBe(200);
  });

  it("once declared, an unknown address gets the same answer as a failed known one", async () => {
    const person = await verifiedPerson("oracle");
    await declareOutage();
    const known = await post("/request-password-reset", { email: person.email });
    // Email works again for this instance, but the outage window is shared and still open.
    failWith = null;
    const unknown = await post("/request-password-reset", { email: fresh("unknown") });
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    // When the window has passed, an unknown address gets the usual answer again.
    await t.db.delete(schema.counters);
    expect((await post("/request-password-reset", { email: fresh("later") })).status).toBe(200);
  });

  it("during the window sign-up creates nothing", async () => {
    await declareOutage();
    failWith = null;
    const email = fresh("blocked");
    await expectRetry(
      await post("/sign-up/email", { name: "B", email, password: PASSWORD }),
      email,
    );
    expect(await t.db.select().from(schema.users).where(eq(schema.users.email, email))).toEqual([]);
  });

  it("a refusal of one message (Resend 422) does not stop email for everyone", async () => {
    const person = await verifiedPerson("bounce");
    failWith = new EmailSendError("Resend rejected the email (422)", {
      status: 422,
      outage: false,
    });
    await expectRetry(await post("/request-password-reset", { email: person.email }), person.email);
    failWith = null;
    expect((await post("/request-password-reset", { email: fresh("other") })).status).toBe(200);
  });
});

describe("sendEmail without Resend", () => {
  afterEach(() => vi.restoreAllMocks());
  const base = {
    DATABASE_URL: "postgres://u:p@localhost/db",
    BETTER_AUTH_SECRET: "x".repeat(40),
    WORKER_SHARED_SECRET: "y".repeat(20),
  };
  const message = { to: "alice@corp.example", subject: "S", text: "secret-token" };

  it("throws, naming no address, when there is neither a key nor a console fallback", async () => {
    const config = { ...parseConfig(base), email: null, emailConsoleFallback: false } as Config;
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = await sendEmail(config, message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).outage).toBe(true);
    expect(String((error as Error).message)).not.toContain("alice");
    expect(info).not.toHaveBeenCalled();
  });

  it("turns Resend's refusals and network errors into EmailSendError without the body", async () => {
    const config = {
      ...parseConfig(base),
      email: { resendApiKey: "re_test", from: "Shoko <hello@example.test>" },
    } as Config;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response('{"message":"alice@corp.example is invalid"}', { status: 422 }),
      )
      .mockResolvedValueOnce(new Response("down", { status: 500 }))
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    const refused = (await sendEmail(config, message).catch((e: unknown) => e)) as EmailSendError;
    expect(refused).toMatchObject({ status: 422, outage: false });
    expect(refused.message).not.toContain("alice");
    expect(await sendEmail(config, message).catch((e: unknown) => e)).toMatchObject({
      status: 500,
      outage: true,
    });
    expect(await sendEmail(config, message).catch((e: unknown) => e)).toMatchObject({
      message: "Could not reach Resend",
      outage: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
