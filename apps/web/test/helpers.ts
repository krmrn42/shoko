import { randomBytes } from "node:crypto";
import { vi } from "vitest";
import { createAuth, type Auth } from "@shoko/auth";
import { parseConfig, type Config } from "@shoko/config";
import { setupTestDatabase } from "@shoko/db/testing";
import type { DashboardContext } from "../lib/dashboard/context";

export const WEB = "http://web.test";

/** A real Postgres, a real Better Auth, and mocked jobs (the worker is not under test). */
export async function setupDashboardTest() {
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
  });
  const auth: Auth = createAuth({ config, db: t.db, nextjs: false });
  const jobs = {
    enqueueSync: vi.fn(async () => undefined),
    enqueueLibraryDeletion: vi.fn(async () => undefined),
  };

  interface Person {
    userId: string;
    email: string;
    /** The personal organization created at sign-up. */
    organizationId: string;
    headers: Headers;
  }

  async function signUp(name: string): Promise<Person> {
    const email = `${name.toLowerCase()}-${randomBytes(3).toString("hex")}@example.test`;
    const res = await auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ name, email, password: "a-long-test-password" }),
      }),
    );
    if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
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

  return { t, db: t.db, config, auth, jobs, signUp, join, acceptInvitation, ctxFor };
}
