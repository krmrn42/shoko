import { schema, type Database } from "@shoko/db";
import { and, eq } from "drizzle-orm";

/**
 * Which organization a client connects to (issue #99, D17). A connection is bound to one
 * organization: the session's active one when Allow is pressed on the consent page, which
 * names it. When the client is already allowed there, Better Auth skips the page and binds
 * the session's active organization, which is whatever the dashboard last showed. For a
 * client allowed in one organization that is the only one it can be. For a client allowed
 * in two or more of the person's organizations it is a guess, so the page is shown every
 * time, with the organization picker, and Allow names the one meant.
 */

/**
 * The client id an authorization request is for: the authorization endpoint reads a POST's
 * body and every other request's query, and Better Auth's own continuations (after sign-in,
 * after Allow) pass the query. A request that names two different ones gets null, which
 * shows the page, so the decision never looks at a client other than the one authorized.
 */
export function authorizationClientId(source: { query?: unknown; body?: unknown }): string | null {
  const named = new Set<string>();
  for (const part of [source.query, source.body]) {
    if (part && typeof part === "object" && "client_id" in part) {
      const value = (part as { client_id?: unknown }).client_id;
      if (typeof value === "string" && value) named.add(value);
    }
  }
  return named.size === 1 ? [...named][0]! : null;
}

/**
 * Whether connecting `clientId` must show the consent page so the person names the
 * organization: the client is allowed in more than one organization the person is still a
 * member of. An organization the person left, or was removed from, keeps its consent row
 * until #108 and does not count here.
 *
 * That leaves one case without the page: the person was removed from the organization
 * their session still holds (a removal does not change the session's active
 * organization), and the client is allowed there and in one other. Only one of the two
 * counts, so the client gets a code at once, bound by `consentReferenceId` to the
 * organization the person was removed from. That connection reads nothing: the MCP server refuses its token because the
 * person is no longer a member (`verify.ts`, "The user is no longer a member of the
 * organization"). The same happens on `main` without this rule.
 */
export async function mustChooseOrganization(
  db: Database,
  clientId: string,
  userId: string,
): Promise<boolean> {
  const C = schema.oauthConsents;
  const M = schema.members;
  const rows = await db
    .selectDistinct({ organizationId: M.organizationId })
    .from(C)
    .innerJoin(M, and(eq(M.organizationId, C.referenceId), eq(M.userId, C.userId)))
    .where(and(eq(C.clientId, clientId), eq(C.userId, userId)))
    .limit(2);
  return rows.length > 1;
}
