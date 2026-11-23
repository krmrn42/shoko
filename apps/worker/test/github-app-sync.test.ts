/**
 * D24: syncing GitHub libraries through the Shoko GitHub App. Real engine, connector and
 * access checks; GitHub's responses recorded. Every slice re-checks the installation and
 * mints a token for the one repository; uninstall, suspension and removal fail the library
 * with a clear message and read nothing; nothing falls back to another credential. Public
 * libraries use Shoko's own installation only while it covers public repositories only,
 * and never read a private repository.
 */
import { generateKeyPairSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createConnector,
  createPublicTokenSource,
  GithubAppClient,
  type FetchLike,
} from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { createGithubAccess } from "../src/github-access";
import { runSyncSlice } from "../src/sync/engine";
import { runTick } from "../src/tick";
import { engineDeps, FakeSource, makeLibrary, makeOrg, silentLogger } from "./support";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  const t = await setupTestDatabase();
  db = t.db;
  close = t.close;
  truncateAll = t.truncateAll;
});
beforeEach(() => truncateAll());
afterAll(() => close());

const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const MINTED = "ghs_minted_for_this_slice";
const OWN = "ghs_shoko_own_installation";

interface World {
  installation: "ok" | "gone" | "suspended";
  repositoryInInstallation: boolean;
  /** Shoko's own installation (1234) also covers a private repository. */
  ownCoversPrivate: boolean;
  /** Visibility of acme/docs as the API reports it. */
  docsPrivate: boolean;
}

function githubWorld(world: World) {
  const calls: Array<{ method: string; path: string; auth: string; body: unknown }> = [];
  const ok = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const headers = (init?.headers as Record<string, string>) ?? {};
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const auth = headers.authorization ?? "";
    calls.push({ method: init?.method ?? "GET", path: url.pathname, auth, body });
    const p = url.pathname;
    if (p === "/app/installations/77") {
      if (world.installation === "gone") return ok({ message: "Not Found" }, 404);
      return ok({
        id: 77,
        app_id: 5879629,
        account: { login: "acme", id: 9, type: "Organization" },
        repository_selection: "selected",
        suspended_at: world.installation === "suspended" ? "2026-11-20T00:00:00Z" : null,
      });
    }
    if (p === "/app/installations/77/access_tokens") {
      if (!world.repositoryInInstallation) return ok({ message: "not accessible" }, 422);
      return ok({
        token: MINTED,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        permissions: { contents: "read", metadata: "read" },
        repository_selection: "selected",
        repositories: [{ id: 501, full_name: "acme/handbook", private: true }],
      });
    }
    if (p === "/app/installations/1234") {
      return ok({
        id: 1234,
        app_id: 5879629,
        account: { login: "stillshoko", id: 1, type: "Organization" },
        repository_selection: "selected",
        suspended_at: null,
      });
    }
    if (p === "/app/installations/1234/access_tokens") {
      return ok({
        token: OWN,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        permissions: { contents: "read", metadata: "read" },
        repository_selection: "selected",
        repositories: [
          { id: 1, full_name: "stillshoko/public-access", private: false, visibility: "public" },
          ...(world.ownCoversPrivate
            ? [{ id: 2, full_name: "stillshoko/secret", private: true, visibility: "private" }]
            : []),
        ],
      });
    }
    const repo = /^\/repos\/(acme\/handbook|acme\/docs)(.*)$/.exec(p);
    if (repo) {
      const rest = repo[2]!;
      const isPrivate = repo[1] === "acme/handbook" || world.docsPrivate;
      if (rest === "")
        return ok({
          default_branch: "main",
          private: isPrivate,
          visibility: isPrivate ? "private" : "public",
        });
      if (rest === "/commits/main")
        return ok({ sha: "c".repeat(40), commit: { tree: { sha: "t1" } } });
      if (rest.startsWith("/git/trees/"))
        return ok({
          truncated: false,
          tree: [{ path: "README.md", mode: "100644", type: "blob", sha: "b1", size: 13 }],
        });
      if (rest.startsWith("/git/blobs/")) return new Response("# Handbook\nhi\n".slice(0, 13));
    }
    return ok({ message: `unexpected ${p}` }, 500);
  };
  return { fetch, calls };
}

