/**
 * Security review H1: deleting an organization (or the account that is its only member)
 * must delete every library's search index, and the organization must vanish for everyone
 * at once. Before the fix the organization row was deleted immediately, the libraries
 * cascaded away, and the worker answered "gone" without touching the namespace.
 */
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readableLibraryIds } from "@shoko/access";
import { createTokenVerifier } from "@shoko/auth/verify";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { createAgent, createApiKey } from "../../web/lib/dashboard/agents";
import { createLibrary } from "../../web/lib/dashboard/libraries";
import { deleteAccount, deleteOrganization } from "../../web/lib/dashboard/organization";
import { deleteLibrary } from "../src/delete-library";
import { MemoryLibraryIndex } from "../src/memory-index";
import { runTick } from "../src/tick";
import { setupDashboardTest, WEB } from "../../web/test/helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
let index: MemoryLibraryIndex;

beforeAll(async () => {
  h = await setupDashboardTest();
});
beforeEach(() => {
  index = new MemoryLibraryIndex();
  h.jobs.enqueueLibraryDeletion.mockClear();
});

async function seed(libraryId: string) {
  await index.upsertDocuments(libraryId, [
    { sourceId: "secret.md", path: "secret.md", content: "TOP SECRET customer text" },
  ]);
}
const orgRow = async (id: string) =>
  (await h.db.select().from(schema.organizations).where(eq(schema.organizations.id, id)))[0];
const deletionJobs = () =>
  h.jobs.enqueueLibraryDeletion.mock.calls.map(
    (c) => (c as unknown as [{ organizationId: string; libraryId: string }])[0],
  );

