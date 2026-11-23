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
    // Issue #52: and to a connection of the provider the library says it is read through.
    expect(references(schema.libraries)).toContain(
      "connection_id,organization_id,connection_provider -> connections(id,organization_id,provider) no action",
    );
  });

  it("a fake library is read through a connection of the fake provider, and no other library is", async () => {
    const f = fixtures(t.db);
    const org = await f.organization("A");
    const connection = async (provider: string) =>
      (
        await t.db
          .insert(schema.connections)
          .values({
            organizationId: org.id,
            provider,
            externalAccountId: "acct",
            displayName: "Acct",
            clientId: "shoko-dev",
          })
          .returning()
      )[0]!;
    const [fake, linear] = [await connection("fake"), await connection("linear")];
    let n = 0;
    const library = (values: Partial<typeof schema.libraries.$inferInsert>) =>
      t.db.insert(schema.libraries).values({
        organizationId: org.id,
        name: `lib-${n++}`,
        sourceType: "fake",
        embeddingProvider: "fake",
        embeddingModel: "fake",
        ...values,
      });
    const refused = async (values: Partial<typeof schema.libraries.$inferInsert>, by: RegExp) => {
      const error = await library(values).then(
        () => null,
        (e: Error & { cause?: Error }) => e,
      );
      expect(`${error?.message} ${error?.cause?.message}`).toMatch(by);
    };
    await library({ connectionId: fake.id, connectionProvider: "fake" });
    // The reviewer's hand-written row: a fake library behind another provider's connection,
    // which would bring its own base URL.
    await refused(
      { connectionId: linear.id, connectionProvider: "linear" },
      /libraries_fake_connection_ck/,
    );
    // Saying "fake" about a connection that is not: the reference does not exist.
    await refused(
      { connectionId: linear.id, connectionProvider: "fake" },
      /libraries_connection_provider_fk/,
    );
    // The provider is always stated with the connection, and never without one.
    await refused({ connectionId: fake.id }, /libraries_connection_provider_ck/);
    await refused({ connectionProvider: "fake" }, /libraries_connection_provider_ck/);
    // And the other way round: the fake provider's connection reads only fake libraries.
    await refused(
      { sourceType: "linear", connectionId: fake.id, connectionProvider: "fake" },
      /libraries_fake_connection_ck/,
    );
    await library({ sourceType: "linear", connectionId: linear.id, connectionProvider: "linear" });
    // A connection cannot change provider under its libraries.
    await expect(
      t.db.execute(sql`UPDATE connections SET provider = 'linear' WHERE id = ${fake.id}`),
    ).rejects.toThrow();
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
        clientId: "shoko-dev",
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
        connectionProvider: "fake",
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