function setup(world: World) {
  const gh = githubWorld(world);
  const http = { fetch: gh.fetch, sleep: async () => undefined };
  const app = new GithubAppClient({
    ...http,
    credentials: { clientId: "Iv23liTestClient", appId: 5879629, privateKey: PEM },
  });
  const resolveAccess = createGithubAccess({
    db,
    logger: silentLogger,
    app,
    publicTokens: createPublicTokenSource(app, 1234),
  });
  const deps = engineDeps(db, new FakeSource(), {
    connectorFor: (type) => createConnector(type, http),
    resolveAccess,
  });
  return { gh, deps };
}

async function appLibrary() {
  const org = await makeOrg(db);
  await db.insert(schema.githubInstallations).values({
    organizationId: org,
    installationId: 77,
    accountLogin: "acme",
    accountType: "Organization",
    linkedByGithubLogin: "alice-gh",
  });
  const lib = await makeLibrary(db, org, {
    sourceType: "github",
    sourceConfig: { installationId: 77, repositoryId: 501, repo: "acme/handbook" },
    githubInstallationId: 77,
    githubRepositoryId: 501,
  });
  return { org, lib };
}

const ALL_OK: World = {
  installation: "ok",
  repositoryInInstallation: true,
  ownCoversPrivate: false,
  docsPrivate: false,
};

const libraryRow = async (id: string) =>
  (await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0]!;

describe("a library through the Shoko GitHub App", () => {
  it("syncs with a token minted for this slice, scoped to its repository, read-only", async () => {
    const { org, lib } = await appLibrary();
    const { gh, deps } = setup(ALL_OK);
    const out = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "initial",
    });
    expect(out).toMatchObject({ outcome: "succeeded" });
    expect(deps.index.documents(lib.id).map((d) => d.path)).toEqual(["README.md"]);
    const mint = gh.calls.find((c) => c.path === "/app/installations/77/access_tokens")!;
    expect(mint.body).toEqual({
      repository_ids: [501],
      permissions: { contents: "read", metadata: "read" },
    });
    // Every repository request carries the minted token; the app JWT never reaches them.
    const repoCalls = gh.calls.filter((c) => c.path.startsWith("/repos/"));
    expect(repoCalls.length).toBeGreaterThan(0);
    expect(repoCalls.every((c) => c.auth === `Bearer ${MINTED}`)).toBe(true);
    // Nothing about the token is stored.
    const row = await libraryRow(lib.id);
    expect(row.credentialCiphertext).toBeNull();
    expect(JSON.stringify(row)).not.toContain(MINTED);
    const runs = JSON.stringify(await db.select().from(schema.syncRuns));
    expect(runs).not.toContain(MINTED);
  });

  for (const [name, world, message, linkField] of [
    ["uninstalled", { ...ALL_OK, installation: "gone" }, /no longer installed/, "removedAt"],
    ["suspended", { ...ALL_OK, installation: "suspended" }, /suspended/, "suspendedAt"],
    [
      "removed from the installation",
      { ...ALL_OK, repositoryInInstallation: false },
      /no longer includes acme\/handbook/,
      null,
    ],
  ] as const) {
    it(`fails clearly and reads nothing when the installation is ${name}`, async () => {
      const { org, lib } = await appLibrary();
      const { gh, deps } = setup(world as World);
      const out = await runSyncSlice(deps, {
        organizationId: org,
        libraryId: lib.id,
        trigger: "manual",
      });
      expect(out).toMatchObject({ outcome: "failed", error: expect.stringMatching(message) });
      expect(gh.calls.some((c) => c.path.startsWith("/repos/"))).toBe(false);
      expect(deps.index.documents(lib.id)).toEqual([]);
      expect(await libraryRow(lib.id)).toMatchObject({
        status: "error",
        lastError: expect.stringMatching(message),
      });
      if (linkField) {
        const [link] = await db.select().from(schema.githubInstallations);
        expect(link![linkField]).toBeInstanceOf(Date);
      }
    });
  }

  it("re-checks at every sync: indexed content stays, the next sync after an uninstall fails", async () => {
    const { org, lib } = await appLibrary();
    const world = { ...ALL_OK };
    const { deps } = setup(world);
    const req = { organizationId: org, libraryId: lib.id, trigger: "manual" as const, full: true };
    expect(await runSyncSlice(deps, req)).toMatchObject({ outcome: "succeeded" });
    world.installation = "gone";
    expect(await runSyncSlice(deps, req)).toMatchObject({ outcome: "failed" });
    expect(deps.index.documents(lib.id)).toHaveLength(1);
  });

  it("refuses a github library added with a personal access token before the app", async () => {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, {
      sourceType: "github",
      sourceConfig: { repo: "acme/handbook" },
    });
    const { gh, deps } = setup(ALL_OK);
    const out = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "manual",
    });
    expect(out).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/no longer uses/),
    });
    expect(gh.calls).toEqual([]);
  });

  it("fails (and retries later) when the worker has no app, never reading another way", async () => {
    const { org, lib } = await appLibrary();
    const gh = githubWorld(ALL_OK);
    const http = { fetch: gh.fetch, sleep: async () => undefined };
    const deps = engineDeps(db, new FakeSource(), {
      connectorFor: (type) => createConnector(type, http),
      resolveAccess: createGithubAccess({
        db,
        logger: silentLogger,
        app: null,
        publicTokens: createPublicTokenSource(null, null),
      }),
    });
    const out = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "manual",
    });
    expect(out).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/not connected to its GitHub App/),
    });
    expect(gh.calls).toEqual([]);
  });
});

