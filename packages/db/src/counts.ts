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
 * a special attribute; it holds no grant of its own anywhere; large objects keep their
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

/** The owner's connection string, for another database of the same cluster. */
function inDatabase(ownerUrl: string, database: string): string {
  const url = new URL(ownerUrl);
  url.pathname = `/${encodeURIComponent(database)}`;
  return url.toString();
}

/**
 * Removes the login role and everything it left behind, so a rotation always takes effect,
 * whoever holds the old password, and nothing the old login created or set survives it.
 * In this order, each step done even when a later one fails:
 *
 * 1. `NOLOGIN`, committed at once: the old password stops working.
 * 2. Every session of the role on the cluster is ended.
 * 3. Every prepared transaction of the role or of `counts_reader` is rolled back, in its
 *    own database (it would otherwise hold its locks across deploys).
 * 4. In every database where the role holds anything, or `counts_reader` owns anything:
 *    `DROP OWNED BY` the role (its objects, large objects included, its grants and its
 *    default privileges), and, where `counts_reader` owns anything (the role may give it
 *    what it owns), `DROP OWNED BY counts_reader` and the `counts` grants made again, in one
 *    transaction.
 * 5. `DROP ROLE`, which also removes its settings (`ALTER ROLE … SET`, in every database).
 *
 * The owner administers both roles but holds neither's rights, which steps 2 to 4 need, so
 * it holds them for the moment and gives them back. Throws, naming what is left, when a
 * step fails; the old password is dead by then. Returns what it removed.
 */
