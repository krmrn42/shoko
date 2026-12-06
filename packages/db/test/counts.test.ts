import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COUNTS_CONNECTION_LIMIT,
  COUNTS_READER_ROLE,
  countsColumns,
  countsRoleExcess,
  countsViolations,
  createCountsLogin,
  readCounts,
} from "../src/counts";
import { redact, runCountsJob, runCountsLogin } from "../src/counts-cli";
import { migrationsFolder, runMigrations } from "../src/migrate";
import { TEST_DATABASE_URL } from "../src/testing";

/**
 * Issue #248 (D34): agents read production only through the views of schema `counts`, as a
 * login role whose one membership is `counts_reader`. The properties, each tested below:
 *
 * - (a) the role reads every view, and the views answer #152's questions and #350's;
 * - (b) in its database it is refused every table, every write and every temporary object,
 *   and holds at most `COUNTS_CONNECTION_LIMIT` connections;
 * - (c) every column of every view is a number, a boolean, a date or a time, and is on the
 *   list below; a view with a text column fails here, and `readCounts` refuses to read it;
 * - (d) no view describes one organization: values over organizations are aggregates, null
 *   while fewer than 5 contribute, and sizes are coarse, never exact sums;
 * - (e) `counts:login` writes a connection string only for a role that can do nothing a role
 *   without grants cannot, except read these views;
 * - (f) no entry point prints the connection string.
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
  indexing: [
    "paid_organizations",
    "paid_indexed_over_stored",
    "paid_indexed_over_twice_stored",
    "organizations_indexing_7d",
    "organizations_storing",
    "indexed_7d_percent_of_stored",
  ],
  migrations: ["applied", "latest_when"],
  oauth_clients: [
    "clients",
    "with_user",
    "user_gone",
    "release_check",
    "release_check_two_orgs",
    "release_check_one_org",
    "created_20261128_0208_0211",
  ],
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

/** In the owner's session, a change that is rolled back: nobody else ever sees it. */
const rolledBack = <T>(fn: (c: pg.Client) => Promise<T>) =>
  withClient(ownerUrl, async (c) => {
    await c.query("BEGIN");
    try {
      return await fn(c);
    } finally {
      await c.query("ROLLBACK");
    }
  });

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
  it("(a) reads every view, and the views answer #152's questions", async () => {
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
      await client("c2", "Release check two orgs", "2026-11-28 02:08:00", "u2");
      await client("c3", "Claude", "2026-11-28 02:10:59.999", null);
      await client("c4", "Release check one org", "2026-11-28 02:11:00", "u2");
      // A client whose user is gone: only possible if the cascade failed, so made here with
      // foreign keys off.
      await c.query(`SET session_replication_role = replica`);
      await client("c5", "Cursor", "2026-11-28 02:07:59", "u-gone");
      await c.query(`SET session_replication_role = DEFAULT`);
    });

    const counts = await readCounts(readerUrl);
    expect(Object.keys(counts).sort()).toEqual(Object.keys(ALLOWED_COLUMNS).sort());
    const last = journal().entries.at(-1)!;
    expect(counts).toMatchObject({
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
          // #152's window, 02:08 to 02:11 UTC: from 02:08:00, up to but not 02:11:00.
          created_20261128_0208_0211: 2,
        },
      ],
      indexes: [
        {
          counters_key_prefix_idx: true,
          google_identities_user_identity_unique: true,
          accounts_one_google_per_user: false,
        },
      ],
    });
    // Nothing a person typed or an id reaches the output.
    const text = JSON.stringify(counts);
    for (const s of ["u1", "@example.test", "Claude", "Cursor", "c1", "a1", "g1"]) {
      expect(text).not.toContain(`"${s}`);
    }
  });

  it("(b) is refused every table, every write and every temporary object, and holds at most 2 connections", async () => {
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
      // Its sessions are read-only by default (a default only: the role may change it)...
      const { rows: mode } = await c.query(`SHOW default_transaction_read_only`);
      expect(mode).toEqual([{ default_transaction_read_only: "on" }]);
      expect(await outcome(c, `INSERT INTO public.users DEFAULT VALUES`)).toBe("25006");
      for (const { name } of tables) {
        expect(await outcome(c, `SELECT 1 FROM ${name} LIMIT 1`), name).toBe("42501");
        // ...and in a read-write transaction it holds no write privilege on any table.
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
      // No table, temporary table or temporary function, even after lifting its defaults.
      await c.query(`SET statement_timeout = 0`);
      for (const sql of [
        "CREATE TABLE public.t (n int)",
        "CREATE TABLE counts.t (n int)",
        "CREATE TABLE drizzle.t (n int)",
        "CREATE TEMP TABLE t AS SELECT g FROM generate_series(1, 10) g",
        "CREATE FUNCTION pg_temp.f() RETURNS int LANGUAGE sql AS 'SELECT 1'",
      ]) {
        await c.query("BEGIN READ WRITE");
        expect(await outcome(c, sql), sql).toBe("42501");
        await c.query("ROLLBACK");
      }
      // No function in our schemas it could call.
      const { rows: functions } = await c.query(
        `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname IN ('public', 'counts', 'drizzle')
           AND has_function_privilege(p.oid, 'EXECUTE')`,
      );
      expect(functions).toEqual([]);

      // A leaked credential holds at most COUNTS_CONNECTION_LIMIT of the database's
      // connections: this one, one more, and the next is refused.
      expect(COUNTS_CONNECTION_LIMIT).toBe(2);
      await withClient(readerUrl, async () => {
        await expect(withClient(readerUrl, async () => "connected")).rejects.toMatchObject({
          code: "53300",
        });
      });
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

  it("(d) no view describes one organization: #350's numbers are aggregates, null under 5 organizations", async () => {
    const indexing = async () => (await readCounts(readerUrl)).indexing;
    await withClient(ownerUrl, async (c) => {
      await c.query(`SET session_replication_role = replica`); // no users needed for these rows
      for (let i = 1; i <= 5; i++) {
        await c.query(
          `INSERT INTO organizations (id, name, slug, created_at) VALUES ($1, $1, $1, now())`,
          [`o${i}`],
        );
      }
    });
    const paid = (org: string) =>
      withClient(ownerUrl, async (c) => {
        // A period that began 3 days ago (UTC); the day before it does not count.
        await c.query(
          `INSERT INTO subscriptions (id, organization_id, plan, current_period_start, current_period_end)
           VALUES ($1, $1, 'paid', now() - interval '3 days', now() + interval '27 days')`,
          [org],
        );
      });
    const library = (org: string, bytes: number) =>
      withClient(ownerUrl, (c) =>
        c.query(
          `INSERT INTO libraries (id, organization_id, name, source_type, source_config, status,
                                  stored_bytes, embedding_provider, embedding_model)
           VALUES ($1 || '-lib', $1, $1, 'github', '{}', 'ready', $2, 'fake', 'fake')`,
          [org, bytes],
        ),
      );
    const indexed = (org: string, daysAgo: number, bytes: number) =>
      withClient(ownerUrl, (c) =>
        c.query(
          `INSERT INTO usage_days (organization_id, day, ingested_bytes)
           VALUES ($1, (now() AT TIME ZONE 'UTC')::date - $2::int, $3)`,
          [org, daysAgo, bytes],
        ),
      );

    // Four paid organizations: only how many there are.
    for (const [org, stored, idx] of [
      ["o1", 1000, 500],
      ["o2", 1000, 1500],
      ["o3", 1000, 2500],
      ["o4", 1000, 100],
    ] as const) {
      await paid(org);
      await library(org, stored);
      await indexed(org, 1, idx);
      await indexed(org, 5, 1_000_000); // before the period began, and still in the 7 days
    }
    expect(await indexing()).toEqual([
      {
        paid_organizations: 4,
        paid_indexed_over_stored: null,
        paid_indexed_over_twice_stored: null,
        organizations_indexing_7d: 4,
        organizations_storing: 4,
        indexed_7d_percent_of_stored: null,
      },
    ]);

    // The fifth: the aggregates appear, and none of them is one organization's.
    await paid("o5");
    await library("o5", 1000);
    await indexed("o5", 0, 900);
    await indexed("o5", 8, 7_000_000); // outside the 7 days
    expect(await indexing()).toEqual([
      {
        paid_organizations: 5,
        paid_indexed_over_stored: 2, // o2 (1.5x) and o3 (2.5x)
        paid_indexed_over_twice_stored: 1, // o3
        organizations_indexing_7d: 5,
        organizations_storing: 5,
        // 4,005,500 indexed against 5,000 stored is 80,110%: rounded down to 50,000.
        indexed_7d_percent_of_stored: 50_000,
      },
    ]);
    // No exact sum: a sixth organization that stores 1,000 bytes and indexes nothing moves
    // the ratio to 66,758%, still shown as 50,000, so the two reads do not give its size.
    await withClient(ownerUrl, (c) =>
      c.query(
        `INSERT INTO organizations (id, name, slug, created_at) VALUES ('o6', 'o6', 'o6', now())`,
      ),
    );
    await library("o6", 1000);
    expect(await indexing()).toEqual([
      expect.objectContaining({ organizations_storing: 6, indexed_7d_percent_of_stored: 50_000 }),
    ]);
    // The steps: 1, 2 and 5 times a power of ten, and 0 under 1%.
    const step = async (indexedBytes: number, storedBytes: number) =>
      rolledBack(async (c) => {
        // o1 indexes `indexedBytes` today, o2 to o5 one byte each; all libraries store
        // `storedBytes` together.
        await c.query(`DELETE FROM usage_days`);
        await c.query(
          `INSERT INTO usage_days (organization_id, day, ingested_bytes)
           SELECT o, (now() AT TIME ZONE 'UTC')::date, CASE WHEN o = 'o1' THEN $1::bigint ELSE 1 END
             FROM unnest(ARRAY['o1', 'o2', 'o3', 'o4', 'o5']) o`,
          [indexedBytes],
        );
        await c.query(`UPDATE libraries SET stored_bytes = 1`);
        await c.query(`UPDATE libraries SET stored_bytes = $1 - 5 WHERE organization_id = 'o1'`, [
          storedBytes,
        ]);
        const { rows } = await c.query(
          `SELECT indexed_7d_percent_of_stored AS pct FROM counts.indexing`,
        );
        return Number(rows[0].pct);
      });
    expect(await step(0, 100_000)).toBe(0);
    expect(await step(1_500, 100_000)).toBe(1);
    expect(await step(4_900, 100_000)).toBe(2);
    expect(await step(9_000, 100_000)).toBe(5);
    expect(await step(250_000, 100_000)).toBe(200);
    // Every other view counts rows, not organizations.
    const { rows } = await withClient(readerUrl, (c) =>
      c.query(
        `SELECT table_name::text AS view FROM information_schema.views
          WHERE table_schema = 'counts' ORDER BY 1`,
      ),
    );
    expect(rows.map((r) => r.view)).toEqual(Object.keys(ALLOWED_COLUMNS).sort());
  });

  it("(e) counts:login makes the login from nothing, and refuses one that could do more than read the views", async () => {
    // An existing login with direct grants on tables (the first review's proof), or in
    // pg_read_all_data (standing in for a role made on Neon's Roles page, a member of
    // neon_superuser): it is removed with its grants and made again with none.
    for (const [role, setup] of [
      [
        `counts_agent_g${suffix}`,
        (r: string) => `GRANT SELECT ON connections, accounts, sessions TO "${r}"`,
      ],
      [`counts_agent_w${suffix}`, (r: string) => `GRANT pg_read_all_data TO "${r}"`],
    ] as const) {
      rolesToDrop.push(role);
      await admin((c) => c.query(`CREATE ROLE "${role}" LOGIN`));
      await withClient(ownerUrl, (c) => c.query(setup(role)));
      const url = await createCountsLogin(ownerUrl, { role });
      await withClient(url, async (c) => {
        expect(await outcome(c, `SELECT 1 FROM public.accounts`)).toBe("42501");
      });
      await expect(rolledBack((c) => countsRoleExcess(c, role))).resolves.toEqual([]);
    }

    // The other ways in, each in a transaction that is rolled back, so the shared
    // counts_reader is never changed for anyone else.
    const excess = (setup: string) =>
      rolledBack(async (c) => {
        await c.query(setup);
        return countsRoleExcess(c, loginRole);
      });
    expect(await excess(`SELECT 1`)).toEqual([]);
    // A privilege inherited through counts_reader.
    expect(await excess(`GRANT SELECT ON users TO ${COUNTS_READER_ROLE}`)).toEqual([
      "SELECT on relation public.users",
    ]);
    // What the privilege functions see that a list of grants does not (the second and third
    // reviews' proofs): columns only, PUBLIC on a relation, a column or a large object, a
    // large object granted or owned, default privileges, a function it could call.
    expect(await excess(`GRANT SELECT (email) ON users TO ${COUNTS_READER_ROLE}`)).toEqual([
      "SELECT on column public.users (email)",
    ]);
    expect(await excess(`GRANT SELECT ON accounts TO PUBLIC`)).toEqual([
      "SELECT on relation public.accounts",
    ]);
    expect(await excess(`GRANT SELECT (password) ON accounts TO PUBLIC`)).toEqual([
      "SELECT on column public.accounts (password)",
    ]);
    expect(
      await excess(
        `SELECT lo_from_bytea(424242, 'secret'); GRANT SELECT ON LARGE OBJECT 424242 TO ${COUNTS_READER_ROLE}`,
      ),
    ).toEqual(["SELECT on large object 424242"]);
    expect(
      await excess(
        `SELECT lo_from_bytea(515151, 'secret'); GRANT SELECT ON LARGE OBJECT 515151 TO PUBLIC`,
      ),
    ).toEqual(["SELECT on large object 515151"]);
    expect(
      await excess(
        `SELECT lo_from_bytea(616161, 'secret'); ALTER LARGE OBJECT 616161 OWNER TO ${COUNTS_READER_ROLE}`,
      ),
    ).toEqual([
      "owns large object 616161 (counts_reader)",
      "SELECT on large object 616161",
      "UPDATE on large object 616161",
    ]);
    expect(
      await excess(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${COUNTS_READER_ROLE}`,
      ),
    ).toEqual([
      expect.stringMatching(
        /^default privileges of .+ in public on r give SELECT to counts_reader$/,
      ),
    ]);
    expect(
      await excess(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC`),
    ).toEqual([
      expect.stringMatching(/^default privileges of .+ in public on r give SELECT to PUBLIC$/),
    ]);
    expect(
      await excess(
        `CREATE FUNCTION public.emails() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER AS 'SELECT email FROM users'`,
      ),
    ).toEqual(["EXECUTE on function public.emails()"]);
    expect(await excess(`SET LOCAL lo_compat_privileges = on`)).toEqual([
      "lo_compat_privileges is on: every large object is readable",
    ]);
    // A role inherited through counts_reader.
    expect(await excess(`GRANT pg_read_all_data TO ${COUNTS_READER_ROLE}`)).toEqual(
      expect.arrayContaining(["member of pg_read_all_data", "SELECT on relation public.users"]),
    );
    // An object it owns.
    expect(
      await excess(
        `CREATE TABLE public.mine (n int); ALTER TABLE public.mine OWNER TO "${loginRole}"`,
      ),
    ).toEqual(
      expect.arrayContaining([
        `owns table mine (${loginRole})`,
        "SELECT on relation public.mine",
        "INSERT on relation public.mine",
      ]),
    );
    // A usage on another schema (harmless alone: nothing in it is readable, so not listed),
    // the right to make temporary tables here, no connection limit.
    expect(
      await excess(
        `GRANT USAGE ON SCHEMA drizzle TO ${COUNTS_READER_ROLE};
         GRANT TEMPORARY ON DATABASE "${dbName}" TO ${COUNTS_READER_ROLE};
         ALTER ROLE "${loginRole}" CONNECTION LIMIT -1`,
      ),
    ).toEqual([
      "connection limit -1, not 2",
      `TEMPORARY on database ${dbName}`,
      "USAGE on schema drizzle",
    ]);
    // A special attribute.
    expect(await excess(`ALTER ROLE "${loginRole}" CREATEDB`)).toEqual([
      "a special attribute (superuser, createrole, createdb, bypassrls or replication)",
    ]);
    await expect(rolledBack((c) => countsRoleExcess(c, "no_such_role"))).resolves.toEqual([
      "role no_such_role does not exist",
    ]);
    await expect(createCountsLogin(ownerUrl, { role: "Robert'); DROP" })).rejects.toThrow(
      "Not a role name",
    );

    // Refused by the check, after the old login is gone (third review): a database
    // counts_reader owns, and (the second review's proof, committed) a column of users
    // granted to counts_reader. No login is left: the old password is dead either way.
    const owned = `${dbName}_owned`;
    dbsToDrop.push(owned);
    for (const [setup, undo, listed] of [
      [
        () => admin((c) => c.query(`CREATE DATABASE "${owned}" OWNER ${COUNTS_READER_ROLE}`)),
        () => admin((c) => c.query(`DROP DATABASE "${owned}" WITH (FORCE)`)),
        `owns database ${owned} (counts_reader)`,
      ],
      [
        () =>
          withClient(ownerUrl, (c) =>
            c.query(`GRANT SELECT (email) ON users TO ${COUNTS_READER_ROLE}`),
          ),
        () =>
          withClient(ownerUrl, (c) =>
            c.query(`REVOKE SELECT (email) ON users FROM ${COUNTS_READER_ROLE}`),
          ),
        "SELECT on column public.users (email)",
      ],
    ] as const) {
      await setup();
      try {
        const refused = createCountsLogin(ownerUrl, { role: loginRole });
        await expect(refused).rejects.toThrow(
          `Role ${loginRole} would be able to do more than read the counts views, so no login was made (any earlier one is gone).`,
        );
        await expect(createCountsLogin(ownerUrl, { role: loginRole })).rejects.toThrow(listed);
        await expect(readCounts(readerUrl)).rejects.toThrow();
        const { rows: exists } = await admin((c) =>
          c.query(`SELECT count(*)::int AS n FROM pg_roles WHERE rolname = $1`, [loginRole]),
        );
        expect(exists).toEqual([{ n: 0 }]);
      } finally {
        await undo();
      }
      readerUrl = await createCountsLogin(ownerUrl, { role: loginRole });
    }
  });

  it("a rotation takes effect whoever holds the old password, and nothing the old login made or set survives it", async () => {
    // A leaked credential: it holds both connections, sets its own settings and default
    // privileges, makes a large object (any role may; it persists), gives another to
    // counts_reader, and makes one in a second database.
    const second = `${dbName}_second`;
    dbsToDrop.push(second);
    await admin((c) => c.query(`CREATE DATABASE "${second}"`));
    const elsewhere = new URL(readerUrl);
    elsewhere.pathname = `/${second}`;
    await withClient(elsewhere.toString(), async (c) => {
      await c.query(`SET default_transaction_read_only = off`);
      await c.query(`SELECT lo_from_bytea(818003, 'in another database')`);
    });

    const held = [
      new pg.Client({ connectionString: readerUrl }),
      new pg.Client({ connectionString: readerUrl }),
    ];
    for (const c of held) {
      await c.connect();
      c.on("error", () => undefined);
    }
    const [h] = held as [pg.Client, pg.Client];
    await h.query(`SET default_transaction_read_only = off`);
    await h.query(`ALTER ROLE CURRENT_USER SET work_mem = '2GB'`);
    await h.query(`ALTER ROLE CURRENT_USER SET lock_timeout = '1ms'`);
    await h.query(`ALTER ROLE CURRENT_USER IN DATABASE "${second}" SET extra_float_digits = 0`);
    await h.query(`ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO PUBLIC`);
    await h.query(`SELECT lo_from_bytea(818001, 'mine')`);
    await h.query(`SELECT lo_from_bytea(818002, 'given away')`);
    await h.query(`ALTER LARGE OBJECT 818002 OWNER TO ${COUNTS_READER_ROLE}`);
    await h.query(`SET ROLE ${COUNTS_READER_ROLE}`);
    await h.query(`ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO PUBLIC`);
    await h.query(`RESET ROLE`);
    const again = await createCountsLogin(ownerUrl, { role: loginRole });

    // The old password and its sessions are gone.
    for (const c of held) {
      await expect(c.query(`SELECT 1`)).rejects.toThrow();
      await c.end().catch(() => undefined);
    }
    await expect(readCounts(readerUrl)).rejects.toMatchObject({ code: "28P01" });
    // Nothing it made or set is left, here or in the other database.
    const left = (url: string) =>
      withClient(url, async (c) => {
        const { rows } = await c.query(
          `SELECT (SELECT count(*)::int FROM pg_largeobject_metadata WHERE oid IN (818001, 818002, 818003)) AS lo,
                  (SELECT count(*)::int FROM pg_default_acl) AS default_acl`,
        );
        return rows[0];
      });
    expect(await left(ownerUrl)).toEqual({ lo: 0, default_acl: 0 });
    expect(await left(urlFor(second))).toEqual({ lo: 0, default_acl: 0 });
    const { rows: settings } = await admin((c) =>
      c.query(
        `SELECT coalesce(d.datname, '*') AS db, s.setconfig
           FROM pg_db_role_setting s LEFT JOIN pg_database d ON d.oid = s.setdatabase
          WHERE s.setrole = (SELECT oid FROM pg_roles WHERE rolname = $1)`,
        [loginRole],
      ),
    );
    expect(settings).toEqual([
      { db: "*", setconfig: ["default_transaction_read_only=on", "statement_timeout=30s"] },
    ]);
    // counts_reader still reads the views here, and the owner holds neither role's rights.
    await expect(readCounts(again)).resolves.toHaveProperty("migrations");
    const { rows: rights } = await withClient(ownerUrl, (c) =>
      c.query(
        `SELECT pg_has_role(current_user, $1, 'USAGE') AS login, pg_has_role(current_user, $2, 'USAGE') AS reader`,
        [loginRole, COUNTS_READER_ROLE],
      ),
    );
    expect(rights).toEqual([{ login: true, reader: true }]); // a superuser here; see the Neon case
    readerUrl = again;
  });

  it("a rotation rolls back the old login's prepared transactions (when the server allows them)", async () => {
    const { rows } = await admin((c) => c.query(`SHOW max_prepared_transactions`));
    if (Number(rows[0]!.max_prepared_transactions) === 0) {
      // Postgres' default, and CI's: a role cannot prepare a transaction at all.
      await withClient(readerUrl, async (c) => {
        await c.query(`BEGIN READ WRITE`);
        expect(await outcome(c, `PREPARE TRANSACTION 'counts_t'`)).toBe("55000");
      });
      return;
    }
    await withClient(readerUrl, async (c) => {
      await c.query(`BEGIN READ WRITE`);
      await c.query(`SELECT * FROM counts.indexing`);
      await c.query(`PREPARE TRANSACTION 'counts_t${suffix}'`);
    });
    readerUrl = await createCountsLogin(ownerUrl, { role: loginRole });
    const { rows: prepared } = await admin((c) =>
      c.query(`SELECT count(*)::int AS n FROM pg_prepared_xacts WHERE gid = $1`, [
        `counts_t${suffix}`,
      ]),
    );
    expect(prepared).toEqual([{ n: 0 }]);
  });

  it("making the login again gives it a new password; the old one stops working", async () => {
    const again = await createCountsLogin(ownerUrl, { role: loginRole });
    expect(again).not.toBe(readerUrl);
    expect(new URL(again).username).toBe(loginRole);
    await expect(readCounts(readerUrl)).rejects.toMatchObject({ code: "28P01" });
    readerUrl = again;
    await expect(readCounts(readerUrl)).resolves.toHaveProperty("migrations");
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
    // A rotation by that owner, which only administers the role: it still ends the role's
    // session and removes its large object (it holds the role's rights for the moment, then not).
    const session = new pg.Client({ connectionString: url });
    await session.connect();
    session.on("error", () => undefined);
    await session.query(`SET default_transaction_read_only = off`);
    await session.query(`SELECT lo_from_bytea(737373, 'x')`);
    await session.query(`SELECT lo_from_bytea(737374, 'y')`);
    await session.query(`ALTER LARGE OBJECT 737374 OWNER TO ${COUNTS_READER_ROLE}`);
    await session.query(`ALTER ROLE CURRENT_USER SET work_mem = '2GB'`);
    const rotated = await createCountsLogin(neonOwnerUrl, { role: login });
    await expect(session.query(`SELECT 1`)).rejects.toThrow();
    await session.end().catch(() => undefined);
    await expect(readCounts(rotated)).resolves.toHaveProperty("migrations");
    await expect(readCounts(url)).rejects.toMatchObject({ code: "28P01" });

    // What the old login left where this owner cannot reach (a database it may not connect
    // to): the old login is still cut off, no new one is made, and the message says where.
    const stuck = `${dbName}_stuck`;
    dbsToDrop.unshift(stuck);
    await admin((c) => c.query(`CREATE DATABASE "${stuck}"`));
    const stuckUrl = new URL(rotated);
    stuckUrl.pathname = `/${stuck}`;
    await withClient(stuckUrl.toString(), async (c) => {
      await c.query(`SET default_transaction_read_only = off`);
      await c.query(`SELECT lo_from_bytea(0, 'out of reach')`);
    });
    await admin((c) => c.query(`REVOKE CONNECT ON DATABASE "${stuck}" FROM PUBLIC`));
    await expect(createCountsLogin(neonOwnerUrl, { role: login })).rejects.toThrow(
      new RegExp(
        `The old login ${login} is cut off .*no new login was made:\\ndatabase ${stuck}: .*permission denied`,
        "s",
      ),
    );
    await expect(readCounts(rotated)).rejects.toThrow(/not permitted to log in/);
    await admin((c) => c.query(`GRANT CONNECT ON DATABASE "${stuck}" TO PUBLIC`));
    await expect(
      readCounts(await createCountsLogin(neonOwnerUrl, { role: login })),
    ).resolves.toHaveProperty("migrations");
    await withClient(neonOwnerUrl, async (c) => {
      const { rows } = await c.query(
        `SELECT (SELECT count(*)::int FROM pg_largeobject_metadata WHERE oid IN (737373, 737374)) AS lo,
                pg_has_role(current_user, $1, 'USAGE') AS uses,
                pg_has_role(current_user, $1, 'MEMBER WITH ADMIN OPTION') AS admin`,
        [login],
      );
      // It no longer has the role's rights, and keeps the ADMIN it had as the role's creator.
      expect(rows).toEqual([{ lo: 0, uses: false, admin: true }]);
    });
    // The owner, as the services, still makes temporary tables (0023 took TEMP from PUBLIC).
    await withClient(neonOwnerUrl, async (c) => {
      expect(await outcome(c, `CREATE TEMP TABLE t AS SELECT 1 AS n`)).toBe("ok");
    });
  });

  it("(f) the job logs the views as one JSON line, and nothing prints the connection string", async () => {
    const lines: string[] = [];
    const io = { out: (t: string) => lines.push(t), err: (t: string) => lines.push(t) };

    expect(await runCountsJob(readerUrl, io)).toBe(0);
    const logged = JSON.parse(lines.at(-1)!);
    expect(logged).toMatchObject({ severity: "INFO", message: "counts" });
    expect(logged.counts.migrations).toEqual([
      { applied: journal().entries.length, latest_when: journal().entries.at(-1)!.when },
    ]);

    const wrong = new URL(readerUrl);
    wrong.password = "wrong-password-0123456789";
    expect(await runCountsJob(wrong.toString(), io)).toBe(1);
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({
      severity: "ERROR",
      message: "counts failed",
    });
    expect(lines.at(-1)).toMatch(/password authentication failed/);
    expect(await runCountsJob(undefined, io)).toBe(1);
    expect(lines.at(-1)).toContain("COUNTS_DATABASE_URL is not set");
    for (const line of lines) {
      expect(line).not.toContain(new URL(readerUrl).password);
      expect(line).not.toContain("wrong-password-0123456789");
    }
  });

  it("(f) counts:login writes the string to a private file, relative to where it was run, and prints none of it", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (t: string) => out.push(t), err: (t: string) => err.push(t) };
    const dir = mkdtempSync(path.join(tmpdir(), "shoko-counts-"));
    try {
      // In production the role is `counts_agent`; roles are cluster-wide, so a test run's own.
      const role = `counts_agent_c${suffix}`;
      rolesToDrop.unshift(role);
      expect(await runCountsLogin(["readonly-url"], ownerUrl, io, { cwd: dir, role })).toBe(0);
      const file = path.join(dir, "readonly-url");
      const written = readFileSync(file, "utf8");
      expect(new URL(written).username).toBe(role);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(err).toEqual([
        `Role ready: it reads the counts views and nothing else. Its connection string is in ${file}.`,
      ]);
      expect(out).toEqual([]);
      await expect(readCounts(written)).resolves.toHaveProperty("indexing");

      // Refused: nothing written, and the error names neither the URL nor its password.
      const bad = new URL(ownerUrl);
      bad.password = "not-the-owners-password-42";
      expect(await runCountsLogin(["other"], bad.toString(), io, { cwd: dir, role })).toBe(1);
      expect(err.at(-1)).toMatch(/password authentication failed/);
      expect(err.at(-1)).not.toContain("not-the-owners-password-42");
      expect(() => statSync(path.join(dir, "other"))).toThrow();

      for (const args of [[], ["a", "b"]]) {
        expect(await runCountsLogin(args, ownerUrl, io, { cwd: dir, role })).toBe(2);
      }
      expect(await runCountsLogin(["x"], "  \n", io, { cwd: dir, role })).toBe(2);
      expect(err.at(-1)).toMatch(/^Usage:/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("(f) the package scripts read what they are given and print no connection string", () => {
    const pkg = fileURLToPath(new URL("..", import.meta.url));
    const tsx = path.join(pkg, "../../node_modules/.bin/tsx");
    const job = spawnSync(tsx, ["scripts/counts-job.ts"], {
      cwd: pkg,
      encoding: "utf8",
      env: { ...process.env, COUNTS_DATABASE_URL: readerUrl },
    });
    expect(job.status).toBe(0);
    expect(JSON.parse(job.stdout)).toMatchObject({ message: "counts" });
    expect(job.stdout + job.stderr).not.toContain(new URL(readerUrl).password);

    const login = spawnSync(tsx, ["scripts/counts-login.ts"], {
      cwd: pkg,
      input: ownerUrl,
      encoding: "utf8",
    });
    expect(login.status).toBe(2);
    expect(login.stderr).toMatch(/^Usage: /);
  });

  it("redacts a connection string and its password from a message", () => {
    const url = "postgres://counts_agent:s3cr%2Ft@db.example/neondb?sslmode=verify-full";
    expect(redact(`failed for ${url}`, url)).toBe("failed for [connection string]");
    expect(redact("bad password s3cr/t here", url)).toBe("bad password [password] here");
    expect(redact("plain", "not a url")).toBe("plain");
  });
});
