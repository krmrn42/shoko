/** Security review H1 maintenance: namespaces that no library row owns. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fixtures, setupTestDatabase } from "@shoko/db/testing";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import { cleanOrphanNamespaces } from "../src/maintenance/orphan-namespaces";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
beforeEach(async () => {
  await t.truncateAll();
});

describe("cleanOrphanNamespaces", () => {
  it("lists namespaces without a library row, and deletes them only with apply", async () => {
    const f = fixtures(t.db);
    const org = await f.organization();
    const live = await f.library(org.id);
    const deleting = await f.library(org.id, "going", "deleting");
    const tp = createMemoryTurbopuffer();
    const write = (ns: string) =>
      tp.namespace(ns).write({ upsert_rows: [{ id: "1", content: "x" }] });
    const orphan = `dev_lib_${crypto.randomUUID()}`;
    await write(`dev_lib_${live.id}`);
    await write(`dev_lib_${deleting.id}`); // the worker deletes this one itself
    await write(orphan);
    await write("dev_lib_not.a.library");
    await write(`lib_${crypto.randomUUID()}`); // another environment's prefix: never touched

    const dry = await cleanOrphanNamespaces(
      { db: t.db, client: tp, prefix: "dev_lib_" },
      { apply: false },
    );
    expect(dry.scanned).toBe(4);
    expect(dry.orphans).toEqual([orphan]);
    expect(dry.skipped).toEqual(["dev_lib_not.a.library"]);
    expect(dry.deleted).toEqual([]);
    expect(tp.store.has(orphan)).toBe(true);

    const applied = await cleanOrphanNamespaces(
      { db: t.db, client: tp, prefix: "dev_lib_" },
      { apply: true },
    );
    expect(applied.deleted).toEqual([orphan]);
    expect(tp.store.has(orphan)).toBe(false);
    expect([...tp.store.keys()]).toHaveLength(4);
  });

  it("refuses to run without a prefix", async () => {
    await expect(
      cleanOrphanNamespaces(
        { db: t.db, client: createMemoryTurbopuffer(), prefix: "" },
        { apply: true },
      ),
    ).rejects.toThrow(/prefix/);
  });
});
