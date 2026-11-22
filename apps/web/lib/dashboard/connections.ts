import { and, desc, eq, isNull } from "drizzle-orm";
import { schema } from "@shoko/db";
import { audit } from "./audit";
import { ActionError, NotFoundError, type DashboardContext } from "./context";
import { authErrorMessage } from "./members";
import { requireMember } from "./roles";

/**
 * The signed-in person's connected AI clients in the active organization: Better Auth's
 * OAuth consents (one per user, client and organization, `reference_id` = organization).
 */
export async function listConnections(ctx: DashboardContext) {
  await requireMember(ctx);
  return ctx.db
    .select({
      id: schema.oauthConsents.id,
      clientId: schema.oauthClients.clientId,
      clientName: schema.oauthClients.name,
      clientUri: schema.oauthClients.uri,
      scopes: schema.oauthConsents.scopes,
      createdAt: schema.oauthConsents.createdAt,
      updatedAt: schema.oauthConsents.updatedAt,
    })
    .from(schema.oauthConsents)
    .innerJoin(schema.oauthClients, eq(schema.oauthClients.clientId, schema.oauthConsents.clientId))
    .where(
      and(
        eq(schema.oauthConsents.userId, ctx.actor.userId),
        eq(schema.oauthConsents.referenceId, ctx.actor.organizationId),
      ),
    )
    .orderBy(desc(schema.oauthConsents.updatedAt));
}

/**
 * Revoke a connection: delete the consent through Better Auth, then revoke the refresh
 * tokens it issued so the client cannot mint new access tokens. Access tokens already
 * issued are JWTs, but the MCP verifier (@shoko/auth/verify) checks on every request that
 * this consent still exists, so they stop working at once too.
 */
export async function revokeConnection(ctx: DashboardContext, consentId: string) {
  await requireMember(ctx);
  const rows = await ctx.db
    .select({ id: schema.oauthConsents.id, clientId: schema.oauthConsents.clientId })
    .from(schema.oauthConsents)
    .where(
      and(
        eq(schema.oauthConsents.id, consentId),
        eq(schema.oauthConsents.userId, ctx.actor.userId),
        eq(schema.oauthConsents.referenceId, ctx.actor.organizationId),
      ),
    )
    .limit(1);
  const consent = rows[0];
  if (!consent) throw new NotFoundError("That connection");
  try {
    await ctx.auth.api.deleteOAuthConsent({ headers: ctx.headers, body: { id: consentId } });
  } catch (error) {
    throw new ActionError(authErrorMessage(error, "Could not revoke the connection."));
  }
  const now = new Date();
  await ctx.db
    .update(schema.oauthRefreshTokens)
    .set({ revoked: now })
    .where(
      and(
        eq(schema.oauthRefreshTokens.userId, ctx.actor.userId),
        eq(schema.oauthRefreshTokens.clientId, consent.clientId),
        eq(schema.oauthRefreshTokens.referenceId, ctx.actor.organizationId),
        isNull(schema.oauthRefreshTokens.revoked),
      ),
    );
  await audit(
    ctx.db,
    ctx.actor,
    "oauth_consent.revoke",
    { type: "oauth_client", id: consent.clientId },
    undefined,
  );
}
