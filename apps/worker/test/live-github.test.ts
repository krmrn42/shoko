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
 * Live: syncs a small real public repository through the real GitHub connector into the
 * in-memory index. Skipped unless SHOKO_LIVE_GITHUB=1. Uses GITHUB_TOKEN when set,
 * otherwise GitHub's unauthenticated limit (60 requests/hour per IP; this test makes ~4).
 * SHOKO_LIVE_GITHUB_REPO picks another repository (default chalk/chalk).
 */
const live = process.env.SHOKO_LIVE_GITHUB === "1";
const repo = process.env.SHOKO_LIVE_GITHUB_REPO ?? "chalk/chalk";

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
    const lib = await makeLibrary(db, org, { sourceType: "github_public", sourceConfig: { repo } });
    const index = new MemoryLibraryIndex();
    const connector = createGithubConnector("github_public", {
      publicToken: process.env.GITHUB_TOKEN ?? null,
    });
    await connector.validate({ config: { repo }, credential: null });

    const outcome = await runSyncSlice(
      {
        db,
        logger: silentLogger,
        index,
        connectorFor: () => connector,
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
