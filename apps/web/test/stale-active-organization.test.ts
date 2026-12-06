/**
 * Production check 2026-11-22: a person removed from the organization their session had
 * active (or whose organization was deleted) opened /app/settings. The layout redirected to
 * /no-organization, but the page, rendered in parallel, threw "You are not a member of this
 * organization." and Next logged it as an uncaught server error (ERROR). The dashboard
 * context now sends such a session to /no-organization before any page or action runs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import type * as ConfigModule from "@shoko/config";
import type * as DbModule from "@shoko/db";
import type * as WebAuthModule from "../lib/auth";
import { setupDashboardTest } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;

const current = vi.hoisted(() => ({
  h: null as null | Harness,
  headers: new Headers(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => current.headers }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { redirectTo: url });
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("../lib/auth", async (original) => ({
  ...(await original<typeof WebAuthModule>()),
  getAuth: () => current.h!.auth,
}));
vi.mock("@shoko/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  getDb: () => current.h!.db,
}));
vi.mock("@shoko/config", async (original) => ({
  ...(await original<typeof ConfigModule>()),
  getConfig: () => current.h!.config,
}));

const { getDashboardContext, getAccountContext } = await import("../lib/dashboard/server");

const redirectOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { redirectTo?: string }) => e.redirectTo ?? `threw: ${String(e)}`,
  );

let h: Harness;
beforeEach(async () => {
  h = await setupDashboardTest();
  current.h = h;
});

describe("a session whose active organization is no longer theirs", () => {
  it("goes to /no-organization instead of rendering the page", async () => {
    const owner = await h.signUp("Owner");
    const member = await h.signUp("Member");
    await h.join(member, owner.organizationId, "member");
    await h.auth.api.setActiveOrganization({
      headers: member.headers,
      body: { organizationId: owner.organizationId },
    });
    current.headers = member.headers;
    const ok = await getDashboardContext("/app/settings");
    expect(ok.actor.organizationId).toBe(owner.organizationId);

    // Removed while the session still points at the organization.
    await h.db
      .delete(schema.members)
      .where(
        and(
          eq(schema.members.userId, member.userId),
          eq(schema.members.organizationId, owner.organizationId),
        ),
      );
    expect(await redirectOf(getDashboardContext("/app/settings"))).toBe("/no-organization");
    // Account actions still work without an organization.
    const account = await getAccountContext();
    expect(account.actor.userId).toBe(member.userId);
  });
});
