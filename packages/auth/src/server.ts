import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { ensureEveryoneGroup, joinEveryoneGroup } from "@shoko/access";
import { getConfig, type Config } from "@shoko/config";
import { createLogger, type Logger } from "@shoko/config/logger";
import { authSchema, getDb, schema, type Database } from "@shoko/db";
import { and, eq, isNull } from "drizzle-orm";
import { CLIENT_IP_HEADER } from "./client-ip";
import { sendEmail } from "./email";
import { LIBRARIES_READ_SCOPE, OAUTH_SCOPES } from "./constants";
import { firstOrganizationIdForUser, personalOrganizationFor } from "./personal-org";

/** Drop a person's group memberships in an organization they no longer belong to. */
async function removeFromAllGroups(
  db: Database,
  member: { userId: string; organizationId: string },
) {
  await db
    .delete(schema.groupMembers)
    .where(
      and(
        eq(schema.groupMembers.organizationId, member.organizationId),
        eq(schema.groupMembers.principalType, "user"),
        eq(schema.groupMembers.principalId, member.userId),
      ),
    );
}

export interface CreateAuthOptions {
  config?: Config;
  db?: Database;
  /** Add Better Auth's Next.js cookie plugin (server actions). Off for non-Next hosts and tests. */
  nextjs?: boolean;
  /** Where Better Auth's own log lines go (default: a JSON logger for "auth"). */
  logger?: Logger;
}

/**
 * The Better Auth instance (D10). Lives in apps/web: sign-in, organizations, and the
 * OAuth 2.1 authorization server for MCP clients. apps/mcp does NOT construct this; it
 * verifies tokens with `@shoko/auth/verify` straight from the database.
 */
