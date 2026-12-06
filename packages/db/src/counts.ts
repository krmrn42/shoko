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

/** Schemas whose objects every role may use by default: the system's own. */
const SYSTEM = `('pg_catalog', 'information_schema')`;

/**
 * What `role` can do in this database and on the cluster's shared objects, asked of
 * Postgres' privilege functions, which count ownership, PUBLIC and inheritance at once.
 * `always` marks what no role should be able to do, so it is never excused; the rest (the
 * system catalogs, `USAGE` on types, languages and schemas, `CONNECT`, and `TEMPORARY` on
 * other databases) is excused when a role without any grant can do it too.
 */
async function abilities(
  client: pg.ClientBase,
  role: string,
): Promise<Array<{ p: string; always: boolean }>> {
  const { rows } = await client.query<{ p: string; always: boolean }>(
    `SELECT format('%s on relation %I.%I', p, n.nspname, c.relname) AS p, n.nspname NOT IN ${SYSTEM} AS always
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
            unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
      WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f') AND n.nspname !~ '^pg_(toast|temp)'
        AND has_table_privilege($1, c.oid, p)
     UNION ALL
     SELECT format('%s on column %I.%I (%I)', p, n.nspname, c.relname, a.attname), n.nspname NOT IN ${SYSTEM}
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace,
            unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
      WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f') AND n.nspname !~ '^pg_(toast|temp)'
        AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege($1, c.oid, a.attnum, p) AND NOT has_table_privilege($1, c.oid, p)
     UNION ALL
     SELECT format('%s on sequence %I.%I', p, n.nspname, c.relname), n.nspname NOT IN ${SYSTEM}
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
            unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) p
      WHERE c.relkind = 'S' AND has_sequence_privilege($1, c.oid, p)
     UNION ALL
     SELECT format('%s on schema %I', p, n.nspname), p = 'CREATE'
       FROM pg_namespace n, unnest(ARRAY['USAGE', 'CREATE']) p
      WHERE n.nspname !~ '^pg_(toast|temp)' AND has_schema_privilege($1, n.oid, p)
     UNION ALL
     SELECT format('%s on database %I', p, d.datname),
            p = 'CREATE' OR (p = 'TEMPORARY' AND d.datname = current_database())
       FROM pg_database d, unnest(ARRAY['CONNECT', 'CREATE', 'TEMPORARY']) p
      WHERE has_database_privilege($1, d.oid, p)
     UNION ALL
     SELECT format('EXECUTE on function %I.%I(%s)', n.nspname, f.proname, pg_get_function_identity_arguments(f.oid)),
            n.nspname NOT IN ${SYSTEM}
       FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
      WHERE n.nspname !~ '^pg_(toast|temp)' AND has_schema_privilege($1, n.oid, 'USAGE')
        AND has_function_privilege($1, f.oid, 'EXECUTE')
     UNION ALL
     SELECT format('%s on large object %s', p, l.oid), true
       FROM pg_largeobject_metadata l, unnest(ARRAY['SELECT', 'UPDATE']) p
      WHERE has_largeobject_privilege($1, l.oid, p)
     UNION ALL
     SELECT format('USAGE on foreign server %I', srvname), true
       FROM pg_foreign_server WHERE has_server_privilege($1, oid, 'USAGE')
     UNION ALL
     SELECT format('USAGE on foreign data wrapper %I', fdwname), true
       FROM pg_foreign_data_wrapper WHERE has_foreign_data_wrapper_privilege($1, oid, 'USAGE')
     UNION ALL
     SELECT format('%s on parameter %s', p, parname), true
       FROM pg_parameter_acl, unnest(ARRAY['SET', 'ALTER SYSTEM']) p
      WHERE has_parameter_privilege($1, parname, p)
     UNION ALL
     SELECT format('CREATE on tablespace %I', spcname), true
       FROM pg_tablespace WHERE has_tablespace_privilege($1, oid, 'CREATE')
     UNION ALL
     SELECT format('USAGE on type %s', t.oid::regtype), false
       FROM pg_type t WHERE has_type_privilege($1, t.oid, 'USAGE')
     UNION ALL
     SELECT format('USAGE on language %I', lanname), false
       FROM pg_language WHERE has_language_privilege($1, oid, 'USAGE')
     UNION ALL
     SELECT format('member of %I', r.rolname), true
       FROM pg_roles r
      WHERE r.rolname <> $1 AND pg_has_role($1, r.oid, 'MEMBER')`,
    [role],
  );
  return rows;
}