describe("public libraries and Shoko's own installation", () => {
  async function publicLibrary() {
    const org = await makeOrg(db);
    const lib = await makeLibrary(db, org, {
      sourceType: "github_public",
      sourceConfig: { repo: "acme/docs" },
    });
    return { org, lib };
  }

  it("reads a public repository with the own installation's token", async () => {
    const { org, lib } = await publicLibrary();
    const { gh, deps } = setup(ALL_OK);
    expect(
      await runSyncSlice(deps, { organizationId: org, libraryId: lib.id, trigger: "initial" }),
    ).toMatchObject({ outcome: "succeeded" });
    const repoCalls = gh.calls.filter((c) => c.path.startsWith("/repos/"));
    expect(repoCalls.every((c) => c.auth === `Bearer ${OWN}`)).toBe(true);
    // Never scoped to a customer installation.
    expect(gh.calls.some((c) => c.path.startsWith("/app/installations/77"))).toBe(false);
  });

  it("never reads a private repository through a public library, even with the own token", async () => {
    const { org, lib } = await publicLibrary();
    const { gh, deps } = setup({ ...ALL_OK, docsPrivate: true });
    const out = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "initial",
    });
    expect(out).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/no longer public/),
    });
    // Only the visibility check: no listing, no content.
    expect(gh.calls.filter((c) => c.path.startsWith("/repos/")).map((c) => c.path)).toEqual([
      "/repos/acme/docs",
    ]);
    expect(deps.index.documents(lib.id)).toEqual([]);
  });

  it("does not use the own installation once it covers a private repository (unauthenticated instead)", async () => {
    const { org, lib } = await publicLibrary();
    const { gh, deps } = setup({ ...ALL_OK, ownCoversPrivate: true });
    expect(
      await runSyncSlice(deps, { organizationId: org, libraryId: lib.id, trigger: "initial" }),
    ).toMatchObject({ outcome: "succeeded" });
    const repoCalls = gh.calls.filter((c) => c.path.startsWith("/repos/"));
    expect(repoCalls.length).toBeGreaterThan(0);
    expect(repoCalls.every((c) => c.auth === "")).toBe(true);
  });
});

describe("housekeeping", () => {
  it("deletes GitHub authorization results once they expire (the privacy page's promise)", async () => {
    const org = await makeOrg(db);
    const [user] = await db
      .insert(schema.users)
      .values({
        id: crypto.randomUUID(),
        name: "U",
        email: `u-${crypto.randomUUID()}@example.test`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    const flow = (minutes: number) => ({
      organizationId: org,
      userId: user!.id,
      sessionId: "s",
      stateHash: crypto.randomUUID(),
      githubLogin: "someone",
      result: { installations: [] },
      expiresAt: new Date(Date.now() + minutes * 60_000),
    });
    await db.insert(schema.githubLinkFlows).values([flow(-1), flow(20)]);
    const result = await runTick({
      db,
      logger: silentLogger,
      enqueue: async () => undefined,
      sliceBudgetMs: 60_000,
    });
    expect(result.githubLinkFlowsDeleted).toBe(1);
    expect(await db.select().from(schema.githubLinkFlows)).toHaveLength(1);
  });
});
