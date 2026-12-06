import { randomBytes } from "node:crypto";
import { vi } from "vitest";
import { createAuth, type Auth } from "@shoko/auth";
import type { EmailMessage } from "@shoko/auth/email";
import { parseConfig, type Config } from "@shoko/config";
import { setupTestDatabase } from "@shoko/db/testing";
import type { DashboardContext } from "../lib/dashboard/context";
import { planMemberLimit } from "../lib/member-limit";

export const WEB = "http://web.test";

/**
 * Press Allow on the consent page, as the browser holding `cookie`: the page names the
 * organization it shows, which is the session's active one (an Allow that names none is
 * refused).
 */
export async function allowConsent(auth: Auth, cookie: string, oauthQuery: string) {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return auth.handler(
    new Request(`${WEB}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        cookie,
        "x-shoko-organization": String(session?.session.activeOrganizationId ?? ""),
      },
      body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
    }),
  );
}

/**
 * A real Postgres, a real Better Auth, and mocked jobs (the worker is not under test).
 * `enforceMemberLimit` runs the plan's member limit (#375) as if its switch were on; without
 * it, the limit is as production has it (`FREE_MEMBER_LIMIT_ON`).
 */
export async function setupDashboardTest(
  extraEnv: Record<string, string> = {},
  options: { enforceMemberLimit?: boolean } = {},
) {
  const t = await setupTestDatabase();
  // Better Auth seeds the MCP resource row once per instance: clear tables first.
  await t.truncateAll();
  const config: Config = parseConfig({
    DATABASE_URL: "postgres://unused/unused",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
    WORKER_SHARED_SECRET: "test-worker-secret-0001",
    WEB_PUBLIC_URL: WEB,
    MCP_PUBLIC_URL: "http://localhost:3998",
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    ...extraEnv,
  });
  // Every email Better Auth sends lands here; tests read links from it (no bypass exists).
  const outbox: EmailMessage[] = [];
  const auth: Auth = createAuth({
    config,
    db: t.db,
    nextjs: false,
    sendEmail: async (message) => {
      outbox.push(message);
    },
    memberLimit: planMemberLimit(t.db, options.enforceMemberLimit),
  });
  const jobs = {
    enqueueSync: vi.fn(async () => undefined),
    enqueueLibraryDeletion: vi.fn(async () => undefined),
    enqueueConnectionRevocation: vi.fn(async () => undefined),
  };

  interface Person {
    userId: string;
    email: string;
    /** The personal organization created at sign-up. */
    organizationId: string;
    headers: Headers;
  }

  /** The last link in the last email to `email` whose link contains `marker`. */
  function linkFor(email: string, marker: string): string {
    const message = outbox.filter((m) => m.to === email && m.text.includes(marker)).pop();
    const link = message?.text.match(/https?:\/\/\S+/g)?.find((u) => u.includes(marker));
    if (!link) throw new Error(`no email to ${email} with a ${marker} link`);
    return link;
  }

  const cookieOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

  /** The cookies each sign-up handed its browser (the sign-up secret, F1), by address. */
  const signUpCookies = new Map<string, string>();

  /**
   * Open the verification link from the outbox in the browser that signed up (its sign-up
   * cookie, F1), as the person would; returns the session cookie. Pass `cookie` to open it
   * in another browser.
   */
  async function verifyEmail(email: string, cookie = signUpCookies.get(email)): Promise<string> {
    const res = await auth.handler(
      new Request(linkFor(email, "/verify-email"), {
        redirect: "manual",
        headers: cookie ? { cookie } : {},
      }),
    );
    if (res.status >= 400) throw new Error(`verify-email failed: ${res.status}`);
    const session = cookieOf(res);
    if (!session.includes("session_token")) {
      throw new Error(`verify-email did not sign in: ${res.headers.get("location")}`);
    }
    return session;
  }

  async function signIn(email: string, password = "a-long-test-password"): Promise<string> {
    const res = await auth.handler(
      new Request(`${WEB}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ email, password }),
      }),
    );
    if (!res.ok) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
    return cookieOf(res);
  }

  /** Sign up through Better Auth without verifying: an account with no session (N1). */
  async function signUpUnverified(
    name: string,
    password = "a-long-test-password",
    email = `${name.toLowerCase()}-${randomBytes(3).toString("hex")}@example.test`,
  ): Promise<string> {
    const res = await auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ name, email, password }),
      }),
    );
    if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
    signUpCookies.set(email, cookieOf(res));
    return email;
  }

  /**
   * Sign up through Better Auth and verify the email by opening the link it sent, which
   * also signs in (there is no session before verification, N1).
   */
  async function signUp(name: string): Promise<Person> {
    const email = await signUpUnverified(name);
    const cookie = await verifyEmail(email);
    const headers = new Headers({ cookie, origin: WEB });
    const session = await auth.api.getSession({ headers });
    return {
      userId: session!.user.id,
      email,
      organizationId: session!.session.activeOrganizationId as string,
      headers,
    };
  }

  /**
   * Add a person to an organization the way production does, through Better Auth (the
   * server-only addMember API), so the organization hooks run. Prefer this over the
   * plain-insert `fixtures().member`, which skips them (no Everyone membership).
   */
  async function join(person: Person, organizationId: string, role: "admin" | "member") {
    await auth.api.addMember({ body: { userId: person.userId, organizationId, role } });
  }

  /** Accept an invitation as `person`, through Better Auth's endpoint. */
  async function acceptInvitation(person: Person, invitationId: string) {
    await auth.api.acceptInvitation({ headers: person.headers, body: { invitationId } });
  }

  function ctxFor(person: Person, organizationId = person.organizationId): DashboardContext {
    return {
      db: t.db,
      config,
      auth,
      headers: person.headers,
      actor: { userId: person.userId, organizationId },
      jobs,
    };
  }

  return {
    t,
    db: t.db,
    config,
    auth,
    jobs,
    outbox,
    linkFor,
    signUpCookies,
    cookieOf,
    verifyEmail,
    signIn,
    signUp,
    signUpUnverified,
    join,
    acceptInvitation,
    ctxFor,
  };
}
