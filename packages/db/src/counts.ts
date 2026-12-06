import { randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Issue #248 (D34): how agents read production. Migration 0023 made a schema of views that
 * hold only counts and statuses (`counts`) and a role without login that may select from
 * them and nothing else (`counts_reader`). The owner makes the login role once with
 * `createCountsLogin`; the Cloud Run job `counts` reads every view with `readCounts` and logs
 * them, and `release` and `watch` read that log. The connection string is never printed and
 * never reaches an agent's machine.
 */

export const COUNTS_SCHEMA = "counts";
export const COUNTS_READER_ROLE = "counts_reader";
/** The login role the owner makes in production (kb/infra.md, "Read production counts"). */
export const COUNTS_LOGIN_ROLE = "counts_agent";

/**
 * The only column types a view in `counts` may have: numbers, booleans, dates and times. No
 * text of any kind, so no email, name, id, token, ciphertext or anything a person typed.
 */
export const ALLOWED_TYPES: ReadonlySet<string> = new Set([
  "int2",
  "int4",
  "int8",
  "bool",
  "date",
  "timestamptz",
]);

export interface CountsColumn {
  view: string;
  /** Postgres' `relkind`: `v` for a view. */
  kind: string;
  column: string;
  type: string;
}

/** Every relation and column in `counts`, as Postgres describes them. */
export async function countsColumns(client: pg.ClientBase): Promise<CountsColumn[]> {
  const { rows } = await client.query<CountsColumn>(
    `SELECT c.relname AS view, c.relkind::text AS kind, a.attname AS column, t.typname AS type
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = $1
      ORDER BY c.relname, a.attnum`,
    [COUNTS_SCHEMA],
  );
  return rows;
}

/**
 * What breaks the rule of `counts`: a relation that is not a view, or a column whose type is
 * not in `ALLOWED_TYPES`. Empty when the schema holds only counts and statuses. (Column names
 * are checked against an explicit list in packages/db/test/counts.test.ts.)
 */
export function countsViolations(columns: CountsColumn[]): string[] {
  const out: string[] = [];
  for (const { view, kind, column, type } of columns) {
    if (kind !== "v") out.push(`${view}.${column}: ${view} is not a view (relkind ${kind})`);
    if (!ALLOWED_TYPES.has(type)) out.push(`${view}.${column}: type ${type} is not allowed`);
  }
  return out;
}

export type CountsRow = Record<string, number | boolean | string | null>;

/**
 * Read every view in `counts`, in one read-only transaction. Refuses to read anything when
 * a view breaks the rule (`countsViolations`), so a column added by mistake is never shown.
 * Counts come back as numbers, dates as `YYYY-MM-DD`, times as ISO strings in UTC.
 */
export async function readCounts(url: string): Promise<Record<string, CountsRow[]>> {
  const client = new pg.Client({ connectionString: url });
  // bigint and numeric counts as numbers; dates as written.
  const types = {
    getTypeParser: (oid: number, format?: "text" | "binary") =>
      oid === 20
        ? (v: string) => Number(v)
        : oid === 1082
          ? (v: string) => v
          : pg.types.getTypeParser(oid, format),
  };
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const columns = await countsColumns(client);
    const violations = countsViolations(columns);
    if (violations.length) {
      throw new Error(
        `The counts schema breaks its rule; nothing was read:\n${violations.join("\n")}`,
      );
    }
    const views = [...new Set(columns.map((c) => c.view))];
    const out: Record<string, CountsRow[]> = {};
    for (const view of views) {
      const { rows } = await client.query<Record<string, unknown>>({
        text: `SELECT * FROM ${client.escapeIdentifier(COUNTS_SCHEMA)}.${client.escapeIdentifier(view)} ORDER BY 1`,
        types,
      });
      out[view] = rows.map(
        (r) =>
          Object.fromEntries(
            Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]),
          ) as CountsRow,
      );
    }
    await client.query("COMMIT");
    return out;
  } finally {
    await client.end();
  }
}

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Connections the login role may hold at once (`CONNECTION LIMIT`). The `counts` job uses
 * one; `createCountsLogin` uses one to check it. A leaked credential can hold no more of
 * production's connections than this, in any database of the cluster. (Its read-only default
 * and statement timeout are session settings the role can change, so they bound nothing.)
 */
