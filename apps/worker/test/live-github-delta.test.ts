import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_FILE_BYTES } from "@shoko/billing";
import { createGithubConnector, type Connector } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runSyncSlice, type SyncDeps } from "../src/sync/engine";
import { makeLibrary, makeOrg, silentLogger } from "./support";

/**
 * Live, D14a: a delta between two tags of a real repository must leave the same index and
 * manifest as a full sync of the second tag. Skipped unless SHOKO_LIVE_GITHUB=1, which
 * needs GITHUB_TOKEN: about 10 requests, because changed files come from one tarball.
 *
 * Default chalk/chalk v5.6.2 -> v6.0.0: 17 files modified, 2 added, 1 deleted
 * (source/index.test-d.ts). Override with SHOKO_LIVE_GITHUB_REPO / _FROM / _TO.
 */
const live = process.env.SHOKO_LIVE_GITHUB === "1";
const repo = process.env.SHOKO_LIVE_GITHUB_REPO ?? "chalk/chalk";
const from = process.env.SHOKO_LIVE_GITHUB_FROM ?? "v5.6.2";
const to = process.env.SHOKO_LIVE_GITHUB_TO ?? "v6.0.0";
/**
 * A GitHub token for the test, handed to the engine the way the worker hands a library its
 * installation token (the connector reads nothing without one, D25). Any token that can
 * read the repository works here, for example `GITHUB_TOKEN=$(gh auth token)`.
 */
const token = process.env.GITHUB_TOKEN ?? "";

describe.skipIf(!live)(`live GitHub delta of ${repo} ${from} -> ${to}`, () => {
  let db: Database;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const t = await setupTestDatabase();
    db = t.db;
    close = t.close;
    await t.truncateAll();
  });
  afterAll(async () => close());

  it("produces the same index and manifest as a full sync of the newer tag", async () => {
    let requests = 0;
    if (!token) throw new Error("SHOKO_LIVE_GITHUB=1 needs GITHUB_TOKEN");
    const github = createGithubConnector({
      tarballThreshold: 1,
      fetch: (input, init) => {
        if (new URL(input).hostname === "api.github.com") requests++;
        return fetch(input, init);
      },
    });
    // The tag is chosen per run without touching the library's settings, so the second
    // run is a delta (a settings change would force a full sync).
    let ref = from;
    const pinned: Connector = {
      ...github,
      list: (ctx, cursor) => github.list({ ...ctx, config: { ...ctx.config, ref } }, cursor),
      listChanges: (ctx, since, cursor) =>
        github.listChanges!({ ...ctx, config: { ...ctx.config, ref } }, since, cursor),
      fetch: (ctx, r) => github.fetch({ ...ctx, config: { ...ctx.config, ref } }, r),
      fetchMany: (ctx, refs) => github.fetchMany!({ ...ctx, config: { ...ctx.config, ref } }, refs),
    };
    const deps = (index: MemoryLibraryIndex): SyncDeps => ({
      db,
      logger: silentLogger,
      index,
      connectorFor: () => pinned,
      resolveAccess: async (library) => ({ credential: token, config: library.sourceConfig }),
      enqueue: async () => {},
      encryptionKeys: [],
      sliceBudgetMs: 120_000,
      maxFileBytes: MAX_FILE_BYTES,
    });
    const org = await makeOrg(db);
    const config = { repo };

    // Library A: full at `from`, then a delta to `to`.
    const a = await makeLibrary(db, org, { sourceType: "github", sourceConfig: config });
    const indexA = new MemoryLibraryIndex();
    const req = (id: string) => ({
      organizationId: org,
      libraryId: id,
      trigger: "scheduled" as const,
    });
    expect((await runSyncSlice(deps(indexA), req(a.id))).outcome).toBe("succeeded");
    const afterFull = requests;
    ref = to;
    const delta = await runSyncSlice(deps(indexA), req(a.id));
    expect(delta.outcome).toBe("succeeded");
    const deltaRequests = requests - afterFull;
    const [run] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.id, (delta as { runId: string }).runId));
    expect(run!.kind).toBe("delta");
    console.info(
      `delta ${from}..${to}: ${deltaRequests} API requests; added ${run!.documentsAdded}, changed ${run!.documentsUpdated}, removed ${run!.documentsDeleted}`,
    );

    // An empty delta right after: one request.
    const beforeEmpty = requests;
    expect((await runSyncSlice(deps(indexA), req(a.id))).outcome).toBe("succeeded");
    expect(requests - beforeEmpty).toBe(1);

    // Library B: one full sync at `to`.
    const b = await makeLibrary(db, org, { sourceType: "github", sourceConfig: config });
    const indexB = new MemoryLibraryIndex();
    expect((await runSyncSlice(deps(indexB), req(b.id))).outcome).toBe("succeeded");

    const rows = async (id: string) =>
      (await db.select().from(schema.documents).where(eq(schema.documents.libraryId, id)))
        .map((r) => [r.sourceId, r.path, r.contentHash, r.sourceVersion, r.bytes].join(" "))
        .sort();
    const manifestA = await rows(a.id);
    expect(manifestA.length).toBeGreaterThan(0);
    expect(manifestA).toEqual(await rows(b.id));
    const content = (index: MemoryLibraryIndex, id: string) =>
      index.documents(id).map((d) => [d.path, d.content]);
    expect(content(indexA, a.id)).toEqual(content(indexB, b.id));
    console.info(`total API requests: ${requests}`);
  });
});