export function createAuth({
  config = getConfig(),
  db = getDb(),
  nextjs = true,
  logger,
}: CreateAuthOptions = {}) {
  const webUrl = config.web.publicUrl;
  const authLogger = logger ?? createLogger("auth", config.logLevel);

  const auth = betterAuth({
    appName: "Shoko",
    baseURL: webUrl,
    basePath: "/api/auth",
    secret: config.auth.secret,
    trustedOrigins: [webUrl],
    telemetry: { enabled: false },
    // Better Auth's own messages (e.g. "Sign-up attempt for existing email: ...") go
    // through Shoko's logger, which redacts emails, links and errors in production (I7).
    logger: {
      level: config.logLevel,
      log: (level, message, ...args) => {
        const error = args.find((a): a is Error => a instanceof Error);
        authLogger[level](message, error ? { error } : {});
      },
    },
    database: drizzleAdapter(db, { provider: "pg", schema: authSchema, usePlural: true }),
    // The JWT plugin's GET /token would hand out session JWTs; MCP access tokens come
    // only from /oauth2/token.
    disabledPaths: ["/token"],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      // D20: password reset needs email. Without Resend the endpoint is effectively off.
      sendResetPassword: config.email
        ? async ({ user, url }) => {
            await sendEmail(config, {
              to: user.email,
              subject: "Reset your Shoko password",
              text: `Reset your password: ${url}`,
            });
          }
        : undefined,
    },
    rateLimit: {
      enabled: config.isProduction,
      // Cloud Run runs several instances; memory storage would be per instance.
      storage: "database",
    },
    advanced: {
      useSecureCookies: webUrl.startsWith("https://"),
      // L6: only the address apps/web/proxy.ts derived from Google's X-Forwarded-For entry.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    databaseHooks: {
      user: {
        create: {
          // After-hooks run once the sign-up transaction has committed, after the first
          // session row exists. Create the personal organization, then make it active on
          // the sessions created so far.
          after: async (user) => {
            const org = personalOrganizationFor(user);
            const created = await auth.api.createOrganization({
              body: {
                name: org.name,
                slug: org.slug,
                userId: user.id,
                keepCurrentActiveOrganization: true,
              },
            });
            if (created?.id) {
              await db
                .update(schema.sessions)
                .set({ activeOrganizationId: created.id })
                .where(
                  and(
                    eq(schema.sessions.userId, user.id),
                    isNull(schema.sessions.activeOrganizationId),
                  ),
                );
            }
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const orgId = await firstOrganizationIdForUser(db, session.userId);
            return { data: { ...session, activeOrganizationId: orgId } };
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Research 1.4 / risk 4: without `resource`, the provider issues an opaque token
        // that the MCP server cannot verify. Refuse up front with RFC 8707 invalid_target.
        if (ctx.path === "/oauth2/authorize") {
          const resource = ctx.query?.resource;
          if (!resource) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_target",
              error_description: `The resource parameter is required. Use ${config.mcp.resource}`,
            });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // Better Auth's leave endpoint runs no organization hook, so a member who left
        // would keep their group rows and get them back if invited again.
        if (ctx.path === "/organization/leave") {
          const left = ctx.context.returned as { userId?: unknown; organizationId?: unknown };
          if (typeof left?.userId === "string" && typeof left.organizationId === "string") {
            await removeFromAllGroups(db, {
              userId: left.userId,
              organizationId: left.organizationId,
            });
          }
        }
      }),
    },
    plugins: [
      organization({
        // Roles: owner, admin, member (plugin defaults).
        creatorRole: "owner",
        // POST /organization/delete would drop the organization (and its libraries by
        // cascade) without deleting their search indexes. Deletion goes through the
        // dashboard, which keeps the row until the worker has removed every index
        // (security review H1).
        disableOrganizationDeletion: true,
        invitationExpiresIn: 7 * 24 * 60 * 60,
        cancelPendingInvitationsOnReInvite: true,
        sendInvitationEmail: async ({ email, id, organization: org, inviter }) => {
          const link = `${webUrl}/accept-invitation/${id}`;
          await sendEmail(config, {
            to: email,
            subject: `Join ${org.name} on Shoko`,
            text: `${inviter.user.name} invited you to ${org.name} on Shoko.\n\nAccept: ${link}`,
          });
        },
        organizationHooks: {
          // Every organization starts with an Everyone group holding its creator. This
          // covers the personal organization made at sign-up (it goes through
          // createOrganization too).
          afterCreateOrganization: async ({ organization: org }) => {
            await ensureEveryoneGroup(db, org.id, null);
          },
          // Joining an organization puts the person in Everyone. Only these two paths
          // add members: accepting an invitation, and the server-only addMember API
          // (createOrganization also fires afterAddMember, before Everyone exists, which
          // is a no-op). joinEveryoneGroup skips a person an admin took out of Everyone.
          afterAcceptInvitation: async ({ member }) => {
            await joinEveryoneGroup(db, member);
          },
          afterAddMember: async ({ member }) => {
            await joinEveryoneGroup(db, member);
          },
          // Group membership is polymorphic; drop a departed member's group rows here.
          // Leaving (POST /organization/leave) fires no organization hook; see hooks.after.
          afterRemoveMember: async ({ member }) => {
            await removeFromAllGroups(db, member);
          },
        },
      }),
      jwt({
        disableSettingJwtHeader: true,
        jwt: { issuer: config.auth.issuer },
        jwks: { keyPairConfig: { alg: "EdDSA", crv: "Ed25519" } },
      }),
      mcp({
        resource: config.mcp.resource,
        loginPage: "/sign-in",
        consentPage: "/consent",
        scopes: [...OAUTH_SCOPES],
        accessTokenExpiresIn: 60 * 60,
        refreshTokenExpiresIn: 30 * 24 * 60 * 60,
        // DCR is the fallback for clients without CIMD (Cursor). CIMD is primary.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
        // One connection maps to one organization: the user's active org at consent.
        postLogin: {
          page: "/consent",
          shouldRedirect: () => false,
          consentReferenceId: ({ session }) => {
            const orgId = session.activeOrganizationId as string | null | undefined;
            if (!orgId) throw new APIError("FORBIDDEN", { message: "No active organization" });
            return orgId;
          },
        },
        customAccessTokenClaims: ({ referenceId, scopes }) =>
          referenceId && scopes.includes(LIBRARIES_READ_SCOPE) ? { org: referenceId } : {},
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
      ...(nextjs ? [nextCookies()] : []),
    ],
  });

  return auth;
}

export type Auth = ReturnType<typeof createAuth>;

let shared: Auth | undefined;

export function getAuth(): Auth {
  shared ??= createAuth();
  return shared;
}