export const COUNTS_CONNECTION_LIMIT = 2;

/**
 * Every privilege `role` holds in this database, as text: on relations, sequences, schemas,
 * the database and functions, and the roles it is a member of, directly or not.
 */
async function privileges(client: pg.ClientBase, role: string): Promise<Set<string>> {
  const { rows } = await client.query<{ p: string }>(
    `SELECT format('%s %I.%I', p, n.nspname, c.relname) AS p
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
            unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
      WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f') AND n.nspname !~ '^pg_(toast|temp)'
        AND has_table_privilege($1, c.oid, p)
     UNION ALL
     SELECT format('%s %I.%I', p, n.nspname, c.relname)
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
            unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) p
      WHERE c.relkind = 'S' AND has_sequence_privilege($1, c.oid, p)
     UNION ALL
     SELECT format('%s schema %I', p, n.nspname)
       FROM pg_namespace n, unnest(ARRAY['USAGE', 'CREATE']) p
      WHERE n.nspname !~ '^pg_(toast|temp)' AND has_schema_privilege($1, n.oid, p)
     UNION ALL
     SELECT format('%s database', p)
       FROM unnest(ARRAY['CONNECT', 'CREATE', 'TEMPORARY']) p
      WHERE has_database_privilege($1, current_database(), p)
     UNION ALL
     SELECT format('EXECUTE %s', p.oid::regprocedure)
       FROM pg_proc p
      WHERE has_function_privilege($1, p.oid, 'EXECUTE')
     UNION ALL
     SELECT format('member of %I', r.rolname)
       FROM pg_roles r
      WHERE r.rolname <> $1 AND pg_has_role($1, r.oid, 'MEMBER')`,
    [role],
  );
  return new Set(rows.map((r) => r.p));
}

/**
 * Every grant in this database's catalogs and the cluster's shared ones whose grantee is
 * `role` or a role it is a member of (columns, large objects, foreign servers and data
 * wrappers, parameters, default privileges, types, languages, tablespaces and databases
 * included), and every grant to PUBLIC on a relation or column outside the system schemas,
 * except the two that make `counts_reader`: `USAGE` on `counts` and `SELECT` on its views.
 * `has_table_privilege` and its kin miss grants on columns only and on large objects, and a
 * comparison with a role without grants hides what PUBLIC holds; this reads the grants.
 */
