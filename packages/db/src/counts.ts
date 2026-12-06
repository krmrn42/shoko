import { randomBytes } from "node:crypto";
import pg from "pg";

/**
 * Issue #248 (D34): how agents read production. Migration 0023 made a schema of views that
 * hold only counts and statuses (`counts`) and a role without login that may select from
 * them and nothing else (`counts_reader`). The owner makes the login role once with
 * `createCountsLogin`; `release` and `watch` read every view with `readCounts`. Neither ever
 * prints the connection string.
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

/** `readCounts`' result as lines of text: one heading per view, one line per row. */
export function formatCounts(counts: Record<string, CountsRow[]>): string {
  const lines: string[] = [];
  for (const [view, rows] of Object.entries(counts)) {
    lines.push(`${COUNTS_SCHEMA}.${view} (${rows.length} ${rows.length === 1 ? "row" : "rows"})`);
    for (const row of rows) {
      lines.push(
        `  ${Object.entries(row)
          .map(([k, v]) => `${k}=${v === null ? "null" : String(v)}`)
          .join(" ")}`,
      );
    }
  }
  return lines.join("\n");
}

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Make (or, when it exists, give a new password to) a login role whose only membership is
 * `counts_reader`, and return its connection string: the owner's, with this role's name and
 * password. Run as the database owner. The role is made with SQL, never on the Roles page of
 * Neon's console: Neon makes every role created there a member of `neon_superuser`, which
 * reads all data.
 *
 * Before returning, it connects as the new role and proves it reads every view and is
 * refused `public.users`; it throws otherwise, and nothing is returned.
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
    // One transaction: a role that ends with more rights than the views is left as it was.
    await owner.query("BEGIN");
    const name = owner.escapeIdentifier(role);
    const { rows: existing } = await owner.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [
      role,
    ]);
    const verb = existing.length ? "ALTER" : "CREATE";
    await owner.query(`${verb} ROLE ${name} WITH LOGIN PASSWORD ${owner.escapeLiteral(password)}`);
    await owner.query(`GRANT ${owner.escapeIdentifier(COUNTS_READER_ROLE)} TO ${name}`);
    // Set on the login role: settings of a group role are not inherited.
    await owner.query(`ALTER ROLE ${name} SET default_transaction_read_only = on`);
    await owner.query(`ALTER ROLE ${name} SET statement_timeout = '30s'`);

    const { rows: attrs } = await owner.query<{ powers: boolean; groups: string[] }>(
      `SELECT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication) AS powers,
              coalesce(array_agg(DISTINCT g.rolname::text ORDER BY g.rolname::text) FILTER (WHERE g.rolname IS NOT NULL), '{}'::text[]) AS groups
         FROM pg_roles r
         LEFT JOIN pg_auth_members m ON m.member = r.oid
         LEFT JOIN pg_roles g ON g.oid = m.roleid
        WHERE r.rolname = $1
        GROUP BY r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolbypassrls, r.rolreplication`,
      [role],
    );
    const a = attrs[0]!;
    if (a.powers || a.groups.length !== 1 || a.groups[0] !== COUNTS_READER_ROLE) {
      throw new Error(
        `Role ${role} has more than ${COUNTS_READER_ROLE}'s rights (member of: ${a.groups.join(", ") || "nothing"}; ` +
          `special attributes: ${a.powers}). Drop it and run this again.`,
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
  await readCounts(readerUrl);
  await refusedTable(readerUrl, "users");
  return readerUrl;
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
  throw new Error(
    `The new role can read public.${table}; it must not. Drop it and check its grants.`,
  );
}