export async function removeCountsLogin(
  ownerUrl: string,
  role: string,
): Promise<{ sessions: number; prepared: number; databases: string[] }> {
  const done = { sessions: 0, prepared: 0, databases: [] as string[] };
  const left: string[] = [];
  await withOwner(ownerUrl, async (c) => {
    const { rows: found } = await c.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [role]);
    if (!found.length) return;
    const name = c.escapeIdentifier(role);
    const reader = c.escapeIdentifier(COUNTS_READER_ROLE);
    await c.query(`ALTER ROLE ${name} NOLOGIN`);
    await c.query(`GRANT ${name} TO CURRENT_USER WITH INHERIT TRUE, SET TRUE`);
    await c.query(`GRANT ${reader} TO CURRENT_USER WITH INHERIT TRUE, SET TRUE`);
    let dropped = false;
    try {
      const { rows: ended } = await c.query<{ n: number }>(
        `SELECT count(*) FILTER (WHERE pg_terminate_backend(pid, 5000))::int AS n
           FROM pg_stat_activity WHERE usename = $1 AND pid <> pg_backend_pid()`,
        [role],
      );
      done.sessions = ended[0]?.n ?? 0;

      const { rows: prepared } = await c.query<{ gid: string; database: string; owner: string }>(
        `SELECT gid, database::text, owner::text FROM pg_prepared_xacts WHERE owner IN ($1, $2)`,
        [role, COUNTS_READER_ROLE],
      );
      for (const x of prepared) {
        try {
          await withOwner(inDatabase(ownerUrl, x.database), async (d) => {
            await d.query(`SET ROLE ${d.escapeIdentifier(x.owner)}`);
            await d.query(`ROLLBACK PREPARED ${d.escapeLiteral(x.gid)}`);
          });
          done.prepared++;
        } catch (err) {
          left.push(
            `prepared transaction ${x.gid} in database ${x.database}: ${(err as Error).message}`,
          );
        }
      }

      const { rows: databases } = await c.query<{ datname: string }>(
        `SELECT DISTINCT d.datname::text AS datname
           FROM pg_shdepend s JOIN pg_database d ON d.oid = s.dbid
          WHERE s.refclassid = 'pg_authid'::regclass
            AND (s.refobjid = (SELECT oid FROM pg_roles WHERE rolname = $1)
                 OR (s.refobjid = (SELECT oid FROM pg_roles WHERE rolname = $2) AND s.deptype = 'o'))
         UNION SELECT current_database()::text
         ORDER BY 1`,
        [role, COUNTS_READER_ROLE],
      );
      for (const { datname } of databases) {
        try {
          await withOwner(inDatabase(ownerUrl, datname), async (d) => {
            await d.query("BEGIN");
            await d.query(`DROP OWNED BY ${name}`);
            const { rows: owns } = await d.query(
              `SELECT 1 FROM pg_shdepend
                WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
                  AND refclassid = 'pg_authid'::regclass AND deptype = 'o'
                  AND refobjid = (SELECT oid FROM pg_roles WHERE rolname = $1) LIMIT 1`,
              [COUNTS_READER_ROLE],
            );
            if (owns.length) {
              await d.query(`DROP OWNED BY ${reader}`);
              const { rows: counts } = await d.query(
                `SELECT 1 FROM pg_namespace WHERE nspname = $1`,
                [COUNTS_SCHEMA],
              );
              if (counts.length) {
                const schema = d.escapeIdentifier(COUNTS_SCHEMA);
                await d.query(`GRANT USAGE ON SCHEMA ${schema} TO ${reader}`);
                await d.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${reader}`);
              }
            }
            await d.query("COMMIT");
          });
          done.databases.push(datname);
        } catch (err) {
          left.push(`database ${datname}: ${(err as Error).message}`);
        }
      }

      if (!left.length) {
        try {
          await c.query(`DROP ROLE ${name}`);
          dropped = true;
        } catch (err) {
          left.push(`the role itself: ${(err as Error).message}`);
        }
      }
    } finally {
      await c.query(`REVOKE ${reader} FROM CURRENT_USER`).catch(() => undefined);
      if (!dropped) await c.query(`REVOKE ${name} FROM CURRENT_USER`).catch(() => undefined);
    }
  });
  if (left.length) {
    throw new Error(
      `The old login ${role} is cut off (it cannot log in, and its sessions were ended), but what it left could not all be removed, so no new login was made:\n${left.join("\n")}\nFix that as the database owner and run this again.`,
    );
  }
  return done;
}

/**
 * Make the login role that reads the views, from nothing, and return its connection string:
 * the owner's, with this role's name and password. Run as the database owner. The role is
 * made with SQL, never on the Roles page of Neon's console: Neon makes every role created
 * there a member of `neon_superuser`, which reads all data.
 *
 * When the role exists (a rotation), `removeCountsLogin` first takes it away with all it
 * left behind, so the old password is dead whatever follows. Then, in one transaction, it
 * makes the role with its password and connection limit, grants it `counts_reader`, and
 * proves `countsRoleExcess` is empty; otherwise it rolls back and throws, leaving no login.
 * Then it connects as the role and proves it is refused `public.users` and reads every
 * view; if that fails, it removes the new login again and throws with the cause. Only then
 * does it return the string.
 */
export async function createCountsLogin(
  ownerUrl: string,
  options: { role?: string; password?: string } = {},
): Promise<string> {
  const role = options.role ?? COUNTS_LOGIN_ROLE;
  if (!ROLE_NAME.test(role)) throw new Error(`Not a role name: ${role}`);
  const password = options.password ?? randomBytes(32).toString("hex");

  await removeCountsLogin(ownerUrl, role);
  await withOwner(ownerUrl, async (owner) => {
    try {
      await owner.query("BEGIN");
      const name = owner.escapeIdentifier(role);
      await owner.query(
        `CREATE ROLE ${name} WITH LOGIN CONNECTION LIMIT ${COUNTS_CONNECTION_LIMIT} PASSWORD ${owner.escapeLiteral(password)}`,
      );
      await owner.query(`GRANT ${owner.escapeIdentifier(COUNTS_READER_ROLE)} TO ${name}`);
      // Defaults only (the role may change them), for a person reading with psql.
      await owner.query(`ALTER ROLE ${name} SET default_transaction_read_only = on`);
      await owner.query(`ALTER ROLE ${name} SET statement_timeout = '30s'`);
      const excess = await countsRoleExcess(owner, role);
      if (excess.length) {
        throw new Error(
          `Role ${role} would be able to do more than read the counts views, so no login was made (any earlier one is gone). Take away what it would have (a grant to counts_reader or PUBLIC reaches every role in it) and run this again. It would have:\n${excess.join("\n")}`,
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
    await removeCountsLogin(ownerUrl, role);
    throw new Error(
      `The check as the new role failed: ${(err as Error).message}. The new login was removed again, so the counts job fails until this command succeeds.`,
      { cause: err },
    );
  }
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
  throw new Error(`the role can read public.${table}`);
}
