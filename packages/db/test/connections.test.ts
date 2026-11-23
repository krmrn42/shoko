/**
 * D25, issue #30: what the schema itself promises about connections, and the lock every
 * writer of a connection's tokens takes.
 */
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lockConnection } from "../src/connections";
import * as schema from "../src/schema/index";
import { fixtures, setupTestDatabase } from "../src/testing";

let t: Awaited<ReturnType<typeof setupTestDatabase>>;
beforeAll(async () => {
  t = await setupTestDatabase();
});
beforeEach(() => t.truncateAll());
afterAll(() => t.close());

const references = (table: Parameters<typeof getTableConfig>[0]) =>
  getTableConfig(table)
    .foreignKeys.map((fk) => {
      const ref = fk.reference();
      return `${ref.columns.map((c) => c.name).join(",")} -> ${getTableConfig(ref.foreignTable).name}(${ref.foreignColumns.map((c) => c.name).join(",")}) ${fk.onDelete ?? "no action"}`;
    })
    .sort();

describe("connections schema", () => {
  it("ties every row to its organization, and a flow or a library to a connection of the same organization", () => {
    expect(references(schema.connections)).toEqual([
      "connected_by_user_id -> users(id) set null",
      "organization_id -> organizations(id) cascade",
    ]);
    expect(references(schema.connectionFlows)).toEqual([
      "connection_id,organization_id -> connections(id,organization_id) cascade",
      "organization_id -> organizations(id) cascade",
      "user_id -> users(id) cascade",
    ]);
    expect(references(schema.libraries)).toContain(
      "connection_id,organization_id -> connections(id,organization_id) no action",
    );
  });

  it("a library cannot reference another organization's connection; a connection outlives the person who made it", async () => {
    const f = fixtures(t.db);
    const [a, b, user] = [await f.organization("A"), await f.organization("B"), await f.user()];
    const [connection] = await t.db
      .insert(schema.connections)
      .values({
        organizationId: a.id,
        provider: "fake",
        externalAccountId: "acct",
        displayName: "Acct",
        connectedByUserId: user.id,
      })
      .returning();
    const library = (organizationId: string) =>
      t.db.insert(schema.libraries).values({
        organizationId,
        name: "lib",
        sourceType: "fake",
        embeddingProvider: "fake",
        embeddingModel: "fake",
        connectionId: connection!.id,
      });
    await expect(library(b.id)).rejects.toThrow();
    await library(a.id);
    await t.db.delete(schema.users);
    const [after] = await t.db.select().from(schema.connections);
    expect(after).toMatchObject({ id: connection!.id, connectedByUserId: null, status: "active" });
  });
});

describe("lockConnection", () => {
  it("is held until the transaction ends, per connection", async () => {
    /** Whether another session could take the connection's lock right now (released at once). */
    const free = async (connectionId: string) => {
      const { rows } = await t.db.execute<{ free: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`connection:${connectionId}`}, 0)) AS free`,
      );
      return rows[0]!.free;
    };
    await t.db.transaction(async (tx) => {
      await lockConnection(tx, "c-1");
      expect(await free("c-1")).toBe(false);
      expect(await free("c-2")).toBe(true);
    });
    expect(await free("c-1")).toBe(true);
  });
});
