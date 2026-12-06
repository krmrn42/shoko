import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COUNTS_READER_ROLE,
  countsColumns,
  countsViolations,
  createCountsLogin,
  formatCounts,
  readCounts,
} from "../src/counts";
import { redact, runCountsCli } from "../src/counts-cli";
import { migrationsFolder, runMigrations } from "../src/migrate";
import { TEST_DATABASE_URL } from "../src/testing";

/**
 * Issue #248 (D34): agents read production only through the views of schema `counts`, as a
 * login role whose one membership is `counts_reader`.
 *
 * - (a) that role reads every view, and the views answer #152's questions (and #350's);
 * - (b) it is refused every table: a select on any of them, and an insert into any of them;
 * - (c) every column of every view is a number, a boolean, a date or a time, and is on the
 *   list below. A view with a text column fails here, and `readCounts` refuses to read it.
 *
 * Roles belong to the whole cluster and the suites share it, so each run makes its own
 * login roles under random names and drops them; `counts_reader` itself is never dropped.
 */

/** Every view and its columns, in order. A new view or column is added here, by review. */
const ALLOWED_COLUMNS: Record<string, string[]> = {
  accounts: ["accounts", "credential", "google", "google_moved", "other_provider"],
  google_identities: ["identities", "removed"],
  indexes: [
    "counters_key_prefix_idx",
    "google_identities_user_identity_unique",
    "accounts_one_google_per_user",
  ],
  migrations: ["applied", "latest_when"],
  oauth_clients: [
    "clients",
    "with_user",
    "user_gone",
    "release_check",
    "release_check_two_orgs",
    "release_check_one_org",
  ],
  oauth_clients_created: ["minute", "clients"],
  paid_indexing: ["period_start", "period_end", "stored_bytes", "indexed_bytes"],
};

const suffix = randomBytes(4).toString("hex");
const base = new URL(TEST_DATABASE_URL);
const dbName = `${base.pathname.slice(1)}_counts`;
const urlFor = (name: string, user?: { name: string; password: string }) => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${name}`;
  if (user) {
    u.username = user.name;
    u.password = user.password;
  }
  return u.toString();
};
const ownerUrl = urlFor(dbName);
const loginRole = `counts_agent_t${suffix}`;
const rolesToDrop: string[] = [loginRole];
const dbsToDrop: string[] = [dbName];

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const admin = <T>(fn: (c: pg.Client) => Promise<T>) => withClient(TEST_DATABASE_URL, fn);

/** The SQLSTATE a statement fails with, or "ok". */
async function outcome(c: pg.Client, sql: string): Promise<string> {
  try {
    await c.query(sql);
    return "ok";
  } catch (err) {
    return (err as { code?: string }).code ?? "no code";
  }
}

const journal = (): { entries: Array<{ when: number }> } =>
  JSON.parse(readFileSync(path.join(migrationsFolder, "meta/_journal.json"), "utf8"));

let readerUrl = "";

beforeAll(async () => {
  await admin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await c.query(`CREATE DATABASE "${dbName}"`);
  });
  await runMigrations(ownerUrl);
  readerUrl = await createCountsLogin(ownerUrl, { role: loginRole });
});

afterAll(async () => {
  await admin(async (c) => {
    for (const d of dbsToDrop) await c.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`);
    for (const r of rolesToDrop) await c.query(`DROP ROLE IF EXISTS "${r}"`);
  });
});

