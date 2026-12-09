import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  dropCountsLogin,
  readCounts,
} from "../src/counts";
import { redact, runCountsJob, runCountsLogin } from "../src/counts-cli";
import { migrationsFolder, runMigrations } from "../src/migrate";
import { TEST_DATABASE_URL } from "../src/testing";

/**
 * Issue #248 (D34): agents read production only through the views of schema `counts`, as a
 * login role whose one membership is `counts_reader`. The properties, each tested below:
 *
 * - (a) the role reads every view, and the views answer #152's questions, #350's and #487's;
 * - (b) in its database it is refused every table, every write to a table and every
 *   temporary object, and holds at most `COUNTS_CONNECTION_LIMIT` connections;
 * - (c) every column of every view is a number, a boolean, a date or a time, and is on the
 *   list below; a view with a text column fails here, and `readCounts` refuses to read it;
 * - (d) no view describes one organization: values over organizations are aggregates, null
 *   while fewer than 5 contribute, and sizes are coarse, never exact sums. Column by column
 *   (`ORGANIZATION_COLUMNS`): the size of a group of organizations is shown as it is; a value
 *   that splits a group by the organizations' own data or state is null while the group has
 *   fewer than 5, and shown from 5;
 * - (e) `counts:login` makes the login only when none exists (rotation is #410), and writes
 *   a connection string only for a role that can do nothing beyond reading these views;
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
  plan_limits: [
    "plans",
    "free_daily_operations",
    "free_paced_operations_per_minute",
    "paid_daily_operations",
    "paid_paced_operations_per_minute",
  ],
  subscriptions: [
    "subscriptions",
    "free_total",
    "paid_total",
    "free_active",
    "free_past_due",
    "free_canceled",
    "free_incomplete",
    "paid_active",
    "paid_past_due",
    "paid_canceled",
    "paid_incomplete",
  ],
  tool_calls: ["day", "organizations"],
};

/**
 * D34, column by column, for every column about organizations: `"group"`, the size of a group
 * of organizations, shown as it is; or `{ splits }`, a value that splits the groups named (as
 * `view.column`) by the organizations' own data or state, null while any of them has fewer
 * than 5. A split names the smallest group whose size the reader can read. Every other column
 * of `ALLOWED_COLUMNS` counts rows or statuses that are not organizations, or our own
 * configuration. A new column about organizations is added here, by review.
 */