describe("organization deletion (H1)", () => {
  it("keeps the organization until the worker has deleted every index, then removes it", async () => {
    const owner = await h.signUp("Owner");
    const ctx = h.ctxFor(owner);
    const a = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "a",
    });
    const b = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "b",
    });
    await seed(a.id);
    await seed(b.id);
    const orgName = (await orgRow(owner.organizationId))!.name;

    await deleteOrganization(ctx, orgName);

    // Hidden from everyone at once, but the row (and the libraries) wait for the worker.
    expect(await orgRow(owner.organizationId)).toBeDefined();
    const members = await h.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.organizationId, owner.organizationId));
    expect(members).toHaveLength(0);
    expect(
      await readableLibraryIds(h.db, {
        type: "user",
        id: owner.userId,
        organizationId: owner.organizationId,
      }),
    ).toEqual([]);

    const jobs = deletionJobs();
    expect(jobs.map((j) => j.libraryId).sort()).toEqual([a.id, b.id].sort());
    expect(await deleteLibrary({ db: h.db, index }, jobs[0]!)).toBe("deleted");
    expect(await orgRow(owner.organizationId)).toBeDefined(); // one library left
    expect(await deleteLibrary({ db: h.db, index }, jobs[1]!)).toBe("deleted");

    expect(index.documents(a.id)).toHaveLength(0);
    expect(index.documents(b.id)).toHaveLength(0);
    expect(await orgRow(owner.organizationId)).toBeUndefined();
  });

  it("account deletion takes the same path", async () => {
    const solo = await h.signUp("Solo");
    const ctx = h.ctxFor(solo);
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "c",
    });
    await seed(lib.id);

    await deleteAccount(ctx, solo.email);

    const [job] = deletionJobs();
    expect(await deleteLibrary({ db: h.db, index }, job!)).toBe("deleted");
    expect(index.documents(lib.id)).toHaveLength(0);
    expect(await orgRow(solo.organizationId)).toBeUndefined();
  });

  it("an organization without libraries goes at once", async () => {
    const empty = await h.signUp("Empty");
    await deleteOrganization(h.ctxFor(empty), (await orgRow(empty.organizationId))!.name);
    expect(await orgRow(empty.organizationId)).toBeUndefined();
  });

  it("revokes agent keys and OAuth membership at once (MCP verification)", async () => {
    const owner = await h.signUp("Keys");
    const ctx = h.ctxFor(owner);
    const agent = await createAgent(ctx, { name: "bot" });
    const { key } = await createApiKey(ctx, agent.id);
    const verifier = createTokenVerifier({
      db: h.db,
      issuer: WEB,
      resource: "http://localhost:3998/mcp",
      apiKeyPepper: h.config.auth.apiKeyPepper,
    });
    await expect(verifier.verifyApiKey(key)).resolves.toMatchObject({ via: "api_key" });
    await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "d",
    });

    await deleteOrganization(ctx, (await orgRow(owner.organizationId))!.name);

    await expect(verifier.verifyApiKey(key)).rejects.toThrow(/invalid, revoked or expired/);
    expect(
      await readableLibraryIds(h.db, {
        type: "agent",
        id: agent.id,
        organizationId: owner.organizationId,
      }),
    ).toEqual([]);
  });

  it("the tick finishes a deletion whose job was lost", async () => {
    const owner = await h.signUp("Lost");
    const ctx = h.ctxFor(owner);
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "e",
    });
    await seed(lib.id);
    h.jobs.enqueueLibraryDeletion.mockRejectedValueOnce(new Error("queue down"));
    await deleteOrganization(ctx, (await orgRow(owner.organizationId))!.name);

    const resent: Array<{ organizationId: string; libraryId: string }> = [];
    const tick = () =>
      runTick({
        db: h.db,
        logger: createLogger("test", "error"),
        enqueue: async () => undefined,
        enqueueDeletion: async (job) => {
          resent.push(job);
        },
        sliceBudgetMs: 60_000,
        now: () => Date.now() + 11 * 60_000,
      });
    await tick();
    const mine = resent.filter((j) => j.organizationId === owner.organizationId);
    expect(mine.map((j) => j.libraryId)).toEqual([lib.id]);
    await deleteLibrary({ db: h.db, index }, mine[0]!);
    expect(index.documents(lib.id)).toHaveLength(0);
    // The worker already removed the organization; a tick on its own also would.
    expect(await orgRow(owner.organizationId)).toBeUndefined();
  });

  it("the tick removes an organization whose last library went without finishing", async () => {
    const owner = await h.signUp("Crash");
    const ctx = h.ctxFor(owner);
    const lib = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "i",
    });
    await deleteOrganization(ctx, (await orgRow(owner.organizationId))!.name);
    // As if the worker deleted namespace and row, then crashed before the organization.
    await h.db.delete(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(await orgRow(owner.organizationId)).toBeDefined();
    const result = await runTick({
      db: h.db,
      logger: createLogger("test", "error"),
      enqueue: async () => undefined,
      sliceBudgetMs: 60_000,
    });
    expect(result.organizationsDeleted).toBeGreaterThanOrEqual(1);
    expect(await orgRow(owner.organizationId)).toBeUndefined();
  });

  it("deletes the namespace even when the library row is already missing", async () => {
    const libraryId = crypto.randomUUID();
    await seed(libraryId);
    const outcome = await deleteLibrary(
      { db: h.db, index },
      { organizationId: "whatever", libraryId },
    );
    expect(outcome).toBe("gone");
    expect(index.documents(libraryId)).toHaveLength(0);
  });

  it("never deletes a live library, in this or another organization", async () => {
    const owner = await h.signUp("Live");
    const lib = await createLibrary(h.ctxFor(owner), {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "f",
    });
    await seed(lib.id);
    expect(
      await deleteLibrary({ db: h.db, index }, { organizationId: "other", libraryId: lib.id }),
    ).toBe("not_marked");
    expect(
      await deleteLibrary(
        { db: h.db, index },
        { organizationId: owner.organizationId, libraryId: lib.id },
      ),
    ).toBe("not_marked");
    expect(index.documents(lib.id)).toHaveLength(1);
  });

  it("Better Auth's own organization delete endpoint is disabled", async () => {
    const owner = await h.signUp("Direct");
    const lib = await createLibrary(h.ctxFor(owner), {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "g",
    });
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/delete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: owner.headers.get("cookie")!,
          origin: WEB,
        },
        body: JSON.stringify({ organizationId: owner.organizationId }),
      }),
    );
    expect(res.status).toBe(404);
    const rows = await h.db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
    expect(rows).toHaveLength(1);
  });
});