/**
 * What `role` can do beyond reading the `counts` views, as the owner sees it. Empty only
 * when every ability `abilities` finds (counting ownership, PUBLIC and every role it is in)
 * is `USAGE` on `counts`, `SELECT` on one of its views, membership of `counts_reader`, or
 * one a role without any grant has too; and when, besides: neither it nor a role it is in
 * owns anything in any database of the cluster, nor is given default privileges, nor holds
 * a special attribute; no role it is in may log in, and it can become none of them (`SET
 * ROLE`); it holds no grant of its own anywhere; large objects keep their
 * grants (`lo_compat_privileges` off); and it is limited to `COUNTS_CONNECTION_LIMIT`
 * connections. Run as the owner, inside a transaction: it makes a role without grants to
 * compare with, and drops it. Not covered: what a grant inside another database of the
 * cluster lets it do there, other than ownership (D34).
 */
export async function countsRoleExcess(client: pg.ClientBase, role: string): Promise<string[]> {
  const out: string[] = [];
  const { rows } = await client.query<{ powers: boolean; connlimit: number }>(
    `SELECT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication) AS powers,
            r.rolconnlimit AS connlimit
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
  // A role it is in may not log in or hold a special attribute, and it may not become one
  // (SET ROLE), whose attributes it would then use: attributes are never inherited.
  const { rows: others } = await client.query<{ o: string }>(
    `SELECT format('%s %s', CASE WHEN pg_has_role($1, r.oid, 'SET') THEN 'can become' ELSE 'is in' END,
                   quote_ident(r.rolname))
            || CASE WHEN a.attrs <> '' THEN ', which has ' || a.attrs ELSE '' END AS o
       FROM pg_roles r,
            LATERAL (SELECT concat_ws(', ', CASE WHEN r.rolcanlogin THEN 'login' END,
                                     CASE WHEN r.rolsuper THEN 'superuser' END,
                                     CASE WHEN r.rolcreaterole THEN 'createrole' END,
                                     CASE WHEN r.rolcreatedb THEN 'createdb' END,
                                     CASE WHEN r.rolreplication THEN 'replication' END,
                                     CASE WHEN r.rolbypassrls THEN 'bypassrls' END) AS attrs) a
      WHERE r.rolname <> $1 AND pg_has_role($1, r.oid, 'MEMBER')
        AND (pg_has_role($1, r.oid, 'SET') OR a.attrs <> '')
      ORDER BY 1`,
    [role],
  );
  out.push(...others.map((o) => o.o));

  // What it, or a role it is in, owns anywhere on the cluster, and every grant of its own.
  const { rows: held } = await client.query<{ h: string }>(
    `WITH members AS (SELECT oid, rolname FROM pg_roles WHERE pg_has_role($1, oid, 'MEMBER'))
     SELECT DISTINCT CASE
              WHEN d.dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
                THEN format('%s %s (%s)', CASE d.deptype WHEN 'o' THEN 'owns' ELSE 'is named in' END,
                            pg_describe_object(d.classid, d.objid, d.objsubid), m.rolname)
              ELSE format('%s an object in database %s (%s)',
                          CASE d.deptype WHEN 'o' THEN 'owns' ELSE 'is named in' END,
                          (SELECT quote_ident(datname) FROM pg_database WHERE oid = d.dbid), m.rolname)
            END AS h
       FROM pg_shdepend d JOIN members m ON m.oid = d.refobjid
      WHERE d.refclassid = 'pg_authid'::regclass AND (m.rolname = $1 OR d.deptype = 'o')
     UNION
     SELECT format('owns database %I (%s)', datname, m.rolname)
       FROM pg_database JOIN members m ON m.oid = datdba
     UNION
     SELECT format('owns tablespace %I (%s)', spcname, m.rolname)
       FROM pg_tablespace JOIN members m ON m.oid = spcowner
     UNION
     SELECT format('default privileges of %s in %s on %s give %s to %s', a.defaclrole::regrole,
                   coalesce(quote_ident(n.nspname), 'every schema'), a.defaclobjtype, e.privilege_type,
                   CASE WHEN e.grantee = 0 THEN 'PUBLIC' ELSE e.grantee::regrole::text END)
       FROM pg_default_acl a LEFT JOIN pg_namespace n ON n.oid = a.defaclnamespace,
            aclexplode(a.defaclacl) e
      WHERE e.grantee = 0 OR e.grantee IN (SELECT oid FROM members)
     ORDER BY 1`,
    [role],
  );
  out.push(...held.map((h) => h.h));
  const { rows: lo } = await client.query<{ on: string }>(
    `SELECT current_setting('lo_compat_privileges') AS on`,
  );
  if (lo[0]?.on !== "off") out.push("lo_compat_privileges is on: every large object is readable");

  const baseline = `counts_baseline_${randomBytes(6).toString("hex")}`;
  await client.query(`CREATE ROLE ${client.escapeIdentifier(baseline)} NOLOGIN`);
  try {
    const nobody = new Set((await abilities(client, baseline)).map((a) => a.p));
    const allowed = new Set([
      `USAGE on schema ${COUNTS_SCHEMA}`,
      `member of ${COUNTS_READER_ROLE}`,
      ...(await countsColumns(client))
        .filter((c) => c.kind === "v")
        .map((c) => `SELECT on relation ${COUNTS_SCHEMA}.${c.view}`),
    ]);
    const found = (await abilities(client, role))
      .filter((a) => !allowed.has(a.p) && (a.always || !nobody.has(a.p)))
      .map((a) => a.p);
    out.push(...[...new Set(found)].sort());
  } finally {
    await client.query(`DROP ROLE ${client.escapeIdentifier(baseline)}`);
  }
  return out;
}

/**
 * Make the login role that reads the views, and return its connection string: the owner's,
 * with this role's name and password. Run as the database owner. The role is made with SQL,
 * never on the Roles page of Neon's console: Neon makes every role created there a member of
 * `neon_superuser`, which reads all data.
 *
 * First creation only: when the role exists it refuses and changes nothing (rotation is
 * #410). In one transaction it makes the role with its password and connection limit,
 * grants it `counts_reader`, and proves `countsRoleExcess` is empty; otherwise it rolls back
 * and throws, leaving no role. Then it connects as the role and proves it is refused
 * `public.users` and reads every view; if that fails, it drops the role it just made and
 * throws with the cause. Only then does it return the string.
 */
export async function createCountsLogin(
  ownerUrl: string,
  options: { role?: string; password?: string } = {},
): Promise<string> {
  const role = options.role ?? COUNTS_LOGIN_ROLE;
  if (!ROLE_NAME.test(role)) throw new Error(`Not a role name: ${role}`);
  const password = options.password ?? randomBytes(32).toString("hex");

  await withOwner(ownerUrl, async (owner) => {
    try {
      await owner.query("BEGIN");
      const { rows: existing } = await owner.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [
        role,
      ]);
      if (existing.length) throw exists(role);
      const name = owner.escapeIdentifier(role);
      await owner
        .query(
          `CREATE ROLE ${name} WITH LOGIN CONNECTION LIMIT ${COUNTS_CONNECTION_LIMIT} PASSWORD ${owner.escapeLiteral(password)}`,
        )
        .catch((err: { code?: string }) => {
          // Made by someone else in the same moment: the unique index waited for them.
          if (err.code === "23505" || err.code === "42710") throw exists(role);
          throw err;
        });
      // Its rights, never its identity: SET FALSE, so the login cannot become counts_reader.
      await owner.query(
        `GRANT ${owner.escapeIdentifier(COUNTS_READER_ROLE)} TO ${name} WITH INHERIT TRUE, SET FALSE`,
      );
      // Defaults only (the role may change them), for a person reading with psql.
      await owner.query(`ALTER ROLE ${name} SET default_transaction_read_only = on`);
      await owner.query(`ALTER ROLE ${name} SET statement_timeout = '30s'`);
      const excess = await countsRoleExcess(owner, role);
      if (excess.length) {
        throw new Error(
          `Role ${role} would be able to do more than read the counts views, so it was not made. Take away what it would have (a grant to counts_reader or PUBLIC reaches every role in it) and run this again. It would have:\n${excess.join("\n")}`,
        );
      }
      await owner.query("COMMIT");
    } catch (err) {
      await owner.query("ROLLBACK").catch(() => undefined);
      throw err;
    }
  });

  const url = new URL(ownerUrl);
  url.username = role;
  url.password = password;
  const readerUrl = url.toString();
  try {
    await refusedTable(readerUrl, "users");
    await readCounts(readerUrl);
  } catch (err) {
    throw await dropCountsLogin(
      ownerUrl,
      role,
      `The check as the new role failed: ${(err as Error).message}`,
      err,
    );
  }
  return readerUrl;
}

function exists(role: string): Error {
  return new Error(
    `Role ${role} already exists, so nothing was changed. Making it again (rotation) is not supported yet: https://github.com/krmrn42/shoko/issues/410. If it was made by a run that failed to hand over its connection string, nobody holds its password: drop it as the database owner and run this again. If its credential may have leaked, tell the owner (kb/infra.md, "Read production counts").`,
  );
}

/**
 * Drops the login `createCountsLogin` has just made and not handed over (nobody else holds
 * its password), and returns the error to throw: `cause` first, then what became of the
 * role, whether or not the drop worked.
 */
export async function dropCountsLogin(
  ownerUrl: string,
  role: string,
  cause: string,
  err: unknown,
): Promise<Error> {
  try {
    await withOwner(ownerUrl, (c) => c.query(`DROP ROLE ${c.escapeIdentifier(role)}`));
    return new Error(
      `${cause}. The role was dropped again, so run this again once that is fixed.`,
      {
        cause: err,
      },
    );
  } catch (dropErr) {
    return new Error(
      `${cause}. Dropping the role failed too (${(dropErr as Error).message}), so drop ${role} as the database owner before you run this again.`,
      { cause: err },
    );
  }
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
  throw new Error(`the role can read public.${table}`);
}
