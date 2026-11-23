/**
 * The seed of `pnpm stack up` (scripts/stack-seed.ts): where it refuses to run, and that
 * what it creates is what `shoko-dev-stack` promises its accounts can and cannot read.
 */
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { readableLibraryIds } from "@shoko/access";
import { schema } from "@shoko/db";
import { setupTestDatabase, TEST_DATABASE_URL } from "@shoko/db/testing";
import { createFakeEmbedder, createLibraryIndex, namespaceForLibrary } from "@shoko/search";
import { createMemoryTurbopuffer } from "@shoko/search/testing";
import {
  ACME_DOCS,
  SEED_ACCOUNTS,
  SeedRefusedError,
  seedRefusal,
  seedStack,
} from "../scripts/stack-seed";

const LOCAL = "postgres://shoko:shoko@localhost:55432/shoko_stack_x";

describe("where the seed refuses to run", () => {
  it.each([
    ["a local database in development", { DATABASE_URL: LOCAL, NODE_ENV: "development" }, true],
    ["a local database with NODE_ENV unset", { DATABASE_URL: LOCAL }, true],
    ["127.0.0.1", { DATABASE_URL: "postgres://u:p@127.0.0.1:5432/db" }, true],
    ["production", { DATABASE_URL: LOCAL, NODE_ENV: "production" }, false],
    ["a remote host", { DATABASE_URL: "postgres://u:p@ep-x.neon.tech/shoko" }, false],
    [
      "a host that only starts with localhost",
      { DATABASE_URL: "postgres://localhost.x.io/d" },
      false,
    ],
    [
      "a host query parameter (pg prefers it)",
      { DATABASE_URL: `${LOCAL}?host=db.example.com` },
      false,
    ],
    ["no database", {}, false],
    ["something that is not a URL", { DATABASE_URL: "shoko" }, false],
  ])("%s", (_name, env, allowed) => {
    expect(seedRefusal(env) === null).toBe(allowed);
  });

  it("refuses before it connects or creates anything", async () => {
    await expect(
      seedStack({ DATABASE_URL: "postgres://u:p@ep-x.neon.tech/shoko", NODE_ENV: "development" }),
    ).rejects.toBeInstanceOf(SeedRefusedError);
    await expect(
      seedStack({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: "production" }),
    ).rejects.toBeInstanceOf(SeedRefusedError);
  });
});

describe("what the seed creates", async () => {
  const t = await setupTestDatabase();
  await t.truncateAll();
  afterAll(() => t.close());
  const env = {
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
    WORKER_SHARED_SECRET: "test-worker-secret-0001",
    WEB_PUBLIC_URL: "http://web.test",
    MCP_PUBLIC_URL: "http://localhost:3996",
    EMBEDDING_PROVIDER: "fake",
  };
  const tpuf = createMemoryTurbopuffer();
  const index = createLibraryIndex({ client: tpuf, embedder: createFakeEmbedder() });
  const seeded = await seedStack(env, { index });

  const userId = async (email: string) => {
    const [row] = await t.db
      .select({ id: schema.users.id, verified: schema.users.emailVerified })
      .from(schema.users)
      .where(eq(schema.users.email, email));
    expect(row?.verified).toBe(true);
    return row!.id;
  };
  const reads = async (email: string, organizationId: string) =>
    readableLibraryIds(t.db, { type: "user", id: await userId(email), organizationId });

  it("gives the owner, the admin and the agent the handbook through the group's grant", async () => {
    const { organizationId, libraryId, agentId } = seeded.acme;
    expect(await reads(SEED_ACCOUNTS.owner, organizationId)).toEqual([libraryId]);
    expect(await reads(SEED_ACCOUNTS.admin, organizationId)).toEqual([libraryId]);
    expect(await readableLibraryIds(t.db, { type: "agent", id: agentId, organizationId })).toEqual([
      libraryId,
    ]);
    expect(seeded.apiKey).toMatch(/^shk_/);
  });

  it("gives the member without a grant nothing", async () => {
    expect(await reads(SEED_ACCOUNTS.member, seeded.acme.organizationId)).toEqual([]);
  });

  it("gives the other organization's owner only that organization's library", async () => {
    expect(await reads(SEED_ACCOUNTS.otherOwner, seeded.other.organizationId)).toEqual([
      seeded.other.libraryId,
    ]);
    expect(await reads(SEED_ACCOUNTS.otherOwner, seeded.acme.organizationId)).toEqual([]);
  });

  it("leaves each person in exactly one organization and new@fresh.test unregistered", async () => {
    const memberships = await t.db
      .select({ email: schema.users.email, organizationId: schema.members.organizationId })
      .from(schema.members)
      .innerJoin(schema.users, eq(schema.users.id, schema.members.userId));
    expect(memberships.map((m) => m.email).sort()).toEqual(
      [
        SEED_ACCOUNTS.admin,
        SEED_ACCOUNTS.member,
        SEED_ACCOUNTS.owner,
        SEED_ACCOUNTS.otherOwner,
      ].sort(),
    );
    const users = await t.db.select({ email: schema.users.email }).from(schema.users);
    expect(users.map((u) => u.email)).not.toContain(SEED_ACCOUNTS.unregistered);
  });

  it("indexes the documents and marks both libraries ready", async () => {
    const libraries = await t.db
      .select({ status: schema.libraries.status, documents: schema.libraries.documentCount })
      .from(schema.libraries)
      .orderBy(schema.libraries.name);
    expect(libraries).toEqual([
      { status: "ready", documents: Object.keys(ACME_DOCS).length },
      { status: "ready", documents: 1 },
    ]);
    expect(tpuf.store.has(namespaceForLibrary(seeded.acme.libraryId))).toBe(true);
    expect(tpuf.store.has(namespaceForLibrary(seeded.other.libraryId))).toBe(true);
  });

  it("refuses a database that already has accounts", async () => {
    await expect(seedStack(env, { index })).rejects.toBeInstanceOf(SeedRefusedError);
  });
});
