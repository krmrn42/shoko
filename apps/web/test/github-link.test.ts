/**
 * D24: linking a Shoko GitHub App installation and adding a library from it, against a real
 * database and Better Auth, with GitHub's responses recorded. The security cases:
 * the forged `installation_id` (setup URL), a replayed or foreign `state`, a person whose
 * GitHub account cannot see the installation or the repository, two organizations and one
 * installation, non-admins, and the user token never being stored. Also the webhook.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { ForbiddenError } from "@shoko/access";
import { parseConfig } from "@shoko/config";
import { pkceChallenge } from "@shoko/connectors";
import { schema } from "@shoko/db";
import type { DashboardContext } from "../lib/dashboard/context";
import { replaceCredential } from "../lib/dashboard/libraries";
import {
  completeGithubLink,
  createGithubLibrary,
  githubChoices,
  GithubLinkError,
  startGithubLink,
} from "../lib/github/link";
import {
  handleGithubWebhook,
  REPOSITORY_REMOVED,
  SUSPENDED,
  UNINSTALLED,
} from "../lib/github/webhook";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
afterAll(() => h.t.close());

const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  MCP_PUBLIC_URL: "http://localhost:3998",
  TOKEN_ENCRYPTION_KEY: h.config.tokenEncryption!.key.toString("base64"),
  GITHUB_APP_CLIENT_ID: "Iv23liTestClient",
  GITHUB_APP_CLIENT_SECRET: "client-secret-test",
  GITHUB_APP_WEBHOOK_SECRET: "w".repeat(32),
});

const USER_TOKEN = "ghu_THE_USER_TOKEN_must_never_be_stored";

interface GithubView {
  login: string;
  installations: Array<{
    id: number;
    account: string;
    suspended?: boolean;
    /** GitHub answers 403 to listing its repositories (SAML SSO not authorized). */
    forbidden?: boolean;
    repositories: Array<{ id: number; full_name: string; private?: boolean }>;
  }>;
}

/** GitHub as one person's user token sees it, recording every request. */
function github(view: GithubView) {
  const calls: Array<{ method: string; url: URL; headers: Record<string, string>; body: unknown }> =
    [];
  const fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const headers = (init?.headers as Record<string, string>) ?? {};
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method ?? "GET", url, headers, body });
    const ok = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname === "/login/oauth/access_token") {
      return ok({ access_token: USER_TOKEN, token_type: "bearer", scope: "" });
    }
    if (url.pathname === "/applications/Iv23liTestClient/token") {
      return new Response(null, { status: 204 });
    }
    if (headers.authorization !== `Bearer ${USER_TOKEN}`)
      return ok({ message: "Bad credentials" }, 401);
    if (url.pathname === "/user") return ok({ id: 4242, login: view.login });
    if (url.pathname === "/user/installations") {
      return ok({
        total_count: view.installations.length,
        installations: view.installations.map((i) => ({
          id: i.id,
          account: { login: i.account, id: i.id * 10, type: "Organization" },
          repository_selection: "selected",
          suspended_at: i.suspended ? "2026-11-01T00:00:00Z" : null,
        })),
      });
    }
    const m = /^\/user\/installations\/(\d+)\/repositories$/.exec(url.pathname);
    if (m) {
      const inst = view.installations.find((i) => i.id === Number(m[1]));
      if (!inst) return ok({ message: "Not Found" }, 404);
      if (inst.forbidden) return ok({ message: "Resource protected by SAML" }, 403);
      return ok({
        total_count: inst.repositories.length,
        repositories: inst.repositories.map((r) => ({
          ...r,
          private: r.private ?? true,
          default_branch: "main",
        })),
      });
    }
    return ok({ message: "Not Found" }, 404);
  };
  return { fetch, calls };
}

const ACME: GithubView = {
  login: "alice-gh",
  installations: [
    {
      id: 11,
      account: "acme",
      repositories: [
        { id: 501, full_name: "acme/handbook" },
        { id: 502, full_name: "acme/api" },
      ],
    },
  ],
};

