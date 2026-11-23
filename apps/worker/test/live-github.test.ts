import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_FILE_BYTES } from "@shoko/billing";
import { createGithubConnector } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice } from "../src/sync/engine";
import { makeLibrary, makeOrg, silentLogger } from "./support";

/**
 * Live: syncs a small real repository through the real GitHub connector into the
 * in-memory index. Skipped unless SHOKO_LIVE_GITHUB=1, which needs GITHUB_TOKEN (about 4
 * requests). SHOKO_LIVE_GITHUB_REPO picks another repository (default chalk/chalk).
 */
const live = process.env.SHOKO_LIVE_GITHUB === "1";
const repo = process.env.SHOKO_LIVE_GITHUB_REPO ?? "chalk/chalk";
/**
 * A GitHub token for the test, handed to the engine the way the worker hands a library its
 * installation token (the connector reads nothing without one, D25). Any token that can
 * read the repository works here, for example `GITHUB_TOKEN=$(gh auth token)`.
 */
const token = process.env.GITHUB_TOKEN ?? "";

describe.skipIf(!live)(`live GitHub sync of ${repo}`, () => {
  let db: Database;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const t = await setupTestDatabase();
    db = t.db;
    close = t.close;
    await t.truncateAll();
  });
  afterAll(async () => close());

  it("indexes text files at their repository paths and skips binaries and ignored files", async () => {
    const org = await makeOrg(db);
    if (!token) throw new Error("SHOKO_LIVE_GITHUB=1 needs GITHUB_TOKEN");
    const lib = await makeLibrary(db, org, { sourceType: "github", sourceConfig: { repo } });
    const index = new MemoryLibraryIndex();
    const connector = createGithubConnector();
    await connector.validate({ config: { repo }, credential: token });
    const resolveAccess = async () => ({ credential: token, config: { repo } });

    const outcome = await runSyncSlice(
      {
        db,
        logger: silentLogger,
        index,
        connectorFor: () => connector,
        resolveAccess,
        enqueue: async () => {},
        encryptionKeys: [],
        sliceBudgetMs: 120_000,
        maxFileBytes: MAX_FILE_BYTES,
      },
      { organizationId: org, libraryId: lib.id, trigger: "initial" },
    );
    expect(outcome.outcome).toBe("succeeded");
    const docs = index.documents(lib.id);
    const paths = docs.map((d) => d.path);
    console.info(`indexed ${docs.length} files from ${repo}:`, paths.join(", "));
    expect(paths).toContain("readme.md");
    expect(paths.some((p) => /\.(png|jpe?g|gif|ico)$/i.test(p))).toBe(false);
    expect(
      paths.some((p) => p.startsWith("node_modules/") || p.endsWith("package-lock.json")),
    ).toBe(false);
    for (const d of docs) {
      expect(d.url).toMatch(new RegExp(`^https://github\\.com/${repo}/blob/[^/]+/`));
      expect(d.content.length).toBeGreaterThan(0);
    }
    const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(row!.status).toBe("ready");
    expect(row!.documentCount).toBe(docs.length);

    // A second sync fetches nothing: every blob sha is unchanged.
    const callsBefore = index.calls.length;
    const again = await runSyncSlice(
      {
        db,
        logger: silentLogger,
        index,
        connectorFor: () => connector,
        resolveAccess,
        enqueue: async () => {},
        encryptionKeys: [],
        sliceBudgetMs: 120_000,
      },
      { organizationId: org, libraryId: lib.id, trigger: "scheduled" },
    );
    expect(again.outcome).toBe("succeeded");
    expect(index.calls.length).toBe(callsBefore);
  });
});