describe("counts: what agents may read in production", () => {
  it("(a) reads every view, and the views answer #152's questions and #350's", async () => {
    await withClient(ownerUrl, async (c) => {
      for (const u of ["u1", "u2"]) {
        await c.query(
          `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
           VALUES ($1, $1, $1 || '@example.test', true, now(), now())`,
          [u],
        );
      }
      const account = (id: string, provider: string) =>
        c.query(
          `INSERT INTO accounts (id, account_id, provider_id, user_id, created_at, updated_at)
           VALUES ($1, $1, $2, 'u1', now(), now())`,
          [id, provider],
        );
      await account("a1", "credential");
      await account("a2", "credential");
      await account("a3", "google");
      await account("a4", "google-moved");
      await account("a5", "github");
      for (const [id, removed] of [
        ["g1", null],
        ["g2", null],
        ["g3", "2026-12-01 00:00:00+00"],
      ]) {
        await c.query(
          `INSERT INTO google_identities (id, user_id, google_account_id, removed_at)
           VALUES ($1, 'u1', $1, $2)`,
          [id, removed],
        );
      }
      const client = (id: string, name: string, at: string, user: string | null) =>
        c.query(
          `INSERT INTO oauth_clients (id, client_id, name, user_id, redirect_uris, created_at)
           VALUES ($1, $1, $2, $3, '{}', $4)`,
          [id, name, user, at],
        );
      await client("c1", "Release check", "2026-11-27 17:56:10", "u1");
      await client("c2", "Release check two orgs", "2026-11-28 02:08:59", "u2");
      await client("c3", "Claude", "2026-11-28 02:10:01", null);
      await client("c4", "Release check one org", "2026-11-28 02:11:00", "u2");
      // A client whose user is gone: only possible if the cascade failed, so made here with
      // foreign keys off.
      await c.query(`SET session_replication_role = replica`);
      await client("c5", "Cursor", "2026-11-28 02:10:30", "u-gone");
      await c.query(`SET session_replication_role = DEFAULT`);

      // #350: one paid organization in the middle of its period, one free one.
      for (const org of ["org-paid", "org-free"]) {
        await c.query(
          `INSERT INTO organizations (id, name, slug, created_at) VALUES ($1, $1, $1, now())`,
          [org],
        );
      }
      await c.query(
        `INSERT INTO subscriptions (id, organization_id, plan, current_period_start, current_period_end)
         VALUES ('s1', 'org-paid', 'paid', '2026-12-03 10:00:00+00', '2027-01-03 10:00:00+00'),
                ('s2', 'org-free', 'free', NULL, NULL)`,
      );
      const library = (id: string, org: string, bytes: number, deleting: boolean) =>
        c.query(
          `INSERT INTO libraries (id, organization_id, name, source_type, source_config, status,
                                  stored_bytes, embedding_provider, embedding_model,
                                  deletion_requested_at)
           VALUES ($1, $2, $1, 'github', '{}', 'ready', $3, 'fake', 'fake',
                   CASE WHEN $4 THEN now() END)`,
          [id, org, bytes, deleting],
        );
      await library("l1", "org-paid", 1_000_000, false);
      await library("l2", "org-paid", 500_000, false);
      await library("l3", "org-paid", 9_000_000, true); // being deleted: not stored any more
      await library("l4", "org-free", 7_000, false);
      const day = (org: string, d: string, ingested: number) =>
        c.query(
          `INSERT INTO usage_days (organization_id, day, ingested_bytes) VALUES ($1, $2, $3)`,
          [org, d, ingested],
        );
      await day("org-paid", "2026-12-02", 40_000_000); // the period before
      await day("org-paid", "2026-12-03", 2_000_000); // the period's first day
      await day("org-paid", "2026-12-05", 3_000_000);
      await day("org-free", "2026-12-05", 11_000);
    });

    const counts = await readCounts(readerUrl);
    expect(Object.keys(counts).sort()).toEqual(Object.keys(ALLOWED_COLUMNS).sort());
    const last = journal().entries.at(-1)!;
    expect(counts).toEqual({
      migrations: [{ applied: journal().entries.length, latest_when: last.when }],
      accounts: [{ accounts: 5, credential: 2, google: 1, google_moved: 1, other_provider: 1 }],
      google_identities: [{ identities: 3, removed: 1 }],
      oauth_clients: [
        {
          clients: 5,
          with_user: 4,
          user_gone: 1,
          release_check: 1,
          release_check_two_orgs: 1,
          release_check_one_org: 1,
        },
      ],
      // #152's window, 02:08 to 02:11 UTC: the clients of the minutes 02:08, 02:09, 02:10.
      oauth_clients_created: [
        { minute: "2026-11-27T17:56:00.000Z", clients: 1 },
        { minute: "2026-11-28T02:08:00.000Z", clients: 1 },
        { minute: "2026-11-28T02:10:00.000Z", clients: 2 },
        { minute: "2026-11-28T02:11:00.000Z", clients: 1 },
      ],
      indexes: [
        {
          counters_key_prefix_idx: true,
          google_identities_user_identity_unique: true,
          accounts_one_google_per_user: false,
        },
      ],
      paid_indexing: [
        {
          period_start: "2026-12-03",
          period_end: "2027-01-03",
          stored_bytes: 1_500_000,
          indexed_bytes: 5_000_000,
        },
      ],
    });
    const text = formatCounts(counts);
    expect(text).toContain("counts.migrations (1 row)\n  applied=");
    expect(text).toContain("counts.oauth_clients_created (4 rows)");
    expect(text).toContain(
      "period_start=2026-12-03 period_end=2027-01-03 stored_bytes=1500000 indexed_bytes=5000000",
    );
    // Nothing a person typed or an id reaches the output.
    for (const s of ["u1", "@example.test", "org-paid", "Claude", "c1", "l1"]) {
      expect(text).not.toContain(s);
    }
  });

  it("(b) is refused every table: selects and inserts, schemas and functions", async () => {
    await withClient(readerUrl, async (c) => {
      for (const t of ["users", "accounts", "oauth_clients", "connections"]) {
        expect(await outcome(c, `SELECT * FROM public.${t} LIMIT 1`), t).toBe("42501");
      }
      const { rows: tables } = await c.query<{ name: string }>(
        `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
          WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`,
      );
      expect(tables.map((t) => t.name)).toEqual(
        expect.arrayContaining(["drizzle.__drizzle_migrations", "public.users"]),
      );
      expect(tables.length).toBeGreaterThan(40);
      // The login role's sessions are read-only by default...
      const { rows: mode } = await c.query(`SHOW default_transaction_read_only`);
      expect(mode).toEqual([{ default_transaction_read_only: "on" }]);
      expect(await outcome(c, `INSERT INTO public.users DEFAULT VALUES`)).toBe("25006");
      for (const { name } of tables) {
        expect(await outcome(c, `SELECT 1 FROM ${name} LIMIT 1`), name).toBe("42501");
        // ...and even in a read-write transaction it holds no write privilege on any table.
        await c.query("BEGIN READ WRITE");
        expect(await outcome(c, `INSERT INTO ${name} DEFAULT VALUES`), name).toBe("42501");
        await c.query("ROLLBACK");
      }
      // On the views: select, and no other privilege.
      const { rows: privileges } = await c.query(
        `SELECT DISTINCT p AS privilege, has_table_privilege(format('counts.%I', table_name), p) AS held
           FROM information_schema.views,
                unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
          WHERE table_schema = 'counts' ORDER BY 1`,
      );
      expect(privileges).toEqual(
        ["DELETE", "INSERT", "REFERENCES", "SELECT", "TRIGGER", "TRUNCATE", "UPDATE"].map((p) => ({
          privilege: p,
          held: p === "SELECT",
        })),
      );
      for (const schema of ["public", "counts", "drizzle"]) {
        await c.query("BEGIN READ WRITE");
        expect(await outcome(c, `CREATE TABLE ${schema}.t (n int)`), schema).toBe("42501");
        await c.query("ROLLBACK");
      }
      // No function the role could call runs with another role's rights or reads a table.
      const { rows: functions } = await c.query(
        `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname IN ('public', 'counts', 'drizzle')
           AND has_function_privilege(p.oid, 'EXECUTE')`,
      );
      expect(functions).toEqual([]);
    });
  });

  it("(c) every column of every view is a count or a status, by type and by name", async () => {
    const columns = await withClient(readerUrl, countsColumns);
    expect(countsViolations(columns)).toEqual([]);
    const byView: Record<string, string[]> = {};
    for (const col of columns) (byView[col.view] ??= []).push(col.column);
    expect(byView).toEqual(ALLOWED_COLUMNS);

    // The rule catches a view that returns text, and a table, and then nothing is read.
    await withClient(ownerUrl, async (c) => {
      await c.query(`CREATE VIEW counts.addresses AS SELECT email, count(*) FROM users GROUP BY 1`);
      await c.query(`CREATE TABLE counts.notes (body text)`);
      await c.query(`GRANT SELECT ON counts.addresses, counts.notes TO ${COUNTS_READER_ROLE}`);
    });
    try {
      const after = await withClient(readerUrl, countsColumns);
      expect(countsViolations(after)).toEqual([
        "addresses.email: type text is not allowed",
        "notes.body: notes is not a view (relkind r)",
        "notes.body: type text is not allowed",
      ]);
      await expect(readCounts(readerUrl)).rejects.toThrow(
        /breaks its rule; nothing was read:\naddresses\.email: type text is not allowed/,
      );
    } finally {
      await withClient(ownerUrl, (c) =>
        c.query(`DROP VIEW counts.addresses; DROP TABLE counts.notes`),
      );
    }
  });

  it("making the login again gives it a new password, and refuses a role with more rights", async () => {
    const again = await createCountsLogin(ownerUrl, { role: loginRole });
    expect(again).not.toBe(readerUrl);
    expect(new URL(again).username).toBe(loginRole);
    // The old password no longer works.
    await expect(readCounts(readerUrl)).rejects.toMatchObject({ code: "28P01" });
    readerUrl = again;
    await expect(readCounts(readerUrl)).resolves.toHaveProperty("migrations");

    // A role made in Neon's console is a member of neon_superuser, which reads all data;
    // pg_read_all_data stands for it here.
    const wide = `counts_agent_w${suffix}`;
    rolesToDrop.push(wide);
    await admin((c) => c.query(`CREATE ROLE "${wide}" LOGIN IN ROLE pg_read_all_data`));
    await expect(createCountsLogin(ownerUrl, { role: wide })).rejects.toThrow(
      `Role ${wide} has more than counts_reader's rights (member of: counts_reader, pg_read_all_data; special attributes: false)`,
    );
    // ...and nothing was changed: it is still not a member of counts_reader.
    const { rows } = await admin((c) =>
      c.query(`SELECT pg_has_role($1, 'counts_reader', 'MEMBER') AS member`, [wide]),
    );
    expect(rows).toEqual([{ member: false }]);
    await expect(createCountsLogin(ownerUrl, { role: "Robert'); DROP" })).rejects.toThrow(
      "Not a role name",
    );
  });

  it("works as on Neon: an owner that is no superuser migrates a second database and makes the login", async () => {
    // Neon's neondb_owner has CREATEROLE but is no superuser, and created counts_reader itself
    // (so holds it with ADMIN OPTION). Here counts_reader already exists: the migration of a
    // second database on the same cluster skips creating it.
    const ownerRole = {
      name: `counts_owner_t${suffix}`,
      password: randomBytes(16).toString("hex"),
    };
    const db = `${dbName}_neon`;
    const login = `counts_agent_n${suffix}`;
    rolesToDrop.unshift(login);
    rolesToDrop.push(ownerRole.name);
    dbsToDrop.unshift(db);
    await admin(async (c) => {
      await c.query(
        `CREATE ROLE "${ownerRole.name}" LOGIN CREATEROLE PASSWORD '${ownerRole.password}'`,
      );
      await c.query(`GRANT ${COUNTS_READER_ROLE} TO "${ownerRole.name}" WITH ADMIN OPTION`);
      await c.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      await c.query(`CREATE DATABASE "${db}" OWNER "${ownerRole.name}"`);
    });
    const neonOwnerUrl = urlFor(db, ownerRole);
    await runMigrations(neonOwnerUrl);
    const url = await createCountsLogin(neonOwnerUrl, { role: login });
    const counts = await readCounts(url);
    expect(counts.migrations).toEqual([
      { applied: journal().entries.length, latest_when: journal().entries.at(-1)!.when },
    ]);
    await withClient(url, async (c) => {
      expect(await outcome(c, `SELECT 1 FROM public.users`)).toBe("42501");
    });
  });

  it("the command line reads and makes the login with the URL on stdin, and never prints it", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (t: string) => out.push(t), err: (t: string) => err.push(t) };

    expect(await runCountsCli(["read"], `${readerUrl}\n`, io)).toBe(0);
    expect(out.join("\n")).toContain("counts.accounts (1 row)");

    const dir = mkdtempSync(path.join(tmpdir(), "shoko-counts-"));
    try {
      const file = path.join(dir, "database-url-readonly");
      // In production the role is `counts_agent`; roles are cluster-wide, so a test run's own.
      const cliRole = `counts_agent_c${suffix}`;
      rolesToDrop.unshift(cliRole);
      expect(await runCountsCli(["login", file], ownerUrl, io, cliRole)).toBe(0);
      const written = readFileSync(file, "utf8");
      expect(new URL(written).username).toBe(cliRole);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(err.at(-1)).toBe(
        `Role ready: it reads the counts views and is refused the tables. Its connection string is in ${file}.`,
      );
      expect(await runCountsCli(["read"], written, io)).toBe(0);
      for (const line of [...out, ...err]) {
        expect(line).not.toContain(new URL(written).password);
        expect(line).not.toContain(written);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // A wrong password: the error says so, without the URL or the password.
    const wrong = new URL(readerUrl);
    wrong.password = "wrong-password-0123456789";
    err.length = 0;
    expect(await runCountsCli(["read"], wrong.toString(), io)).toBe(1);
    expect(err.join("\n")).toMatch(/password authentication failed/);
    expect(err.join("\n")).not.toContain("wrong-password-0123456789");

    for (const args of [[], ["write"], ["login"]]) {
      expect(await runCountsCli(args, readerUrl, io)).toBe(2);
    }
    expect(await runCountsCli(["read"], "  \n", io)).toBe(2);
    expect(err.at(-1)).toMatch(/^Usage:/);
  });

  it("the package script reads stdin: pnpm --filter @shoko/db counts", () => {
    const dir = fileURLToPath(new URL("..", import.meta.url));
    const tsx = path.join(dir, "../../node_modules/.bin/tsx");
    const run = (input: string) =>
      spawnSync(tsx, ["scripts/counts.ts", "read"], { cwd: dir, input, encoding: "utf8" });
    const ok = run(readerUrl);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain("counts.migrations (1 row)\n  applied=");
    expect(ok.stdout + ok.stderr).not.toContain(new URL(readerUrl).password);
    const empty = run("");
    expect(empty.status).toBe(2);
    expect(empty.stderr).toMatch(/^Usage: /);
  });

  it("redacts a connection string and its password from a message", () => {
    const url = "postgres://counts_agent:s3cr%2Ft@db.example/neondb?sslmode=verify-full";
    expect(redact(`failed for ${url}`, url)).toBe("failed for [connection string]");
    expect(redact("bad password s3cr/t here", url)).toBe("bad password [password] here");
    expect(redact("plain", "not a url")).toBe("plain");
  });
});