async function grantsBeyondCounts(client: pg.ClientBase, role: string): Promise<string[]> {
  const { rows } = await client.query<{ g: string }>(
    `WITH members AS (
       SELECT r.oid FROM pg_roles r WHERE pg_has_role($1, r.oid, 'MEMBER')
     ), objects (kind, name, nsp, relkind, acl) AS (
       SELECT 'relation', format('%I.%I', n.nspname, c.relname), n.nspname, c.relkind::text, c.relacl
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       UNION ALL
       SELECT 'column', format('%I.%I (%I)', n.nspname, c.relname, a.attname), n.nspname, NULL, a.attacl
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE a.attacl IS NOT NULL
       UNION ALL
       SELECT 'schema', format('%I', nspname), nspname, NULL, nspacl FROM pg_namespace
       UNION ALL
       SELECT 'function', format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)), n.nspname, NULL, p.proacl
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       UNION ALL
       SELECT 'large object', oid::text, NULL, NULL, lomacl FROM pg_largeobject_metadata
       UNION ALL
       SELECT 'foreign server', format('%I', srvname), NULL, NULL, srvacl FROM pg_foreign_server
       UNION ALL
       SELECT 'foreign data wrapper', format('%I', fdwname), NULL, NULL, fdwacl FROM pg_foreign_data_wrapper
       UNION ALL
       SELECT 'parameter', parname, NULL, NULL, paracl FROM pg_parameter_acl
       UNION ALL
       SELECT 'database', format('%I', datname), NULL, NULL, datacl FROM pg_database
       UNION ALL
       SELECT 'type', t.oid::regtype::text, NULL, NULL, t.typacl FROM pg_type t WHERE t.typacl IS NOT NULL
       UNION ALL
       SELECT 'language', format('%I', lanname), NULL, NULL, lanacl FROM pg_language
       UNION ALL
       SELECT 'tablespace', format('%I', spcname), NULL, NULL, spcacl FROM pg_tablespace
       UNION ALL
       SELECT 'default privileges', format('of %s in %s on %s', d.defaclrole::regrole,
                coalesce(quote_ident(n.nspname), 'every schema'), d.defaclobjtype), NULL, NULL, d.defaclacl
         FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
     )
     SELECT DISTINCT format('%s on %s %s to %s', e.privilege_type, o.kind, o.name,
                     CASE WHEN e.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END) AS g
       FROM objects o, aclexplode(o.acl) e
       LEFT JOIN pg_roles r ON r.oid = e.grantee
      WHERE (e.grantee IN (SELECT oid FROM members)
             OR (e.grantee = 0 AND o.kind IN ('relation', 'column')
                 AND o.nsp NOT IN ('pg_catalog', 'information_schema')))
        AND NOT (coalesce(r.rolname = $2, false) AND o.kind = 'schema' AND o.nsp = $3 AND e.privilege_type = 'USAGE')
        AND NOT (coalesce(r.rolname = $2, false) AND o.kind = 'relation' AND o.nsp = $3 AND o.relkind = 'v'
                 AND e.privilege_type = 'SELECT')
      ORDER BY 1`,
    [role, COUNTS_READER_ROLE, COUNTS_SCHEMA],
  );
  const out = rows.map((r) => r.g);
  // With lo_compat_privileges on, large objects ignore their grants.
  const { rows: lo } = await client.query<{ on: string }>(
    `SELECT current_setting('lo_compat_privileges') AS on`,
  );
  if (lo[0]?.on !== "off") out.push("lo_compat_privileges is on: every large object is readable");
  // A function outside the system schemas it may call (SECURITY DEFINER would read for it).
  const { rows: fns } = await client.query<{ f: string }>(
    `SELECT format('EXECUTE on function %I.%I(%s), callable', n.nspname, p.proname,
                   pg_get_function_identity_arguments(p.oid)) AS f
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_'
        AND has_schema_privilege($1, n.oid, 'USAGE') AND has_function_privilege($1, p.oid, 'EXECUTE')
      ORDER BY 1`,
    [role],
  );
  return [...out, ...fns.map((r) => r.f)];
}

/**
 * What `role` can do beyond reading the `counts` views, as the owner sees it. Empty when it
 * holds nothing a role without any grant would not hold, except `SELECT` on the views of
 * `counts`, `USAGE` on that schema and membership of `counts_reader`; no grant reaches it or a
 * role it is in, and PUBLIC holds none on a relation or column, beyond those two
 * (`grantsBeyondCounts`); it can call no function outside the system schemas; owns nothing
 * and holds no grant of its own in any database; has no special attribute; and is limited
 * to `COUNTS_CONNECTION_LIMIT` connections. It reads this database's catalogs and the
 * cluster's shared ones: a grant to `counts_reader` inside another database is not seen. Run as the owner, inside a transaction: it makes a
 * role without grants to compare with, and drops it.
 */
export async function countsRoleExcess(client: pg.ClientBase, role: string): Promise<string[]> {
  const out: string[] = [];
  const { rows } = await client.query<{ powers: boolean; connlimit: number; owned: number }>(
    `SELECT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication) AS powers,
            r.rolconnlimit AS connlimit,
            (SELECT count(*)::int FROM pg_shdepend d
              WHERE d.refclassid = 'pg_authid'::regclass AND d.refobjid = r.oid) AS owned
       FROM pg_roles r WHERE r.rolname = $1`,
    [role],
  );
  const r = rows[0];
  if (!r) return [`role ${role} does not exist`];
  if (r.powers)
    out.push("a special attribute (superuser, createrole, createdb, bypassrls or replication)");
  if (r.connlimit !== COUNTS_CONNECTION_LIMIT) {
    out.push(`connection limit ${r.connlimit}, not ${COUNTS_CONNECTION_LIMIT}`);
  }
  if (r.owned) out.push(`owns, or holds a grant of its own on, ${r.owned} objects`);

  const baseline = `counts_baseline_${randomBytes(6).toString("hex")}`;
  await client.query(`CREATE ROLE ${client.escapeIdentifier(baseline)} NOLOGIN`);
  try {
    const nobody = await privileges(client, baseline);
    const allowed = new Set([
      `USAGE schema ${COUNTS_SCHEMA}`,
      `member of ${COUNTS_READER_ROLE}`,
      ...(await countsColumns(client)).map((c) => `SELECT ${COUNTS_SCHEMA}.${c.view}`),
    ]);
    for (const p of [...(await privileges(client, role))].sort()) {
      if (!nobody.has(p) && !allowed.has(p)) out.push(p);
    }
  } finally {
    await client.query(`DROP ROLE ${client.escapeIdentifier(baseline)}`);
  }
  out.push(...(await grantsBeyondCounts(client, role)));
  return out;
}

