import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import { migrationsFolder } from "../src/migrate";
import { TEST_DATABASE_URL } from "../src/testing";

/**
 * The migration chain on real Postgres.
 *
 * Production has applied 0000_init through 0005_billing. Those files must never change
 * (drizzle records each file's sha256), later migrations must sort after them, and a
 * database migrated in two steps (through 0002, then to head) must end with exactly the
 * schema of a fresh one. The security migration's backfill must attribute existing
 * organizations to their oldest owner, and 0006 must give a signing key minted before
 * rotation was configured an expiry.
 */

/** sha256 of the SQL files production applied (drizzle.__drizzle_migrations.hash). */
const APPLIED_IN_PRODUCTION: Record<string, string> = {
  "0000_init": "3c60f478d35b22b3771ff07f8eea039a0a00940f2a435e7fc1c8504eb51db65f",
  "0001_ingestion_manifest": "cfc73192c372d0d6257eba98ce4ef8ad46f612dcc3f27f828bff60bac3bb41aa",
  "0002_release_fixes": "a4e3eb511f53ee204ed20bdb0da58576b6cbb2ab22aa0235ded1c78089464726",
  // Applied on 2026-11-22 with the build/launch deploy.
  "0003_incremental_sync": "911c89a973185cf44ea3a88d29b817816c309d395045e2b38b13fb436a49f650",
  "0004_security_review": "8729fa8f44d5bda746084b0bdf4bb0716645adc714d016e38161d3e3db923f23",
  "0005_billing": "df54ebd3a6d8e459446a51a0e90c48d3644d2cc53442f3dd481cd5c32f95334e",
  // Applied in production with the launch deploy that followed (launch head 560557c).
  "0006_jwks_expiry": "5e4aaa50277d9a8caeabf7ae273a20739ab758ddf39ac9a458843c6fb352ab65",
  // Applied in production with the second security review's deploy (0863cc6; still the
  // files of the running commit cb96f5d).
  "0007_sec2_sync_engine": "f2165ce50e73bd452c7f436169a32d9126731c70169d896f5d5864f1a925b14f",
  "0008_billing_credit_control": "aa1d8aa1310008f431721fbeb053dc4722e088e0843e8eeb30394b3d0ed6f0d1",
  "0009_no_unverified_sessions": "d77dc6d355aeee832fc0115367380fa1beb90006c334407372e593917fc125da",
};

interface Journal {
  entries: Array<{ idx: number; when: number; tag: string }>;
}

const journal = (): Journal =>
  JSON.parse(readFileSync(path.join(migrationsFolder, "meta/_journal.json"), "utf8"));
const fileHash = (tag: string) =>
  createHash("sha256")
    .update(readFileSync(path.join(migrationsFolder, `${tag}.sql`)).toString())
    .digest("hex");

