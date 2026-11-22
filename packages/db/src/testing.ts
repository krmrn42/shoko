import { sql } from "drizzle-orm";
import { createDb, type Database } from "./client";
import * as schema from "./schema/index";
import { runMigrations } from "./migrate";

/** The database the test suites use. Created by docker-compose (packages/db/init). */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://shoko:shoko@localhost:55432/shoko_test";

/**
 * Migrate the test database and return a handle plus `truncateAll()`.
 * Test files share one database, so vitest runs files sequentially (vitest.config.ts).
 */
export async function setupTestDatabase(url = TEST_DATABASE_URL) {
  await runMigrations(url);
  const db = createDb({ url, max: 3 });
  return {
    db,
    truncateAll: () => truncateAll(db),
    close: () => db.$client.end(),
  };
}

export async function truncateAll(db: Database): Promise<void> {
  const { rows } = await db.execute<{ tablename: string }>(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '__drizzle%'`,
  );
  if (rows.length === 0) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(", ");
  await db.execute(sql.raw(`TRUNCATE ${list} RESTART IDENTITY CASCADE`));
}

// ---------------------------------------------------------------------------
// Fixtures: plain inserts, no Better Auth involved. For access/tool tests.
// ---------------------------------------------------------------------------

const rid = () => crypto.randomUUID();

export function fixtures(db: Database) {
  return {
    async user(name = "Test User") {
      const id = rid();
      const [row] = await db
        .insert(schema.users)
        .values({ id, name, email: `${id}@example.test`, emailVerified: false })
        .returning();
      return row!;
    },
    async organization(name = "Test Org") {
      const id = rid();
      const [row] = await db
        .insert(schema.organizations)
        .values({ id, name, slug: `org-${id}`, createdAt: new Date() })
        .returning();
      return row!;
    },
    async member(organizationId: string, userId: string, role: "owner" | "admin" | "member") {
      const [row] = await db
        .insert(schema.members)
        .values({ id: rid(), organizationId, userId, role, createdAt: new Date() })
        .returning();
      return row!;
    },
    async agent(
      organizationId: string,
      name = `agent-${rid()}`,
      status: "active" | "disabled" = "active",
    ) {
      const [row] = await db
        .insert(schema.agentIdentities)
        .values({ organizationId, name, status })
        .returning();
      return row!;
    },
    async library(
      organizationId: string,
      name = `lib-${rid()}`,
      status: "ready" | "deleting" = "ready",
    ) {
      const [row] = await db
        .insert(schema.libraries)
        .values({
          organizationId,
          name,
          sourceType: "github_public",
          sourceConfig: { repo: "example/example" },
          status,
          // A library being deleted carries the deletion marker, as the dashboard writes it.
          deletionRequestedAt: status === "deleting" ? new Date() : null,
          embeddingProvider: "fake",
          embeddingModel: "fake",
        })
        .returning();
      return row!;
    },
    async group(organizationId: string, name = `group-${rid()}`) {
      const [row] = await db.insert(schema.groups).values({ organizationId, name }).returning();
      return row!;
    },
    async addToGroup(
      organizationId: string,
      groupId: string,
      principalType: "user" | "agent",
      principalId: string,
    ) {
      const [row] = await db
        .insert(schema.groupMembers)
        .values({ organizationId, groupId, principalType, principalId })
        .returning();
      return row!;
    },
    async grant(organizationId: string, groupId: string, libraryId: string) {
      const [row] = await db
        .insert(schema.libraryGrants)
        .values({ organizationId, groupId, libraryId })
        .returning();
      return row!;
    },
  };
}
