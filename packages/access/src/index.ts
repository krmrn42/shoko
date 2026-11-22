import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { isOrganizationGone } from "./organizations";

/**
 * D16: tenant isolation is enforced here and only here. Every MCP tool and every
 * dashboard read of library content goes through `readableLibraryIds` or
 * `assertCanRead`. Library ids that come back from these functions are the only ones a
 * caller may turn into a turbopuffer namespace.
 *
 * D17: owners and admins read every library in their organization; members and agent
 * identities read what their groups are granted. Nothing crosses organizations.
 */

export type Principal =
  | { type: "user"; id: string; organizationId: string }
  | { type: "agent"; id: string; organizationId: string };

export type OrgRole = "owner" | "admin" | "member";

/** Thrown for a library that does not exist OR is not readable. Never say which. */
export class LibraryNotAccessibleError extends Error {
  readonly code = "library_not_accessible";
  constructor() {
    super("Library not found or not accessible");
    this.name = "LibraryNotAccessibleError";
  }
}

export class ForbiddenError extends Error {
  readonly code = "forbidden";
  constructor(message = "You do not have permission to do that") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/** Better Auth stores roles as a comma-separated string ("admin,member"). */
export function parseRoles(role: string | null | undefined): OrgRole[] {
  return (role ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is OrgRole => r === "owner" || r === "admin" || r === "member");
}

/** The user's roles in the organization, or `null` when they are not a member. */
export async function getMemberRoles(
  db: Database,
  userId: string,
  organizationId: string,
): Promise<OrgRole[] | null> {
  const rows = await db
    .select({ role: schema.members.role })
    .from(schema.members)
    .where(
      and(eq(schema.members.userId, userId), eq(schema.members.organizationId, organizationId)),
    );
  if (rows.length === 0) return null;
  return rows.flatMap((r) => parseRoles(r.role));
}

const isAdminRole = (roles: OrgRole[]) => roles.includes("owner") || roles.includes("admin");

/**
 * Security review N7: a library withheld because the paid plan ended for non-payment and
 * it is over the free allowance (`libraries.withheld_for_nonpayment_at`, set by the
 * worker's tick) is not readable by anyone until the organization pays again.
 */
const notWithheldForNonPayment = isNull(schema.libraries.withheldForNonpaymentAt);

/** Libraries that exist for agents: everything except those being deleted or withheld. */
const visibleLibrary = and(ne(schema.libraries.status, "deleting"), notWithheldForNonPayment);

/**
 * The set of library ids `principal` may read in its organization, sorted.
 * Returns an empty array for non-members, disabled agents and unknown principals.
 */
export async function readableLibraryIds(db: Database, principal: Principal): Promise<string[]> {
  const orgId = principal.organizationId;
  // An organization being deleted is gone for everyone at once (security review H1).
  if (await isOrganizationGone(db, orgId)) return [];

  if (principal.type === "user") {
    const roles = await getMemberRoles(db, principal.id, orgId);
    if (roles === null) return [];
    if (isAdminRole(roles)) {
      const rows = await db
        .select({ id: schema.libraries.id })
        .from(schema.libraries)
        .where(and(eq(schema.libraries.organizationId, orgId), visibleLibrary))
        .orderBy(asc(schema.libraries.id));
      return rows.map((r) => r.id);
    }
  } else {
    const agents = await db
      .select({ status: schema.agentIdentities.status })
      .from(schema.agentIdentities)
      .where(
        and(
          eq(schema.agentIdentities.id, principal.id),
          eq(schema.agentIdentities.organizationId, orgId),
        ),
      );
    if (agents[0]?.status !== "active") return [];
  }

  const rows = await db
    .selectDistinct({ id: schema.libraries.id })
    .from(schema.groupMembers)
    .innerJoin(
      schema.libraryGrants,
      and(
        eq(schema.libraryGrants.groupId, schema.groupMembers.groupId),
        eq(schema.libraryGrants.organizationId, schema.groupMembers.organizationId),
      ),
    )
    .innerJoin(
      schema.libraries,
      and(
        eq(schema.libraries.id, schema.libraryGrants.libraryId),
        eq(schema.libraries.organizationId, schema.libraryGrants.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.groupMembers.organizationId, orgId),
        eq(schema.groupMembers.principalType, principal.type),
        eq(schema.groupMembers.principalId, principal.id),
        visibleLibrary,
      ),
    )
    .orderBy(asc(schema.libraries.id));
  return rows.map((r) => r.id);
}

/** Throws `LibraryNotAccessibleError` unless `principal` may read `libraryId`. */
export async function assertCanRead(
  db: Database,
  principal: Principal,
  libraryId: string,
): Promise<void> {
  const ids = await readableLibraryIds(db, principal);
  if (!ids.includes(libraryId)) throw new LibraryNotAccessibleError();
}

export type ReadableLibrary = Pick<
  typeof schema.libraries.$inferSelect,
  | "id"
  | "name"
  | "sourceType"
  | "status"
  | "syncFrequency"
  | "documentCount"
  | "storedBytes"
  | "lastSyncedAt"
>;

/** Readable libraries with the fields agents see in `list_libraries`. */
export async function readableLibraries(
  db: Database,
  principal: Principal,
): Promise<ReadableLibrary[]> {
  const ids = await readableLibraryIds(db, principal);
  if (ids.length === 0) return [];
  return db
    .select({
      id: schema.libraries.id,
      name: schema.libraries.name,
      sourceType: schema.libraries.sourceType,
      status: schema.libraries.status,
      syncFrequency: schema.libraries.syncFrequency,
      documentCount: schema.libraries.documentCount,
      storedBytes: schema.libraries.storedBytes,
      lastSyncedAt: schema.libraries.lastSyncedAt,
    })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.organizationId, principal.organizationId),
        inArray(schema.libraries.id, ids),
      ),
    )
    .orderBy(sql`lower(${schema.libraries.name})`);
}

// ---------------------------------------------------------------------------
// Management actions (dashboard)
// ---------------------------------------------------------------------------

export type ManagementAction =
  | "library.manage" // create, edit, delete, sync now
  | "group.manage" // groups, group members, grants
  | "agent.manage" // agent identities and their API keys
  | "member.manage" // invite, remove, change roles
  | "billing.manage"
  | "organization.delete";

const OWNER_ONLY: ReadonlySet<ManagementAction> = new Set([
  "billing.manage",
  "organization.delete",
]);

/** Pure role check. Owners can do everything; admins everything but billing and deletion. */
export function rolesCan(roles: readonly OrgRole[], action: ManagementAction): boolean {
  if (roles.includes("owner")) return true;
  if (roles.includes("admin")) return !OWNER_ONLY.has(action);
  return false;
}

/** Throws `ForbiddenError` unless the user may perform `action` in the organization. */
export async function assertCanManage(
  db: Database,
  userId: string,
  organizationId: string,
  action: ManagementAction,
): Promise<OrgRole[]> {
  const roles = await getMemberRoles(db, userId, organizationId);
  if (!roles || !rolesCan(roles, action)) throw new ForbiddenError();
  return roles;
}

export { EVERYONE_GROUP, ensureEveryoneGroup, joinEveryoneGroup, type Executor } from "./everyone";
export {
  finishOrganizationDeletion,
  isOrganizationGone,
  organizationsBeingDeleted,
} from "./organizations";