const base = new URL(TEST_DATABASE_URL);
const dbName = (suffix: string) => `${base.pathname.slice(1)}_${suffix}`;
const urlFor = (name: string) => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${name}`;
  return u.toString();
};

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function recreate(name: string) {
  await admin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await c.query(`CREATE DATABASE "${name}"`);
  });
}

async function migrateTo(url: string, folder: string) {
  const db = createDb({ url, max: 1 });
  try {
    await migrate(db, { migrationsFolder: folder });
  } finally {
    await db.$client.end();
  }
}

/** A copy of the migrations folder that stops after `lastTag`. */
function folderThrough(lastTag: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "shoko-migrations-"));
  cpSync(migrationsFolder, dir, { recursive: true });
  const j = journal();
  const end = j.entries.findIndex((e) => e.tag === lastTag);
  expect(end).toBeGreaterThanOrEqual(0);
  j.entries = j.entries.slice(0, end + 1);
  writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify(j));
  return dir;
}

/** Everything that makes up the public schema, as sorted text lines. */
async function schemaOf(url: string): Promise<string[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const q = async (sql: string) => (await c.query<{ line: string }>(sql)).rows.map((r) => r.line);
    const lines = [
      ...(await q(`SELECT format('column %s.%s %s %s null=%s default=%s', table_name, column_name,
                    data_type, udt_name, is_nullable, coalesce(column_default, '-')) AS line
                     FROM information_schema.columns WHERE table_schema = 'public'`)),
      ...(await q(`SELECT format('generated %s.%s %s', table_name, column_name,
                    coalesce(generation_expression, '-')) AS line
                     FROM information_schema.columns
                    WHERE table_schema = 'public' AND is_generated = 'ALWAYS'`)),
      ...(await q(`SELECT format('constraint %s %s %s', conrelid::regclass, conname,
                    pg_get_constraintdef(oid)) AS line
                     FROM pg_constraint WHERE connamespace = 'public'::regnamespace`)),
      ...(await q(`SELECT format('index %s', indexdef) AS line FROM pg_indexes
                    WHERE schemaname = 'public'`)),
      ...(await q(`SELECT format('enum %s %s', t.typname,
                    string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)) AS line
                     FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
                    WHERE t.typnamespace = 'public'::regnamespace GROUP BY t.typname`)),
    ];
    return lines.sort();
  } finally {
    await c.end();
  }
}

describe("migration chain", () => {
  const fresh = dbName("mig_fresh");
  const step = dbName("mig_step");
  const step6 = dbName("mig_step6");
  const tmpDirs: string[] = [];

  beforeAll(async () => {
    await recreate(fresh);
    await recreate(step);
    await recreate(step6);
  });
  afterAll(async () => {
    for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
    await admin(async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${fresh}" WITH (FORCE)`);
      await c.query(`DROP DATABASE IF EXISTS "${step}" WITH (FORCE)`);
      await c.query(`DROP DATABASE IF EXISTS "${step6}" WITH (FORCE)`);
    });
  });

  it("keeps the migrations production applied byte for byte, and sorts new ones after them", () => {
    const entries = journal().entries;
    expect(entries.map((e) => e.tag)).toEqual([
      "0000_init",
      "0001_ingestion_manifest",
      "0002_release_fixes",
      "0003_incremental_sync",
      "0004_security_review",
      "0005_billing",
      "0006_jwks_expiry",
      "0007_sec2_sync_engine",
      "0008_billing_credit_control",
      "0009_no_unverified_sessions",
      "0010_activation",
      "0011_signup_proofs",
      "0012_billing_credit_reset",
      "0013_github_app",
      "0014_connectors_github_only",
      "0015_connections",
      "0016_connection_client",
      "0017_connection_client_required",
      "0018_accounts_provider_account_unique",
      "0019_google_identities",
      "0020_counters_key_prefix",
      "0021_consent_return_addresses",
      "0022_budget_alerts",
      "0023_counts_reader",
      "0024_plan_limits",
      "0025_counts_plans_tool_calls_subscriptions",
      "0026_linear_connections",
    ]);
    for (const [tag, hash] of Object.entries(APPLIED_IN_PRODUCTION)) {
      expect(fileHash(tag), tag).toBe(hash);
    }
    // drizzle applies a migration only when its `when` is later than the last applied one.
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
      expect(entries[i]!.idx).toBe(i);
    }
  });

  it("ends with the same schema fresh and in two steps, and backfills organization_states", async () => {
    await migrateTo(urlFor(fresh), migrationsFolder);

    // Production today: migrated through 0002_release_fixes, with data in it.
    const through0002 = folderThrough("0002_release_fixes");
    tmpDirs.push(through0002);
    await migrateTo(urlFor(step), through0002);
    const c = new pg.Client({ connectionString: urlFor(step) });
    await c.connect();
    try {
      const at = (minutes: number) => new Date(Date.UTC(2026, 10, 22, 9, minutes));
      for (const id of ["u-first-owner", "u-second-owner", "u-admin", "u-member"]) {
        await c.query(
          `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
           VALUES ($1, $1, $1 || '@example.test', true, now(), now())`,
          [id],
        );
      }
      for (const id of ["org-a", "org-b", "org-ownerless"]) {
        await c.query(
          `INSERT INTO organizations (id, name, slug, created_at) VALUES ($1, $1, $1, now())`,
          [id],
        );
      }
      const member = (id: string, org: string, user: string, role: string, minute: number) =>
        c.query(
          `INSERT INTO members (id, organization_id, user_id, role, created_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, org, user, role, at(minute)],
        );
      // org-a: the admin joined first, then two owners; the oldest owner is the creator.
      await member("m1", "org-a", "u-admin", "admin", 1);
      await member("m2", "org-a", "u-first-owner", "owner", 2);
      await member("m3", "org-a", "u-second-owner", "owner", 3);
      await member("m4", "org-b", "u-second-owner", "owner", 4);
      await member("m5", "org-b", "u-member", "member", 5);
      await member("m6", "org-ownerless", "u-member", "member", 6);
      const { rows: tables } = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'libraries'`,
      );
      expect(tables[0]!.n).toBe(1);
      await c.query(
        `INSERT INTO libraries (id, organization_id, name, source_type, source_config, status,
                                stored_bytes, embedding_provider, embedding_model)
         VALUES ('lib-1', 'org-a', 'docs', 'github_public', '{"repo":"o/r"}', 'limit_reached', 5,
                 'fake', 'fake'),
                ('lib-2', 'org-b', 'going', 'github_public', '{"repo":"o/r"}', 'deleting', 0,
                 'fake', 'fake')`,
      );
      // Production's signing key was minted before rotation was configured: no expiry.
      // A key minted after it keeps the expiry Better Auth gave it.
      await c.query(
        `INSERT INTO jwkss (id, public_key, private_key, created_at, expires_at) VALUES
           ('key-legacy', 'pub', 'priv', '2026-11-22 08:45:05', NULL),
           ('key-rotating', 'pub', 'priv', '2026-11-22 09:00:00', '2027-01-01 00:00:00')`,
      );
    } finally {
      await c.end();
    }

    await migrateTo(urlFor(step), migrationsFolder);

    expect(await schemaOf(urlFor(step))).toEqual(await schemaOf(urlFor(fresh)));

    const after = new pg.Client({ connectionString: urlFor(step) });
    await after.connect();
    try {
      const { rows } = await after.query<{ organization_id: string; created_by_user_id: string }>(
        `SELECT organization_id, created_by_user_id FROM organization_states
          ORDER BY organization_id`,
      );
      expect(rows).toEqual([
        { organization_id: "org-a", created_by_user_id: "u-first-owner" },
        { organization_id: "org-b", created_by_user_id: "u-second-owner" },
        { organization_id: "org-ownerless", created_by_user_id: null },
      ]);
      const { rows: libs } = await after.query(
        `SELECT id, status, stored_bytes::int AS bytes, manual_sync_at,
                deletion_requested_at IS NOT NULL AS marked, source_type::text AS source,
                last_error LIKE 'This library was added before GitHub repositories went through the Shoko GitHub App%' AS legacy,
                github_installation_id AS installation
           FROM libraries ORDER BY id`,
      );
      // 0007 (second security review N2): a library being deleted gets the deletion marker.
      // 0014 (D25): a public repository added by URL becomes a `github` library without an
      // installation, failed with the message to add it through the app; its rows and
      // index stay. One already being deleted keeps that status.
      const legacy = { source: "github", legacy: true, installation: null };
      expect(libs).toEqual([
        { id: "lib-1", status: "error", bytes: 5, manual_sync_at: null, marked: false, ...legacy },
        {
          id: "lib-2",
          status: "deleting",
          bytes: 0,
          manual_sync_at: null,
          marked: true,
          ...legacy,
        },
      ]);
      const { rows: sources } = await after.query<{ label: string }>(
        `SELECT enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'source_type' ORDER BY e.enumsortorder`,
      );
      expect(sources.map((r) => r.label)).toEqual([
        "github",
        "linear",
        "notion",
        "jira",
        "confluence",
        // 0015: the reference source of the generic connection flow (never in production data).
        "fake",
      ]);
      const { rows: keys } = await after.query(
        `SELECT id, to_char(expires_at, 'YYYY-MM-DD HH24:MI:SS') AS expires FROM jwkss ORDER BY id`,
      );
      expect(keys).toEqual([
        { id: "key-legacy", expires: "2027-02-20 08:45:05" },
        { id: "key-rotating", expires: "2027-01-01 00:00:00" },
      ]);
      const { rows: applied } = await after.query<{ hash: string }>(
        `SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at`,
      );
      expect(applied.map((a) => a.hash)).toEqual(journal().entries.map((e) => fileHash(e.tag)));
      // Migrating again changes nothing.
      await migrateTo(urlFor(step), migrationsFolder);
      const { rows: again } = await after.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`,
      );
      expect(again[0]!.n).toBe(journal().entries.length);
    } finally {
      await after.end();
    }
  });

  it("0015 adds connections beside existing libraries: they keep their tokens and installations, and the tenant rules hold", async () => {
    const name = dbName("mig_step14");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0014 = folderThrough("0014_connectors_github_only");
    tmpDirs.push(through0014);
    await migrateTo(urlFor(name), through0014);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      // What production holds today: a GitHub App library and one with a pasted key.
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES
           ('o-a', 'A', 'a', now()), ('o-b', 'B', 'b', now())`,
      );
      await c.query(
        `INSERT INTO github_installations (id, organization_id, installation_id, account_login, account_type, linked_by_github_login)
         VALUES ('gi-1', 'o-a', 77, 'acme', 'Organization', 'alice')`,
      );
      await c.query(
        `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model, github_installation_id, github_repository_id, credential_ciphertext, credential_key_id)
         VALUES ('l-gh', 'o-a', 'acme/handbook', 'github', 'fake', 'fake', 77, 501, NULL, NULL),
                ('l-key', 'o-a', 'Linear', 'linear', 'fake', 'fake', NULL, NULL, '\\x0102', 'k1')`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));

      const { rows } = await c.query(
        `SELECT id, source_type, connection_id, github_installation_id, credential_key_id
           FROM libraries ORDER BY id`,
      );
      expect(rows).toEqual([
        {
          id: "l-gh",
          source_type: "github",
          connection_id: null,
          github_installation_id: "77",
          credential_key_id: null,
        },
        {
          id: "l-key",
          source_type: "linear",
          connection_id: null,
          github_installation_id: null,
          // 0026 (issue #35) deletes a pasted Linear key; its own test is below.
          credential_key_id: null,
        },
      ]);

      // The new rules, in the migrated database.
      await c.query(
        `INSERT INTO connections (id, organization_id, provider, external_account_id, display_name, client_id)
         VALUES ('c-a', 'o-a', 'fake', 'acct', 'Acct', 'x'), ('c-b', 'o-b', 'fake', 'acct', 'Acct', 'x')`,
      );
      const library = (id: string, org: string, connection: string, extra = "NULL, NULL") =>
        c.query(
          `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model, connection_id, connection_provider, credential_ciphertext, credential_key_id)
           VALUES ($1, $2, $1, 'fake', 'fake', 'fake', $3, 'fake', ${extra})`,
          [id, org, connection],
        );
      await library("l-ok", "o-a", "c-a");
      await expect(library("l-cross", "o-a", "c-b")).rejects.toThrow(/libraries_connection_fk/);
      await expect(library("l-both", "o-a", "c-a", "'\\x01', 'k1'")).rejects.toThrow(
        /libraries_connection_ck/,
      );
      // The fake source cannot exist without a connection (so never with its own URL and token).
      await expect(
        c.query(
          `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model)
           VALUES ('l-fake', 'o-a', 'l-fake', 'fake', 'fake', 'fake')`,
        ),
      ).rejects.toThrow(/libraries_fake_connection_ck/);
      await expect(
        c.query(
          `INSERT INTO connections (id, organization_id, provider, external_account_id, display_name, client_id)
           VALUES ('c-dup', 'o-a', 'fake', 'acct', 'Again', 'x')`,
        ),
      ).rejects.toThrow(/connections_org_provider_account_uq/);
      await expect(
        c.query(`UPDATE connections SET access_token_ciphertext = '\\x01' WHERE id = 'c-a'`),
      ).rejects.toThrow(/connections_token_key_id_ck/);
      await expect(
        c.query(`UPDATE connections SET token_key_id = 'k1' WHERE id = 'c-a'`),
      ).rejects.toThrow(/connections_token_key_id_ck/);
      // A connection cannot be deleted from under its libraries.
      await expect(c.query(`DELETE FROM connections WHERE id = 'c-a'`)).rejects.toThrow(
        /libraries_connection_fk/,
      );
      // Deleting the organization takes libraries, connections and flows together.
      await c.query(`DELETE FROM organizations WHERE id = 'o-a'`);
      const left = await c.query(`SELECT id FROM connections`);
      expect(left.rows).toEqual([{ id: "c-b" }]);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0016 records the provider on libraries read through a connection, leaves the client of existing connections unknown, and ties fake to fake", async () => {
    const name = dbName("mig_step15");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0015 = folderThrough("0015_connections");
    tmpDirs.push(through0015);
    await migrateTo(urlFor(name), through0015);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      // What a database of PR #45 can hold: connections with and without libraries, beside
      // the libraries production has (a GitHub App one, one with a pasted key).
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES
           ('o-a', 'A', 'a', now()), ('o-b', 'B', 'b', now())`,
      );
      await c.query(
        `INSERT INTO connections (id, organization_id, provider, external_account_id, display_name, status, access_token_ciphertext, token_key_id)
         VALUES ('c-a', 'o-a', 'fake', 'acct', 'Acct', 'active', '\\x01', 'k1'),
                ('c-b', 'o-b', 'fake', 'acct', 'Acct', 'needs_reauth', NULL, NULL),
                ('c-lin', 'o-a', 'linear', 'ws', 'Workspace', 'active', NULL, NULL)`,
      );
      await c.query(
        `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model, connection_id, credential_ciphertext, credential_key_id)
         VALUES ('l-fake', 'o-a', 'Acct/Eng', 'fake', 'fake', 'fake', 'c-a', NULL, NULL),
                ('l-fake-b', 'o-b', 'Acct/Eng', 'fake', 'fake', 'fake', 'c-b', NULL, NULL),
                ('l-lin', 'o-a', 'Workspace/Team', 'linear', 'fake', 'fake', 'c-lin', NULL, NULL),
                ('l-key', 'o-a', 'Linear', 'linear', 'fake', 'fake', NULL, '\\x0102', 'k1')`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));

      const { rows: libraries } = await c.query(
        `SELECT id, connection_id, connection_provider, credential_key_id FROM libraries ORDER BY id`,
      );
      expect(libraries).toEqual([
        {
          id: "l-fake",
          connection_id: "c-a",
          connection_provider: "fake",
          credential_key_id: null,
        },
        {
          id: "l-fake-b",
          connection_id: "c-b",
          connection_provider: "fake",
          credential_key_id: null,
        },
        // 0026 (issue #35): a pasted Linear key is deleted (its own test is below).
        { id: "l-key", connection_id: null, connection_provider: null, credential_key_id: null },
        {
          id: "l-lin",
          connection_id: "c-lin",
          connection_provider: "linear",
          credential_key_id: null,
        },
      ]);
      // Nothing can say which client obtained an existing grant. 0017: such a connection
      // is asked to reconnect (that records the client) and holds no client's id meanwhile;
      // its tokens and its libraries are untouched.
      const { rows: connections } = await c.query(
        `SELECT id, status, client_id, token_key_id FROM connections ORDER BY id`,
      );
      expect(connections).toEqual([
        { id: "c-a", status: "needs_reauth", client_id: "unrecorded", token_key_id: "k1" },
        { id: "c-b", status: "needs_reauth", client_id: "unrecorded", token_key_id: null },
        { id: "c-lin", status: "needs_reauth", client_id: "unrecorded", token_key_id: null },
      ]);
      await expect(
        c.query(
          `INSERT INTO connections (id, organization_id, provider, external_account_id, display_name)
           VALUES ('c-none', 'o-a', 'fake', 'other', 'No client')`,
        ),
      ).rejects.toThrow(/client_id/);

      // The new rules, in the migrated database (the reviewer's row on PR #45).
      const library = (id: string, source: string, connection: string, provider: string | null) =>
        c.query(
          `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model, connection_id, connection_provider)
           VALUES ($1, 'o-a', $1, $2, 'fake', 'fake', $3, $4)`,
          [id, source, connection, provider],
        );
      await expect(library("x1", "fake", "c-lin", "linear")).rejects.toThrow(
        /libraries_fake_connection_ck/,
      );
      await expect(library("x2", "fake", "c-lin", "fake")).rejects.toThrow(
        /libraries_connection_provider_fk/,
      );
      await expect(library("x3", "fake", "c-a", null)).rejects.toThrow(
        /libraries_connection_provider_ck/,
      );
      await expect(library("x4", "linear", "c-a", "fake")).rejects.toThrow(
        /libraries_fake_connection_ck/,
      );
      await expect(
        c.query(
          `UPDATE libraries SET connection_id = 'c-lin', connection_provider = 'linear' WHERE id = 'l-fake'`,
        ),
      ).rejects.toThrow(/libraries_fake_connection_ck/);
      await expect(
        c.query(`UPDATE connections SET provider = 'linear' WHERE id = 'c-a'`),
      ).rejects.toThrow(/libraries_connection_provider_fk/);
      await library("ok", "fake", "c-a", "fake");
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0017 keeps the client of connections that have one, and leaves removed and suspended ones in their state", async () => {
    const name = dbName("mig_step16");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0016 = folderThrough("0016_connection_client");
    tmpDirs.push(through0016);
    await migrateTo(urlFor(name), through0016);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES ('o-a', 'A', 'a', now())`,
      );
      // What a database of PR #54 can hold: connections made since (with their client)
      // beside ones from before (without).
      await c.query(
        `INSERT INTO connections (id, organization_id, provider, external_account_id, display_name, status, client_id)
         VALUES ('c-new', 'o-a', 'fake', 'a1', 'New', 'active', 'shoko-stack'),
                ('c-old', 'o-a', 'fake', 'a2', 'Old', 'active', NULL),
                ('c-gone', 'o-a', 'fake', 'a3', 'Gone', 'removed', NULL),
                ('c-held', 'o-a', 'fake', 'a4', 'Held', 'suspended', NULL)`,
      );
      await c.query(
        `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model, connection_id, connection_provider, status)
         VALUES ('l-old', 'o-a', 'Old/Eng', 'fake', 'fake', 'fake', 'c-old', 'fake', 'ready')`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));
      const { rows } = await c.query(`SELECT id, status, client_id FROM connections ORDER BY id`);
      expect(rows).toEqual([
        { id: "c-gone", status: "removed", client_id: "unrecorded" },
        { id: "c-held", status: "suspended", client_id: "unrecorded" },
        { id: "c-new", status: "active", client_id: "shoko-stack" },
        { id: "c-old", status: "needs_reauth", client_id: "unrecorded" },
      ]);
      // The library keeps what it has: what was indexed stays searchable.
      const { rows: libraries } = await c.query(`SELECT id, status, last_error FROM libraries`);
      expect(libraries).toEqual([{ id: "l-old", status: "ready", last_error: null }]);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0018 keeps every existing account and then allows one row per provider identity; 0019 lifts its one Google identity per user", async () => {
    const name = dbName("mig_step17");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0017 = folderThrough("0017_connection_client_required");
    tmpDirs.push(through0017);
    await migrateTo(urlFor(name), through0017);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      // What production holds: one password credential per user, its account id the user's.
      await c.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
         VALUES ('u-a', 'A', 'a@example.test', true, now(), now()),
                ('u-b', 'B', 'b@example.test', false, now(), now())`,
      );
      await c.query(
        `INSERT INTO accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
         VALUES ('a-a', 'u-a', 'credential', 'u-a', 'hash-a', now(), now()),
                ('a-b', 'u-b', 'credential', 'u-b', 'hash-b', now(), now())`,
      );
      const through0018 = folderThrough("0018_accounts_provider_account_unique");
      tmpDirs.push(through0018);
      await migrateTo(urlFor(name), through0018);
      const { rows } = await c.query(`SELECT id, password FROM accounts ORDER BY id`);
      expect(rows).toEqual([
        { id: "a-a", password: "hash-a" },
        { id: "a-b", password: "hash-b" },
      ]);
      const add = (id: string, accountId: string, provider: string, userId: string) =>
        c.query(
          `INSERT INTO accounts (id, account_id, provider_id, user_id, created_at, updated_at)
           VALUES ($1, $2, $3, $4, now(), now())`,
          [id, accountId, provider, userId],
        );
      // A second password credential for the same user, and a Google identity twice: refused.
      await expect(add("a-a2", "u-a", "credential", "u-a")).rejects.toThrow(
        /accounts_provider_account_unique/,
      );
      await add("g-a", "google-sub-1", "google", "u-a");
      await expect(add("g-b", "google-sub-1", "google", "u-b")).rejects.toThrow(
        /accounts_provider_account_unique/,
      );
      // As 0018 left it: a second Google identity on the same account is refused.
      await expect(add("g-a2", "google-sub-2", "google", "u-a")).rejects.toThrow(
        /accounts_one_google_per_user/,
      );
      // Another account's Google identity, and the same id at another provider, are fine.
      await add("g-b2", "google-sub-2", "google", "u-b");
      await add("x-a", "u-a", "other", "u-a");
      // What PR #64 could have written before 0019: the mark of an identity that moved
      // away, and a session.
      await add("m-a", "u-a:google-sub-9", "google-moved", "u-a");
      await c.query(
        `INSERT INTO sessions (id, token, user_id, expires_at, created_at, updated_at)
         VALUES ('s-a', 't-a', 'u-a', now() + interval '1 day', now(), now())`,
      );

      // Issue #87: 0019 on that data.
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));
      // Every way in is kept; only the mark is gone.
      expect(
        (await c.query(`SELECT id FROM accounts ORDER BY id`)).rows.map(
          (r: { id: string }) => r.id,
        ),
      ).toEqual(["a-a", "a-b", "g-a", "g-b2", "x-a"]);
      // Each linked Google identity has its row, dated as the link, with no name yet.
      const identities = await c.query(
        `SELECT i.user_id, i.google_account_id, i.name, i.last_used_at, i.removed_at,
                i.created_at = a.created_at AS dated
           FROM google_identities i
           JOIN accounts a ON a.user_id = i.user_id AND a.account_id = i.google_account_id
          ORDER BY i.user_id`,
      );
      expect(identities.rows).toEqual([
        {
          user_id: "u-a",
          google_account_id: "google-sub-1",
          name: "",
          last_used_at: null,
          removed_at: null,
          dated: true,
        },
        {
          user_id: "u-b",
          google_account_id: "google-sub-2",
          name: "",
          last_used_at: null,
          removed_at: null,
          dated: true,
        },
      ]);
      expect(
        (await c.query(`SELECT google_account_id FROM sessions WHERE id = 's-a'`)).rows,
      ).toEqual([{ google_account_id: null }]);
      // A second Google identity on the same account is now accepted; the same identity on
      // two accounts, or twice, still is not.
      await add("g-a2", "google-sub-3", "google", "u-a");
      await expect(add("g-b3", "google-sub-3", "google", "u-b")).rejects.toThrow(
        /accounts_provider_account_unique/,
      );
      await expect(
        c.query(
          `INSERT INTO google_identities (id, user_id, google_account_id) VALUES ('i-x', 'u-a', 'google-sub-1')`,
        ),
      ).rejects.toThrow(/google_identities_user_identity_unique/);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0021 keeps every consent, with no return address recorded, so each is asked once more", async () => {
    const name = dbName("mig_step20");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0020 = folderThrough("0020_counters_key_prefix");
    tmpDirs.push(through0020);
    await migrateTo(urlFor(name), through0020);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
         VALUES ('u-a', 'A', 'a@example.test', true, now(), now())`,
      );
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES ('o-a', 'A', 'a', now())`,
      );
      await c.query(
        `INSERT INTO oauth_clients (id, client_id, redirect_uris, created_at, updated_at)
         VALUES ('k-a', 'client-a', ARRAY['http://127.0.0.1:53682/callback', 'https://x.example/cb'], now(), now())`,
      );
      // A connection made before #145: client, person, organization, scopes; no address.
      await c.query(
        `INSERT INTO oauth_consents (id, client_id, user_id, reference_id, scopes, created_at, updated_at)
         VALUES ('c-a', 'client-a', 'u-a', 'o-a', ARRAY['openid', 'libraries:read'], now(), now())`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));
      const { rows } = await c.query(
        `SELECT id, client_id, user_id, reference_id, scopes, approved_redirect_uris, registered_redirect_uris
           FROM oauth_consents`,
      );
      expect(rows).toEqual([
        {
          id: "c-a",
          client_id: "client-a",
          user_id: "u-a",
          reference_id: "o-a",
          scopes: ["openid", "libraries:read"],
          approved_redirect_uris: null,
          registered_redirect_uris: null,
        },
      ]);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0022 adds budget_alerts beside a paid organization, which has sent none yet; one row per owner and period", async () => {
    const name = dbName("mig_step21");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0021 = folderThrough("0021_consent_return_addresses");
    tmpDirs.push(through0021);
    await migrateTo(urlFor(name), through0021);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
         VALUES ('u-a', 'A', 'a@example.test', true, now(), now())`,
      );
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES ('o-a', 'A', 'a', now())`,
      );
      await c.query(
        `INSERT INTO subscriptions (id, organization_id, plan, state, spend_ceiling_cents)
         VALUES ('s-a', 'o-a', 'paid', 'active', 5000)`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));
      expect((await c.query(`SELECT * FROM budget_alerts`)).rows).toEqual([]);
      const period = "2026-12-01T00:00:00Z";
      const insert = () =>
        c.query(
          `INSERT INTO budget_alerts (organization_id, user_id, period_start) VALUES ('o-a', 'u-a', $1)`,
          [period],
        );
      await insert();
      await expect(insert()).rejects.toThrow(/budget_alerts_pk/);
      // A new row is still to send: no key used yet, due at once.
      const [row] = (
        await c.query(
          `SELECT sent_at, attempt, key_used_at, key_maybe_taken, sending, lease_token, next_attempt_at <= now() AS due FROM budget_alerts`,
        )
      ).rows;
      expect(row).toEqual({
        sent_at: null,
        attempt: 0,
        key_used_at: null,
        key_maybe_taken: false,
        sending: false,
        lease_token: null,
        due: true,
      });
      // Deleting the person or the organization removes their rows.
      await c.query(`DELETE FROM users WHERE id = 'u-a'`);
      expect((await c.query(`SELECT * FROM budget_alerts`)).rows).toEqual([]);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0023 only adds the counts views and their reader: public is unchanged, and the views count the data already there", async () => {
    const name = dbName("mig_step22");
    await recreate(name);
    const through0022 = folderThrough("0022_budget_alerts");
    tmpDirs.push(through0022);
    await migrateTo(urlFor(name), through0022);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
         VALUES ('u-a', 'A', 'a@example.test', true, now(), now())`,
      );
      await c.query(
        `INSERT INTO accounts (id, account_id, provider_id, user_id, created_at, updated_at)
         VALUES ('a-1', 'a-1', 'credential', 'u-a', now(), now()),
                ('a-2', 'g-1', 'google', 'u-a', now(), now())`,
      );
      await c.query(
        `INSERT INTO oauth_clients (id, client_id, name, user_id, redirect_uris, created_at)
         VALUES ('c-1', 'c-1', 'Release check', 'u-a', '{}', '2026-11-27 17:56:00')`,
      );
      const before = await schemaOf(urlFor(name));
      // The code running now keeps working: 0023 changes nothing in public.
      // Stop at 0023: 0024 adds plan_limits to public.
      const through0023 = folderThrough("0023_counts_reader");
      tmpDirs.push(through0023);
      await migrateTo(urlFor(name), through0023);
      expect(await schemaOf(urlFor(name))).toEqual(before);
      const { rows: accounts } = await c.query(`SELECT * FROM counts.accounts`);
      expect(accounts).toEqual([
        { accounts: "2", credential: "1", google: "1", google_moved: "0", other_provider: "0" },
      ]);
      const { rows: clients } = await c.query(
        `SELECT clients, release_check, user_gone FROM counts.oauth_clients`,
      );
      expect(clients).toEqual([{ clients: "1", release_check: "1", user_gone: "0" }]);
      // The reader may use the schema and select the views, and nothing in public.
      const { rows: grants } = await c.query(
        `SELECT has_schema_privilege('counts_reader', 'counts', 'USAGE') AS counts_usage,
                has_table_privilege('counts_reader', 'counts.accounts', 'SELECT') AS views,
                has_table_privilege('counts_reader', 'public.accounts', 'SELECT') AS tables,
                (SELECT rolcanlogin FROM pg_roles WHERE rolname = 'counts_reader') AS login`,
      );
      expect(grants).toEqual([{ counts_usage: true, views: true, tables: false, login: false }]);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0024 adds plan_limits with a row per plan and no daily limit, beside a paid organization; N is a positive number or unset", async () => {
    const name = dbName("mig_step23");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0023 = folderThrough("0023_counts_reader");
    tmpDirs.push(through0023);
    await migrateTo(urlFor(name), through0023);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES ('o-a', 'A', 'a', now())`,
      );
      await c.query(
        `INSERT INTO subscriptions (id, organization_id, plan, state) VALUES ('s-a', 'o-a', 'paid', 'active')`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));
      // Shipped unset: no plan has a daily limit, so nothing is paced (issue #376).
      const { rows } = await c.query(
        `SELECT plan, daily_operations, paced_operations_per_minute FROM plan_limits ORDER BY plan`,
      );
      expect(rows).toEqual([
        { plan: "free", daily_operations: null, paced_operations_per_minute: 10 },
        { plan: "paid", daily_operations: null, paced_operations_per_minute: 10 },
      ]);
      expect((await c.query(`SELECT id FROM subscriptions`)).rows).toEqual([{ id: "s-a" }]);
      // Setting N is an update of a row.
      await c.query(`UPDATE plan_limits SET daily_operations = 1000 WHERE plan = 'free'`);
      await expect(
        c.query(`UPDATE plan_limits SET daily_operations = 0 WHERE plan = 'free'`),
      ).rejects.toThrow(/plan_limits_daily_operations_positive/);
      await expect(
        c.query(`UPDATE plan_limits SET paced_operations_per_minute = 0 WHERE plan = 'free'`),
      ).rejects.toThrow(/plan_limits_paced_operations_range/);
      await expect(
        c.query(`UPDATE plan_limits SET paced_operations_per_minute = 301 WHERE plan = 'free'`),
      ).rejects.toThrow(/plan_limits_paced_operations_range/);
      await expect(c.query(`INSERT INTO plan_limits (plan) VALUES ('free')`)).rejects.toThrow(
        /plan_limits_pkey/,
      );
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0025 only adds three counts views for the reader: public is unchanged, and they count the data already there", async () => {
    const name = dbName("mig_step24");
    await recreate(name);
    const through0024 = folderThrough("0024_plan_limits");
    tmpDirs.push(through0024);
    await migrateTo(urlFor(name), through0024);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at)
         VALUES ('o-a', 'A', 'a', now()), ('o-b', 'B', 'b', now())`,
      );
      await c.query(
        `INSERT INTO subscriptions (id, organization_id, plan, state)
         VALUES ('s-a', 'o-a', 'paid', 'past_due'), ('s-b', 'o-b', 'free', 'active')`,
      );
      await c.query(`UPDATE plan_limits SET daily_operations = 500 WHERE plan = 'free'`);
      const before = await schemaOf(urlFor(name));
      // The code running now keeps working: 0025 changes nothing in public.
      const through0025 = folderThrough("0025_counts_plans_tool_calls_subscriptions");
      tmpDirs.push(through0025);
      await migrateTo(urlFor(name), through0025);
      expect(await schemaOf(urlFor(name))).toEqual(before);
      // Today's counter and the read in one transaction, so the UTC day cannot turn between.
      await c.query("BEGIN");
      await c.query(
        `INSERT INTO counters (key, window_start, count, expires_at)
         VALUES ('tool-calls:' || to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') || ':o-a',
                 now(), 3, now() + interval '2 days')`,
      );
      const { rows } = await c.query(
        `SELECT l.plans, l.free_daily_operations, l.paid_daily_operations,
                t.organizations AS tool_call_organizations, t.day = (now() AT TIME ZONE 'UTC')::date AS today,
                s.subscriptions, s.paid_past_due, s.free_active, s.paid_active
           FROM counts.plan_limits l, counts.tool_calls t, counts.subscriptions s`,
      );
      await c.query("COMMIT");
      expect(rows).toEqual([
        {
          plans: "2",
          free_daily_operations: 500,
          paid_daily_operations: null,
          tool_call_organizations: "1",
          today: true,
          // One organization on each plan: the total, and no pair (each plan is under 5).
          subscriptions: "2",
          paid_past_due: null,
          free_active: null,
          paid_active: null,
        },
      ]);
      // The reader selects the new views, and still nothing in public.
      const { rows: grants } = await c.query(
        `SELECT has_table_privilege('counts_reader', 'counts.plan_limits', 'SELECT') AS plan_limits,
                has_table_privilege('counts_reader', 'counts.tool_calls', 'SELECT') AS tool_calls,
                has_table_privilege('counts_reader', 'counts.subscriptions', 'SELECT') AS subscriptions,
                has_table_privilege('counts_reader', 'public.subscriptions', 'SELECT') AS tables`,
      );
      expect(grants).toEqual([
        { plan_limits: true, tool_calls: true, subscriptions: true, tables: false },
      ]);
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("0026 fails the libraries added with a pasted Linear key, deletes the key, and ties linear to Linear's connections", async () => {
    const name = dbName("mig_step25");
    await recreate(name);
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0025 = folderThrough("0025_counts_plans_tool_calls_subscriptions");
    tmpDirs.push(through0025);
    await migrateTo(urlFor(name), through0025);
    const c = new pg.Client({ connectionString: urlFor(name) });
    await c.connect();
    try {
      // What production can hold: Linear libraries with a pasted key (one synced, one being
      // deleted), a Notion one with its key, and a fake connection's library.
      await c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES ('o-a', 'A', 'a', now())`,
      );
      await c.query(
        `INSERT INTO connections (id, organization_id, provider, external_account_id, display_name, status, client_id)
         VALUES ('c-fake', 'o-a', 'fake', 'acct', 'Acct', 'active', 'shoko-dev'),
                ('c-lin', 'o-a', 'linear', 'ws', 'Workspace', 'active', 'lin-client')`,
      );
      await c.query(
        `INSERT INTO libraries (id, organization_id, name, source_type, status, last_error, embedding_provider, embedding_model, credential_ciphertext, credential_key_id, deletion_requested_at, last_synced_at, document_count, connection_id, connection_provider)
         VALUES ('l-key', 'o-a', 'Linear', 'linear', 'ready', NULL, 'fake', 'fake', '\\x0102', 'k1', NULL, now(), 7, NULL, NULL),
                ('l-gone', 'o-a', 'Linear old', 'linear', 'deleting', NULL, 'fake', 'fake', '\\x0103', 'k1', now(), NULL, 0, NULL, NULL),
                ('l-notion', 'o-a', 'Notion', 'notion', 'ready', NULL, 'fake', 'fake', '\\x0104', 'k1', NULL, now(), 3, NULL, NULL),
                ('l-fake', 'o-a', 'Acct/Eng', 'fake', 'ready', NULL, 'fake', 'fake', NULL, NULL, NULL, now(), 2, 'c-fake', 'fake')`,
      );
      await migrateTo(urlFor(name), migrationsFolder);
      expect(await schemaOf(urlFor(name))).toEqual(await schemaOf(urlFor(fresh)));
      const { rows } = await c.query(
        `SELECT id, status, last_error, credential_ciphertext IS NULL AS no_key, credential_key_id, document_count
           FROM libraries ORDER BY id`,
      );
      expect(rows).toEqual([
        {
          id: "l-fake",
          status: "ready",
          last_error: null,
          no_key: true,
          credential_key_id: null,
          document_count: 2,
        },
        // Being deleted: keeps its state; its key is gone all the same.
        {
          id: "l-gone",
          status: "deleting",
          last_error: null,
          no_key: true,
          credential_key_id: null,
          document_count: 0,
        },
        // Its index stays (still searchable); it says what to do.
        {
          id: "l-key",
          status: "error",
          // The text of `pastedKeyLibraryMessage("Linear")` (pinned in the worker's tests).
          last_error: expect.stringMatching(/^This library was added with a pasted Linear API key/),
          no_key: true,
          credential_key_id: null,
          document_count: 7,
        },
        // Sources that still take a pasted key are untouched.
        {
          id: "l-notion",
          status: "ready",
          last_error: null,
          no_key: false,
          credential_key_id: "k1",
          document_count: 3,
        },
      ]);

      // The new rule: linear reads only through Linear, and Linear reads only linear.
      const library = (
        id: string,
        source: string,
        connection: string | null,
        provider: string | null,
        key: string | null,
      ) =>
        c.query(
          `INSERT INTO libraries (id, organization_id, name, source_type, embedding_provider, embedding_model, connection_id, connection_provider, credential_ciphertext, credential_key_id)
           VALUES ($1, 'o-a', $1, $2, 'fake', 'fake', $3, $4, $5::bytea, $6)`,
          [id, source, connection, provider, key, key ? "k1" : null],
        );
      await expect(library("x1", "linear", null, null, "\\x01")).rejects.toThrow(
        /libraries_linear_connection_ck/,
      );
      await expect(library("x2", "notion", "c-lin", "linear", null)).rejects.toThrow(
        /libraries_linear_connection_ck/,
      );
      await expect(library("x3", "linear", "c-fake", "fake", null)).rejects.toThrow(
        /libraries_(fake|linear)_connection_ck/,
      );
      await expect(
        c.query(
          `UPDATE libraries SET credential_ciphertext = '\\x09', credential_key_id = 'k1' WHERE id = 'l-key'`,
        ),
      ).rejects.toThrow(/libraries_linear_connection_ck/);
      await library("ok", "linear", "c-lin", "linear", null);
      await library("ok-notion", "notion", null, null, "\\x01");
    } finally {
      await c.end();
      await admin((a) => a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("from production today (through 0006) ends with the fresh schema, and ends unverified sessions (0009)", async () => {
    await migrateTo(urlFor(fresh), migrationsFolder);
    const through0006 = folderThrough("0006_jwks_expiry");
    tmpDirs.push(through0006);
    await migrateTo(urlFor(step6), through0006);
    const c = new pg.Client({ connectionString: urlFor(step6) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at) VALUES
           ('u-verified', 'V', 'v@example.test', true, now(), now()),
           ('u-pending', 'P', 'p@example.test', false, now(), now())`,
      );
      await c.query(
        `INSERT INTO sessions (id, token, user_id, expires_at, created_at, updated_at) VALUES
           ('s-verified', 't-verified', 'u-verified', now() + interval '1 day', now(), now()),
           ('s-pending', 't-pending', 'u-pending', now() + interval '1 day', now(), now())`,
      );
    } finally {
      await c.end();
    }

    await migrateTo(urlFor(step6), migrationsFolder);
    expect(await schemaOf(urlFor(step6))).toEqual(await schemaOf(urlFor(fresh)));

    const after = new pg.Client({ connectionString: urlFor(step6) });
    await after.connect();
    try {
      const { rows } = await after.query(`SELECT id FROM sessions ORDER BY id`);
      expect(rows).toEqual([{ id: "s-verified" }]);
    } finally {
      await after.end();
    }
  });
});
