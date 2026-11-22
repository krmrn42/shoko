/**
 * Live check of the Shoko GitHub App (D24) with its real private key. Skipped unless
 * SHOKO_LIVE_GITHUB_APP=1. Reads GITHUB_APP_CLIENT_ID, GITHUB_APP_ID and
 * GITHUB_APP_PRIVATE_KEY_FILE (or GITHUB_APP_PRIVATE_KEY), and optionally
 * GITHUB_APP_OWN_INSTALLATION_ID, from the environment or the worktree's .env.local; the
 * key is read by path and never printed.
 *
 *   SHOKO_LIVE_GITHUB_APP=1 pnpm vitest run apps/worker/test/live-github-app.test.ts
 *
 * 1. Mints an app JWT and reads `GET /app`: the id, and permissions exactly contents and
 *    metadata read.
 * 2. Lists the installations (`GET /app/installations`) and reports, for Shoko's own one,
 *    whether it covers any non-public repository (it must not).
 * 3. An installation id that is not this app's is refused as uninstalled (404), at both
 *    the installation check and the token endpoint.
 * 4. If an installation exists, syncs its smallest repository end to end through the real
 *    engine, access checks and connector into the in-memory index, on the test database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadLocalEnvFiles, parseConfig } from "@shoko/config";
import {
  createConnector,
  createPublicTokenSource,
  GithubAppClient,
  libraryAccess,
  READ_PERMISSIONS,
} from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { MemoryLibraryIndex } from "../src/memory-index";
import { createGithubAccess } from "../src/github-access";
import { runSyncSlice } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary, makeOrg, silentLogger } from "./support";

const live = process.env.SHOKO_LIVE_GITHUB_APP === "1";

describe.skipIf(!live)("live: the Shoko GitHub App", () => {
  let db: Database;
  let close: () => Promise<void>;
  let app: GithubAppClient;
  let ownInstallationId: number | null = null;

  beforeAll(async () => {
    loadLocalEnvFiles();
    const config = parseConfig({ ...process.env, SHOKO_SERVICE: "worker" }, { service: "worker" });
    const settings = config.githubApp.app;
    if (!settings) throw new Error("GITHUB_APP_CLIENT_ID and the private key are needed");
    app = new GithubAppClient({
      credentials: {
        clientId: settings.clientId,
        appId: settings.appId,
        privateKey: settings.privateKey,
      },
    });
    ownInstallationId = settings.ownInstallationId;
    const t = await setupTestDatabase();
    db = t.db;
    close = t.close;
    await t.truncateAll();
  });
  afterAll(async () => close?.());

  it("authenticates as the app, which asks for contents and metadata read only", async () => {
    const me = await app.app();
    if (app.appId !== null) expect(me.id).toBe(app.appId);
    expect(me.permissions).toEqual(READ_PERMISSIONS);
    console.info(`[live] app ${me.slug} (${me.id}), permissions ${JSON.stringify(me.permissions)}`);
  });

  it("lists installations and checks Shoko's own one covers public repositories only", async () => {
    const installations = await app.installations();
    console.info(
      `[live] ${installations.length} installation(s): ${JSON.stringify(
        installations.map((i) => ({
          id: i.id,
          account: i.account?.login,
          selection: i.repositorySelection,
          suspended: Boolean(i.suspendedAt),
        })),
      )}`,
    );
    const own =
      installations.find((i) => i.id === ownInstallationId) ??
      installations.find((i) => i.account?.login === "stillshoko");
    if (!own) {
      console.info(
        "[live] Shoko's own installation does not exist: public repositories are read unauthenticated (owner action)",
      );
      return;
    }
    const source = createPublicTokenSource(app, own.id);
    const token = await source.token();
    console.info(
      `[live] own installation ${own.id}: ${token ? "usable (public repositories only)" : `NOT used: ${source.status.reason}`}`,
    );
  });

  it("refuses an installation that does not exist (what an uninstall looks like)", async () => {
    // Installation 1 is not an installation of this app.
    await expect(
      libraryAccess(app, { installationId: 1, repositoryId: 1, repo: "nobody/nothing" }),
    ).rejects.toMatchObject({ kind: "forbidden", detail: "installation_not_found" });
    await expect(
      app.installationToken(1, { repositoryIds: [1], permissions: { ...READ_PERMISSIONS } }),
    ).rejects.toMatchObject({ reason: "installation_not_found" });
  });

  it("syncs the smallest repository of an installation end to end", async () => {
    const installation = (await app.installations()).find((i) => !i.suspendedAt);
    if (!installation) {
      console.info("[live] no installation of the app exists: end-to-end sync not run");
      return;
    }
    const listing = await app.installationToken(installation.id, {
      permissions: { metadata: "read" },
    });
    const res = await fetch("https://api.github.com/installation/repositories?per_page=100", {
      headers: {
        authorization: `Bearer ${listing.token}`,
        accept: "application/vnd.github+json",
        "user-agent": "Shoko live test",
      },
    });
    const body = (await res.json()) as {
      repositories: Array<{ id: number; full_name: string; size: number }>;
    };
    const repo = [...body.repositories].sort((a, b) => a.size - b.size)[0];
    if (!repo) {
      console.info("[live] the installation covers no repository: end-to-end sync not run");
      return;
    }
    const org = await makeOrg(db);
    await db.insert(schema.githubInstallations).values({
      organizationId: org,
      installationId: installation.id,
      accountLogin: installation.account?.login ?? "unknown",
      accountType: installation.account?.type ?? "User",
      linkedByGithubLogin: "live-test",
    });
    const lib = await makeLibrary(db, org, {
      sourceType: "github",
      sourceConfig: {
        installationId: installation.id,
        repositoryId: repo.id,
        repo: repo.full_name,
      },
      githubInstallationId: installation.id,
      githubRepositoryId: repo.id,
    });
    const index = new MemoryLibraryIndex();
    const deps = engineDeps(db, new FakeSource(), {
      index,
      connectorFor: (type) => createConnector(type),
      resolveAccess: createGithubAccess({
        db,
        logger: silentLogger,
        app,
        publicTokens: createPublicTokenSource(null, null),
      }),
      sliceBudgetMs: 120_000,
    });
    const outcome = await runSyncSlice(deps, {
      organizationId: org,
      libraryId: lib.id,
      trigger: "initial",
    });
    console.info(
      `[live] synced ${repo.full_name}: ${outcome.outcome}, ${index.documents(lib.id).length} documents`,
    );
    expect(["succeeded", "continued"]).toContain(outcome.outcome);
  }, 300_000);
});