async function person(name: string) {
  const p = await h.signUp(name);
  const session = await h.auth.api.getSession({ headers: p.headers });
  return { ...p, sessionId: session!.session.id };
}

function ctxOf(
  p: Awaited<ReturnType<typeof person>>,
  gh: ReturnType<typeof github>,
  organizationId = p.organizationId,
): DashboardContext {
  return {
    ...h.ctxFor(p, organizationId),
    config,
    actor: { userId: p.userId, organizationId, sessionId: p.sessionId },
    githubHttp: { fetch: gh.fetch, sleep: async () => undefined },
  };
}

/** Start a flow and return the state GitHub would hand back, and the authorize URL. */
async function start(ctx: DashboardContext, hint?: number) {
  const url = new URL(await startGithubLink(ctx, { installationHint: hint ?? null }));
  return { url, state: url.searchParams.get("state")! };
}

async function link(ctx: DashboardContext, hint?: number) {
  const { state } = await start(ctx, hint);
  return completeGithubLink(ctx, { code: "code-from-github", state });
}

beforeEach(() => h.t.truncateAll());

describe("the link flow", () => {
  it("proves access with the user's own token, revokes it, and stores no token", async () => {
    const alice = await person("Alice");
    const gh = github(ACME);
    const ctx = ctxOf(alice, gh);
    const { url, state } = await start(ctx);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("Iv23liTestClient");
    expect(url.searchParams.get("redirect_uri")).toBe("http://web.test/api/github/callback");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");

    const flowId = await completeGithubLink(ctx, { code: "code-from-github", state });
    // PKCE: the verifier sent matches the challenge in the authorization URL.
    const exchange = gh.calls.find((c) => c.url.pathname === "/login/oauth/access_token")!;
    expect(pkceChallenge((exchange.body as { code_verifier: string }).code_verifier)).toBe(
      url.searchParams.get("code_challenge"),
    );
    // The token was revoked at GitHub, and appears nowhere in the database.
    expect(gh.calls.some((c) => c.method === "DELETE")).toBe(true);
    const dump = JSON.stringify(await h.db.select().from(schema.githubLinkFlows));
    expect(dump).not.toContain(USER_TOKEN);
    expect(dump).not.toContain(state);
    const [flow] = await h.db.select().from(schema.githubLinkFlows);
    expect(flow!.codeVerifier).toBeNull();

    const choices = await githubChoices(ctx, flowId);
    expect(choices!.installations.map((i) => i.id)).toEqual([11]);

    const created = await createGithubLibrary(ctx, {
      flowId,
      installationId: "11",
      repositoryId: "502",
      ref: "release",
      everyone: true,
    });
    const [lib] = await h.db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.id, created.id));
    expect(lib).toMatchObject({
      sourceType: "github",
      name: "api",
      githubInstallationId: 11,
      githubRepositoryId: 502,
      credentialCiphertext: null,
      sourceConfig: { installationId: 11, repositoryId: 502, repo: "acme/api", ref: "release" },
    });
    const links = await h.db.select().from(schema.githubInstallations);
    expect(links).toEqual([
      expect.objectContaining({
        organizationId: alice.organizationId,
        installationId: 11,
        accountLogin: "acme",
        linkedByUserId: alice.userId,
        linkedByGithubLogin: "alice-gh",
      }),
    ]);
    expect(JSON.stringify(await h.db.select().from(schema.auditLog))).not.toContain(USER_TOKEN);
    expect(h.jobs.enqueueSync).toHaveBeenCalled();
  });

  it("never links an installation on the strength of the setup URL's installation_id", async () => {
    // Mallory installs the app on her own account (installation 666) and sends Alice a
    // setup link carrying it; or Alice's browser arrives with a forged installation_id.
    const alice = await person("Alice2");
    const ctx = ctxOf(alice, github(ACME));
    const flowId = await link(ctx, 666);
    const choices = await githubChoices(ctx, flowId);
    expect(choices!.installationHint).toBe(666);
    // Alice's GitHub account cannot see 666: it is not offered, and cannot be submitted.
    expect(choices!.installations.map((i) => i.id)).toEqual([11]);
    await expect(
      createGithubLibrary(ctx, { flowId, installationId: "666", repositoryId: "501" }),
    ).rejects.toMatchObject({ fieldErrors: { installationId: expect.any(String) } });
    // A repository of another installation, or one the person cannot see, is refused too.
    await expect(
      createGithubLibrary(ctx, { flowId, installationId: "11", repositoryId: "999" }),
    ).rejects.toMatchObject({ fieldErrors: { repositoryId: expect.any(String) } });
    expect(await h.db.select().from(schema.githubInstallations)).toEqual([]);
    expect(await h.db.select().from(schema.libraries)).toEqual([]);
  });

  it("refuses a replayed, expired, or another session's or person's state", async () => {
    const alice = await person("Alice3");
    const gh = github(ACME);
    const ctx = ctxOf(alice, gh);
    const { state } = await start(ctx);
    await completeGithubLink(ctx, { code: "c", state });
    const calls = gh.calls.length;
    // Replay: the state is single use. GitHub is not even asked.
    await expect(completeGithubLink(ctx, { code: "c", state })).rejects.toMatchObject({
      code: "start_again",
    });
    expect(gh.calls.length).toBe(calls);

    // A state that was never issued.
    await expect(
      completeGithubLink(ctx, { code: "c", state: "forged-state-forged-state-forged-state-xx" }),
    ).rejects.toBeInstanceOf(GithubLinkError);

    // Expired (10 minutes).
    const late = await start(ctx);
    await expect(
      completeGithubLink(ctx, {
        code: "c",
        state: late.state,
        now: new Date(Date.now() + 11 * 60_000),
      }),
    ).rejects.toMatchObject({ code: "start_again" });

    // Mallory's browser presents Alice's state (login CSRF the other way round), or Alice's
    // own state arrives in another of her sessions: both refused.
    const mallory = await person("Mallory");
    const stolen = await start(ctx);
    await expect(
      completeGithubLink(ctxOf(mallory, gh), { code: "c", state: stolen.state }),
    ).rejects.toMatchObject({ code: "start_again" });
    const otherSession = { ...ctx, actor: { ...ctx.actor, sessionId: "another-session" } };
    const second = await start(ctx);
    await expect(
      completeGithubLink(otherSession, { code: "c", state: second.state }),
    ).rejects.toMatchObject({
      code: "start_again",
    });
    // A state started in one organization cannot complete in another.
    const otherOrg = (await h.auth.api.createOrganization({
      headers: alice.headers,
      body: { name: "Alice Two", slug: `alice-two-${Date.now()}` },
    }))!;
    const third = await start(ctx);
    await expect(
      completeGithubLink(ctxOf(alice, gh, otherOrg.id), { code: "c", state: third.state }),
    ).rejects.toMatchObject({ code: "start_again" });
  });

  it("offers nothing to a person whose GitHub account cannot see the installation", async () => {
    const bob = await person("Bob");
    const ctx = ctxOf(bob, github({ login: "bob-gh", installations: [] }));
    const flowId = await link(ctx, 11);
    expect((await githubChoices(ctx, flowId))!.installations).toEqual([]);
    await expect(
      createGithubLibrary(ctx, { flowId, installationId: "11", repositoryId: "501" }),
    ).rejects.toMatchObject({ fieldErrors: { installationId: expect.any(String) } });
  });

  it("skips an installation whose repositories the person cannot list, keeping the others", async () => {
    const alice = await person("AliceSso");
    const ctx = ctxOf(
      alice,
      github({
        ...ACME,
        installations: [
          ...ACME.installations,
          {
            id: 12,
            account: "sso-org",
            forbidden: true,
            repositories: [{ id: 900, full_name: "sso-org/x" }],
          },
        ],
      }),
    );
    const flowId = await link(ctx);
    const choices = (await githubChoices(ctx, flowId))!;
    expect(choices.installations.map((i) => [i.id, i.repositories.length])).toEqual([
      [11, 2],
      [12, 0],
    ]);
    await expect(
      createGithubLibrary(ctx, { flowId, installationId: "12", repositoryId: "900" }),
    ).rejects.toMatchObject({ fieldErrors: { repositoryId: expect.any(String) } });
  });

  it("has no token to replace on a GitHub library, even one added with a token before the app", async () => {
    const alice = await person("AliceLegacy");
    const [legacy] = await h.db
      .insert(schema.libraries)
      .values({
        organizationId: alice.organizationId,
        name: "legacy",
        sourceType: "github",
        sourceConfig: { repo: "acme/old" },
        credentialCiphertext: Buffer.alloc(40, 1),
        credentialKeyId: "k1",
        embeddingProvider: "fake",
        embeddingModel: "fake",
      })
      .returning();
    await expect(
      replaceCredential(ctxOf(alice, github(ACME)), legacy!.id, "github_pat_new"),
    ).rejects.toThrow(/does not use a token/);
  });

  it("shows a flow's result only to the person, session and organization that started it", async () => {
    const alice = await person("Alice4");
    const carol = await person("Carol");
    const ctx = ctxOf(alice, github(ACME));
    const flowId = await link(ctx);
    expect(await githubChoices(ctxOf(carol, github(ACME)), flowId)).toBeNull();
    await expect(
      createGithubLibrary(ctxOf(carol, github(ACME)), {
        flowId,
        installationId: "11",
        repositoryId: "501",
      }),
    ).rejects.toMatchObject({ code: "start_again" });
    expect(
      await githubChoices(
        { ...ctx, actor: { ...ctx.actor, sessionId: "stolen-cookie-elsewhere" } },
        flowId,
      ),
    ).toBeNull();
    // 30 minutes after the callback the result is gone.
    expect(await githubChoices(ctx, flowId, new Date(Date.now() + 31 * 60_000))).toBeNull();
  });

  it("lets only owners and admins link, and refuses without the app configured", async () => {
    const owner = await person("Owner");
    const member = await person("Member");
    await h.join(member, owner.organizationId, "member");
    const memberCtx = ctxOf(member, github(ACME), owner.organizationId);
    await expect(startGithubLink(memberCtx)).rejects.toBeInstanceOf(ForbiddenError);

    const unconfigured = { ...ctxOf(owner, github(ACME)), config: h.config };
    await expect(startGithubLink(unconfigured)).rejects.toMatchObject({ code: "not_configured" });
  });

  it("lets two organizations link the same installation, each with its own proof", async () => {
    const alice = await person("AliceA");
    const dave = await person("DaveB");
    const a = await createGithubLibrary(ctxOf(alice, github(ACME)), {
      flowId: await link(ctxOf(alice, github(ACME))),
      installationId: "11",
      repositoryId: "501",
    });
    // Dave's GitHub account can see installation 11 too (another member of acme on GitHub).
    const daveCtx = ctxOf(dave, github({ ...ACME, login: "dave-gh" }));
    const b = await createGithubLibrary(daveCtx, {
      flowId: await link(daveCtx),
      installationId: "11",
      repositoryId: "501",
    });
    const links = await h.db
      .select()
      .from(schema.githubInstallations)
      .where(eq(schema.githubInstallations.installationId, 11));
    expect(links.map((l) => [l.organizationId, l.linkedByGithubLogin]).sort()).toEqual(
      [
        [alice.organizationId, "alice-gh"],
        [dave.organizationId, "dave-gh"],
      ].sort(),
    );
    expect(a.id).not.toBe(b.id);
  });

  it("cannot point a library at an installation another organization linked (foreign key)", async () => {
    const alice = await person("AliceFk");
    const eve = await person("EveFk");
    await createGithubLibrary(ctxOf(alice, github(ACME)), {
      flowId: await link(ctxOf(alice, github(ACME))),
      installationId: "11",
      repositoryId: "501",
    });
    await expect(
      h.db.insert(schema.libraries).values({
        organizationId: eve.organizationId,
        name: "sneaky",
        sourceType: "github",
        sourceConfig: { repo: "acme/handbook" },
        githubInstallationId: 11,
        githubRepositoryId: 501,
        embeddingProvider: "fake",
        embeddingModel: "fake",
      }),
    ).rejects.toThrow();
  });
});