/**
 * Make (or, when it exists, give a new password to) the login role that reads the views,
 * and return its connection string: the owner's, with this role's name and password. Run
 * as the database owner. The role is made with SQL, never on the Roles page of Neon's
 * console: Neon makes every role created there a member of `neon_superuser`, which reads all
 * data.
 *
 * In one transaction it sets the role's password and connection limit and grants it
 * `counts_reader`, then proves `countsRoleExcess` is empty; otherwise it rolls everything
 * back and throws. Then it connects as the role and proves it is refused `public.users` (if
 * not, it takes the role's login away and throws) and reads every view. Only then does it
 * return the string.
 */
export async function createCountsLogin(
  ownerUrl: string,
  options: { role?: string; password?: string } = {},
): Promise<string> {
  const role = options.role ?? COUNTS_LOGIN_ROLE;
  if (!ROLE_NAME.test(role)) throw new Error(`Not a role name: ${role}`);
  const password = options.password ?? randomBytes(32).toString("hex");

  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    const name = owner.escapeIdentifier(role);
    const { rows: existing } = await owner.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [
      role,
    ]);
    const verb = existing.length ? "ALTER" : "CREATE";
    await owner.query(
      `${verb} ROLE ${name} WITH LOGIN CONNECTION LIMIT ${COUNTS_CONNECTION_LIMIT} PASSWORD ${owner.escapeLiteral(password)}`,
    );
    await owner.query(`GRANT ${owner.escapeIdentifier(COUNTS_READER_ROLE)} TO ${name}`);
    // Defaults only (the role may change them), for a person reading with psql.
    await owner.query(`ALTER ROLE ${name} SET default_transaction_read_only = on`);
    await owner.query(`ALTER ROLE ${name} SET statement_timeout = '30s'`);
    const excess = await countsRoleExcess(owner, role);
    if (excess.length) {
      throw new Error(
        `Role ${role} can do more than read the counts views, so nothing was changed. Take away what it has (a grant to counts_reader or PUBLIC reaches every role in it), or drop the role, and run this again. It has:\n${excess.join("\n")}`,
      );
    }
    await owner.query("COMMIT");
  } catch (err) {
    await owner.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    await owner.end();
  }

  const url = new URL(ownerUrl);
  url.username = role;
  url.password = password;
  const readerUrl = url.toString();
  // After the commit the new password is in effect. Should the role still read a table (a
  // path the check above does not know), it loses its login: the job then fails, which is
  // better than a credential that reads customer data.
  try {
    await refusedTable(readerUrl, "users");
  } catch (err) {
    await withOwner(ownerUrl, (c) => c.query(`ALTER ROLE ${c.escapeIdentifier(role)} NOLOGIN`));
    throw new Error(
      `${(err as Error).message} Its login was taken away (NOLOGIN), so the counts job fails until this command succeeds.`,
      { cause: err },
    );
  }
  await readCounts(readerUrl);
  return readerUrl;
}

async function withOwner<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Throws unless the role behind `url` is refused a select on `public.<table>`. */
async function refusedTable(url: string, table: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`SELECT 1 FROM public.${client.escapeIdentifier(table)} LIMIT 1`);
  } catch (err) {
    if ((err as { code?: string }).code === "42501") return;
    throw err;
  } finally {
    await client.end();
  }
  throw new Error(`The new role can read public.${table}; it must not. Check its grants.`);
}