type OrganizationColumn = "group" | { splits: string[] };
const PAID = { splits: ["indexing.paid_organizations"] };
const FREE_ROWS = { splits: ["subscriptions.free_total"] };
const PAID_ROWS = { splits: ["subscriptions.paid_total"] };
const ORGANIZATION_COLUMNS: Record<string, Record<string, OrganizationColumn>> = {
  indexing: {
    paid_organizations: "group",
    paid_indexed_over_stored: PAID,
    paid_indexed_over_twice_stored: PAID,
    organizations_indexing_7d: "group",
    organizations_storing: "group",
    indexed_7d_percent_of_stored: {
      splits: ["indexing.organizations_indexing_7d", "indexing.organizations_storing"],
    },
  },
  subscriptions: {
    subscriptions: "group",
    free_total: "group",
    paid_total: "group",
    free_active: FREE_ROWS,
    free_past_due: FREE_ROWS,
    free_canceled: FREE_ROWS,
    free_incomplete: FREE_ROWS,
    paid_active: PAID_ROWS,
    paid_past_due: PAID_ROWS,
    paid_canceled: PAID_ROWS,
    paid_incomplete: PAID_ROWS,
  },
  tool_calls: { organizations: "group" },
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

  it("(d) every view: each split of organizations is null while a group it splits has fewer than 5, and shown once all have 5; a group's size is shown as it is", async () => {
    // Every column about organizations is classified, every group a split names is a group,
    // and only real columns are named.
    const kinds = new Map<string, OrganizationColumn>();
    for (const [view, columns] of Object.entries(ORGANIZATION_COLUMNS)) {
      for (const [column, kind] of Object.entries(columns)) {
        expect(ALLOWED_COLUMNS[view], `${view}.${column}`).toContain(column);
        kinds.set(`${view}.${column}`, kind);
      }
    }
    const groups = [...kinds].filter(([, k]) => k === "group").map(([c]) => c);
    const splits = [...kinds].flatMap(([c, k]) => (k === "group" ? [] : [[c, k.splits] as const]));
    for (const [column, of] of splits) {
      for (const g of of) expect(kinds.get(g), `${column} splits ${g}`).toBe("group");
    }

    // Every view, every column, as `view.column`, read in the transaction that made the rows.
    const readAll = async (c: pg.Client) => {
      const out: Record<string, string | null> = {};
      for (const view of Object.keys(ALLOWED_COLUMNS)) {
        const { rows } = await c.query(`SELECT * FROM counts.${c.escapeIdentifier(view)}`);
        expect(rows, view).toHaveLength(1);
        for (const [column, value] of Object.entries(rows[0])) {
          out[`${view}.${column}`] = value === null ? null : String(value);
        }
      }
      return out;
    };

    // Each group sized on its own: `paid` and `free` organizations with a subscription,
    // the first `indexing` organizations indexing (and calling tools) today, the first
    // `storing` ones storing.
    type Sizes = { paid: number; free: number; indexing: number; storing: number };
    const build = (n: Sizes) =>
      rolledBack(async (c) => {
        await c.query(`SET LOCAL session_replication_role = replica`); // no users needed
        for (const t of ["subscriptions", "libraries", "usage_days", "counters"]) {
          await c.query(`DELETE FROM ${t}`);
        }
        const orgs = Array.from({ length: 20 }, (_, i) => `q${i + 1}`);
        for (const [i, org] of orgs.entries()) {
          await c.query(
            `INSERT INTO organizations (id, name, slug, created_at) VALUES ($1, $1, $1, now())
             ON CONFLICT DO NOTHING`,
            [org],
          );
          const plan = i < n.paid ? "paid" : i < n.paid + n.free ? "free" : null;
          if (plan) {
            const state = i % 2 ? (plan === "paid" ? "past_due" : "canceled") : "active";
            await c.query(
              `INSERT INTO subscriptions (id, organization_id, plan, state, current_period_start)
               VALUES ($1, $1, $2, $3, now() - interval '3 days')`,
              [org, plan, state],
            );
          }
          if (i < n.indexing) {
            await c.query(
              `INSERT INTO usage_days (organization_id, day, ingested_bytes)
               VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 2500)`,
              [org],
            );
            await c.query(
              `INSERT INTO counters (key, window_start, count, expires_at)
               VALUES ('tool-calls:' || to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') || ':' || $1,
                       now(), 1, now() + interval '2 days')`,
              [org],
            );
          }
          if (i < n.storing) {
            await c.query(
              `INSERT INTO libraries (id, organization_id, name, source_type, source_config, status,
                                      stored_bytes, embedding_provider, embedding_model)
               VALUES ($1 || '-lib', $1, $1, 'github', '{}', 'ready', 1000, 'fake', 'fake')`,
              [org],
            );
          }
        }
        return readAll(c);
      });

    const five = { paid: 5, free: 5, indexing: 5, storing: 5 };
    for (const sizes of [
      five,
      // One group at 4, the others at 5: only the splits of that group are null.
      { ...five, paid: 4 },
      { ...five, free: 4 },
      { ...five, indexing: 4 },
      { ...five, storing: 4 },
      // Five organizations touched billing and one pays (review of 3630a4a): the paid pairs
      // split one organization, and are null.
      { ...five, paid: 1, free: 4 },
      { ...five, paid: 5, free: 0 },
      { paid: 6, free: 7, indexing: 8, storing: 9 },
      { paid: 0, free: 0, indexing: 0, storing: 0 },
    ]) {
      const all = await build(sizes);
      const label = JSON.stringify(sizes);
      // The groups are what the fixture made.
      expect(Object.fromEntries(groups.map((g) => [g, all[g]])), label).toEqual({
        "indexing.paid_organizations": String(sizes.paid),
        "indexing.organizations_indexing_7d": String(sizes.indexing),
        "indexing.organizations_storing": String(sizes.storing),
        "subscriptions.subscriptions": String(sizes.paid + sizes.free),
        "subscriptions.free_total": String(sizes.free),
        "subscriptions.paid_total": String(sizes.paid),
        "tool_calls.organizations": String(sizes.indexing),
      });
      // Each split: null while a group it splits is under 5, shown once all are 5 or more.
      for (const [column, of] of splits) {
        const small = of.some((g) => Number(all[g]) < 5);
        expect(all[column] === null, `${column} at ${label}`).toBe(small);
      }
    }
  });

  it("(a) #487: plan limits, today's tool-call counters, and subscriptions by plan and state", async () => {
    // Plan limits as 0024 ships them: a row per plan, no daily number, 10 a minute.
    expect((await readCounts(readerUrl)).plan_limits).toEqual([
      {
        plans: 2,
        free_daily_operations: null,
        free_paced_operations_per_minute: 10,
        paid_daily_operations: null,
        paid_paced_operations_per_minute: 10,
      },
    ]);
    // An N set on one plan (and its pace changed): only that plan's columns move.
    expect(
      await rolledBack(async (c) => {
        await c.query(
          `UPDATE plan_limits SET daily_operations = 1000, paced_operations_per_minute = 20 WHERE plan = 'paid'`,
        );
        return (await c.query(`SELECT * FROM counts.plan_limits`)).rows;
      }),
    ).toEqual([
      {
        plans: "2",
        free_daily_operations: null,
        free_paced_operations_per_minute: 10,
        paid_daily_operations: 1000,
        paid_paced_operations_per_minute: 20,
      },
    ]);
    // A plan without its row reads as null, and the row count says so.
    expect(
      await rolledBack(async (c) => {
        await c.query(`DELETE FROM plan_limits WHERE plan = 'free'`);
        return (await c.query(`SELECT * FROM counts.plan_limits`)).rows;
      }),
    ).toEqual([
      expect.objectContaining({
        plans: "1",
        free_daily_operations: null,
        free_paced_operations_per_minute: null,
      }),
    ]);

    // Tool calls: organizations with a counter for today (UTC), in one transaction so the
    // day cannot turn between the rows and the read. Yesterday's counter, a far older one and
    // a key of another prefix for today are not counted.
    const calls = await rolledBack(async (c) => {
      await c.query(`DELETE FROM counters`);
      await c.query(
        `INSERT INTO counters (key, window_start, count, expires_at)
         SELECT k, now(), n, now() + interval '2 days'
           FROM (VALUES ('tool-calls:' || to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') || ':o1', 7),
                        ('tool-calls:' || to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') || ':o2', 1),
                        ('tool-calls:' || to_char((now() AT TIME ZONE 'UTC')::date - 1, 'YYYY-MM-DD') || ':o3', 40),
                        ('tool-calls:2026-01-01:o4', 3),
                        ('sign-in:' || to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') || ':o5', 2)) v(k, n)`,
      );
      const { rows } = await c.query(
        `SELECT t.organizations, t.day = (now() AT TIME ZONE 'UTC')::date AS today FROM counts.tool_calls t`,
      );
      return rows;
    });
    expect(calls).toEqual([{ organizations: "2", today: true }]);
    // None today: 0, not null.
    expect(
      await rolledBack(async (c) => {
        await c.query(`DELETE FROM counters`);
        return (await c.query(`SELECT organizations FROM counts.tool_calls`)).rows;
      }),
    ).toEqual([{ organizations: "0" }]);

    // Subscriptions: the total and each plan's, and one column per plan and state, null while
    // fewer than 5 organizations are on that plan (with fewer, a pair could be one customer's
    // failed card). Five on free; four, then five, on paid.
    const [paidFour, paidFive] = await rolledBack(async (c) => {
      await c.query(`SET LOCAL session_replication_role = replica`); // no users needed
      await c.query(`DELETE FROM subscriptions`);
      const read = async () => (await c.query(`SELECT * FROM counts.subscriptions`)).rows;
      let four: unknown[] = [];
      for (const [org, plan, state] of [
        ["s1", "free", "active"],
        ["s2", "free", "active"],
        ["s3", "free", "active"],
        ["s4", "free", "canceled"],
        ["s5", "free", "incomplete"],
        ["s6", "paid", "past_due"],
        ["s7", "paid", "active"],
        ["s8", "paid", "active"],
        ["s9", "paid", "active"],
        ["s10", "paid", "active"],
      ]) {
        if (org === "s10") four = await read();
        await c.query(
          `INSERT INTO organizations (id, name, slug, created_at) VALUES ($1, $1, $1, now())`,
          [org],
        );
        await c.query(
          `INSERT INTO subscriptions (id, organization_id, plan, state) VALUES ($1, $1, $2, $3)`,
          [org, plan, state],
        );
      }
      return [four, await read()];
    });
    expect(paidFour).toEqual([
      {
        subscriptions: "9",
        free_total: "5",
        paid_total: "4",
        free_active: "3",
        free_past_due: "0",
        free_canceled: "1",
        free_incomplete: "1",
        paid_active: null,
        paid_past_due: null,
        paid_canceled: null,
        paid_incomplete: null,
      },
    ]);
    expect(paidFive).toEqual([
      {
        subscriptions: "10",
        free_total: "5",
        paid_total: "5",
        free_active: "3",
        free_past_due: "0",
        free_canceled: "1",
        free_incomplete: "1",
        paid_active: "4",
        paid_past_due: "1",
        paid_canceled: "0",
        paid_incomplete: "0",
      },
    ]);
    // Every pair of today's enums has its column: a new plan or state fails here, and needs
    // its column in a new view.
    const { rows: pairs } = await withClient(ownerUrl, (c) =>
      c.query<{ pair: string }>(
        `SELECT p || '_' || s AS pair
           FROM unnest(enum_range(NULL::plan)) p, unnest(enum_range(NULL::subscription_state)) s
          ORDER BY array_position(enum_range(NULL::plan), p),
                   array_position(enum_range(NULL::subscription_state), s)`,
      ),
    );
    expect(pairs.map((r) => r.pair)).toEqual(ALLOWED_COLUMNS.subscriptions!.slice(3));
    // The reader reads it too.
    expect((await readCounts(readerUrl)).subscriptions).toEqual([
      expect.objectContaining({ subscriptions: expect.any(Number) }),
    ]);
  });

  it("(e) counts:login makes the login only when none exists, and refuses one that could do more than read the views", async () => {
    // First creation only (rotation is #410). An existing role, the login itself or one with
    // direct grants on tables (the first review's proof) or in pg_read_all_data (standing in
    // for a role made on Neon's Roles page): refused, and nothing about it changes.
    await expect(createCountsLogin(ownerUrl, { role: loginRole })).rejects.toThrow(
      `Role ${loginRole} already exists, so nothing was changed. Making it again (rotation) is not supported yet: https://github.com/krmrn42/shoko/issues/410.`,
    );
    await expect(readCounts(readerUrl)).resolves.toHaveProperty("migrations");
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
      await expect(createCountsLogin(ownerUrl, { role })).rejects.toThrow("already exists");
      const { rows } = await withClient(ownerUrl, (c) =>
        c.query(
          `SELECT pg_has_role($1, 'counts_reader', 'MEMBER') AS reader,
                  has_table_privilege($1, 'public.accounts', 'SELECT') AS accounts`,
          [role],
        ),
      );
      expect(rows).toEqual([{ reader: false, accounts: true }]);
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
    // A role it is in that may log in or holds a special attribute, or one it could become
    // (sixth review: SET ROLE counts_reader would use that role's attributes).
    expect(await excess(`ALTER ROLE ${COUNTS_READER_ROLE} LOGIN CREATEDB REPLICATION`)).toEqual([
      "is in counts_reader, which has login, createdb, replication",
    ]);
    expect(
      await excess(`GRANT ${COUNTS_READER_ROLE} TO "${loginRole}" WITH INHERIT TRUE, SET TRUE`),
    ).toEqual(["can become counts_reader"]);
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

    // The login has counts_reader's rights but cannot become it.
    await withClient(readerUrl, async (c) => {
      expect(await outcome(c, `SET ROLE ${COUNTS_READER_ROLE}`)).toBe("42501");
    });

    // Two runs at once: one makes the role, the other is told it exists.
    const raced = `counts_agent_r${suffix}`;
    rolesToDrop.push(raced);
    const results = await Promise.allSettled([
      createCountsLogin(ownerUrl, { role: raced }),
      createCountsLogin(ownerUrl, { role: raced }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(
      (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message,
    ).toMatch(new RegExp(`^Role ${raced} already exists, so nothing was changed\\.`));

    // A failure of the check as the new role, after the commit (a view with a text column
    // passes the check before it, as SELECT on a view): the role is dropped, the cause kept.
    const probed = `counts_agent_p${suffix}`;
    rolesToDrop.push(probed);
    await withClient(ownerUrl, (c) =>
      c.query(
        `CREATE VIEW counts.zz_names AS SELECT name FROM users; GRANT SELECT ON counts.zz_names TO ${COUNTS_READER_ROLE}`,
      ),
    );
    try {
      await expect(createCountsLogin(ownerUrl, { role: probed })).rejects.toThrow(
        /^The check as the new role failed: The counts schema breaks its rule; nothing was read:\nzz_names\.name: type text is not allowed\. The role was dropped again/,
      );
    } finally {
      await withClient(ownerUrl, (c) => c.query(`DROP VIEW counts.zz_names`));
    }
    await expect(
      admin((c) => c.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [probed])),
    ).resolves.toMatchObject({ rowCount: 0 });
    // When the drop fails too, both are said.
    expect((await dropCountsLogin(ownerUrl, "no_such_role", "Cause", null)).message).toBe(
      'Cause. Dropping the role failed too (role "no_such_role" does not exist), so drop no_such_role as the database owner before you run this again.',
    );

    // Refused by the check before the commit (third review): a database counts_reader owns,
    // and (the second review's proof, committed) a column of users granted to counts_reader.
    // The new role is not made, and the existing login is untouched.
    const fresh = `counts_agent_f${suffix}`;
    rolesToDrop.push(fresh);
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
        const refused = createCountsLogin(ownerUrl, { role: fresh });
        await expect(refused).rejects.toThrow(
          `Role ${fresh} would be able to do more than read the counts views, so it was not made.`,
        );
        await expect(createCountsLogin(ownerUrl, { role: fresh })).rejects.toThrow(listed);
        const { rows: exists } = await admin((c) =>
          c.query(`SELECT count(*)::int AS n FROM pg_roles WHERE rolname = $1`, [fresh]),
        );
        expect(exists).toEqual([{ n: 0 }]);
        await expect(readCounts(readerUrl)).resolves.toHaveProperty("migrations");
      } finally {
        await undo();
      }
    }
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
    const dir = mkdtempSync(path.join(tmpdir(), "counts-login-"));
    try {
      // In production the role is `counts_agent`; roles are cluster-wide, so a test run's own.
      const role = `counts_agent_c${suffix}`;
      rolesToDrop.unshift(role);
      // The runbook's folder may not exist yet: it is made, readable by its owner only.
      expect(
        await runCountsLogin(["config/shoko/readonly-url"], ownerUrl, io, { cwd: dir, role }),
      ).toBe(0);
      const file = path.join(dir, "config/shoko/readonly-url");
      expect(statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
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
      writeFileSync(path.join(dir, "other"), "a file, not a folder");

      // A file already at the target is refused and left as it was (seventh review): it may
      // hold the string of a role made before. Here, the file the first run wrote.
      expect(
        await runCountsLogin(["config/shoko/readonly-url"], ownerUrl, io, { cwd: dir, role }),
      ).toBe(1);
      expect(err.at(-1)).toBe(
        `${file} already exists, so nothing was changed. It may hold the connection string of a role made before: move it away, or name another file.`,
      );
      expect(readFileSync(file, "utf8")).toBe(written);

      // A path that cannot be written stops it before the database changes.
      const unwritten = `counts_agent_u${suffix}`;
      rolesToDrop.unshift(unwritten);
      const roleCount = async (r: string) =>
        (
          await admin((c) =>
            c.query(`SELECT count(*)::int AS n FROM pg_roles WHERE rolname = $1`, [r]),
          )
        ).rows[0].n;
      // Its folder would be a file (refused as any user, root included).
      expect(await runCountsLogin(["other/url"], ownerUrl, io, { cwd: dir, role: unwritten })).toBe(
        1,
      );
      expect(err.at(-1)).toMatch(
        `Cannot write ${path.join(dir, "other/url")}, so nothing was changed: EEXIST`,
      );
      expect(await roleCount(unwritten)).toBe(0);

      // Should the write fail once the role is made, the role is dropped: none is left that
      // was not handed over, the message keeps the cause, and the file this run made is gone.
      const write = () => {
        throw new Error("disk full");
      };
      expect(
        await runCountsLogin(["late"], ownerUrl, io, { cwd: dir, role: unwritten, write }),
      ).toBe(1);
      expect(err.at(-1)).toBe(
        `Writing ${path.join(dir, "late")} failed: disk full. The role was dropped again, so run this again once that is fixed.`,
      );
      expect(await roleCount(unwritten)).toBe(0);
      expect(() => statSync(path.join(dir, "late"))).toThrow();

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