describe("webhooks", () => {
  const secret = "w".repeat(32);
  const deliver = (event: string, payload: unknown, sign = secret) => {
    const body = JSON.stringify(payload);
    return handleGithubWebhook(h.db, {
      secret,
      body,
      event,
      signature: `sha256=${createHmac("sha256", sign).update(body).digest("hex")}`,
    });
  };

  async function twoLibraries() {
    const alice = await person(`Hook${Date.now()}`);
    const ctx = ctxOf(alice, github(ACME));
    const flowId = await link(ctx);
    const one = await createGithubLibrary(ctx, {
      flowId,
      installationId: "11",
      repositoryId: "501",
    });
    const two = await createGithubLibrary(ctx, {
      flowId,
      installationId: "11",
      repositoryId: "502",
    });
    return { one: one.id, two: two.id };
  }
  const row = async (id: string) =>
    (await h.db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

  it("refuses an unsigned or wrongly signed delivery and changes nothing", async () => {
    const { one } = await twoLibraries();
    expect(
      await deliver(
        "installation",
        { action: "deleted", installation: { id: 11 } },
        "x".repeat(32),
      ),
    ).toMatchObject({
      status: 401,
    });
    expect(
      await handleGithubWebhook(h.db, {
        secret,
        body: JSON.stringify({ action: "deleted", installation: { id: 11 } }),
        event: "installation",
        signature: null,
      }),
    ).toMatchObject({ status: 401 });
    expect((await row(one)).status).toBe("pending");
  });

  it("fails the libraries of an uninstalled installation, idempotently", async () => {
    const { one, two } = await twoLibraries();
    const payload = { action: "deleted", installation: { id: 11 } };
    expect(await deliver("installation", payload)).toMatchObject({ status: 200, libraries: 2 });
    expect(await deliver("installation", payload)).toMatchObject({ status: 200 });
    for (const id of [one, two])
      expect(await row(id)).toMatchObject({ status: "error", lastError: UNINSTALLED });
    const [linkRow] = await h.db.select().from(schema.githubInstallations);
    expect(linkRow!.removedAt).toBeInstanceOf(Date);
  });

  it("fails only the removed repository's library", async () => {
    const { one, two } = await twoLibraries();
    await deliver("installation_repositories", {
      action: "removed",
      installation: { id: 11 },
      repository_selection: "selected",
      repositories_removed: [{ id: 502, full_name: "acme/api" }],
    });
    expect((await row(one)).status).toBe("pending");
    expect(await row(two)).toMatchObject({ status: "error", lastError: REPOSITORY_REMOVED });
  });

  it("fails on suspend and schedules a sync on unsuspend (the sync re-checks)", async () => {
    const { one } = await twoLibraries();
    await deliver("installation", { action: "suspend", installation: { id: 11 } });
    expect(await row(one)).toMatchObject({ status: "error", lastError: SUSPENDED });
    const before = Date.now();
    await deliver("installation", { action: "unsuspend", installation: { id: 11 } });
    const after = await row(one);
    expect(after.nextSyncAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const [linkRow] = await h.db
      .select()
      .from(schema.githubInstallations)
      .where(and(eq(schema.githubInstallations.installationId, 11)));
    expect(linkRow!.suspendedAt).toBeNull();
  });

  it("ignores other events and unknown installations", async () => {
    await twoLibraries();
    expect(await deliver("push", { installation: { id: 11 } })).toMatchObject({
      result: "ignored",
    });
    expect(
      await deliver("installation", { action: "deleted", installation: { id: 999 } }),
    ).toMatchObject({
      libraries: 0,
    });
    const errors = await h.db.execute<{ n: number }>(
      sql`select count(*)::int as n from libraries where status = 'error'`,
    );
    expect(errors.rows[0]!.n).toBe(0);
  });
});
