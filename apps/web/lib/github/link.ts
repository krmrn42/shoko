import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import {
  authorizeUrl,
  exchangeCode,
  GithubUserClient,
  GithubUserFlowError,
  pkceChallenge,
  randomToken,
  revokeUserToken,
  sha256Hex,
  type UserRepository,
} from "@shoko/connectors";
import { schema } from "@shoko/db";
import { audit } from "../dashboard/audit";
import { ActionError, ValidationError, type DashboardContext } from "../dashboard/context";
import { insertLibrary, librarySettings } from "../dashboard/libraries";
import { requireManage, requireVerifiedEmail } from "../dashboard/roles";

/**
 * D24: linking a GitHub App installation to a Shoko organization, and adding a library from
 * it. The security argument, in order:
 *
 * 1. Only an owner or admin with a verified address starts a flow (`library.manage`).
 * 2. The flow sends them to GitHub's user authorization with PKCE (S256) and a random
 *    `state`. Only its SHA-256 is stored, bound to their user, organization and session,
 *    for 10 minutes, usable once.
 * 3. The callback refuses an unknown, used, expired or foreign `state` before talking to
 *    GitHub, exchanges the code with the verifier, and asks GitHub, as that person, which
 *    installations of the app they can access (`GET /user/installations`) and which
 *    repositories of each they can see (`GET /user/installations/{id}/repositories`).
 *    That list is the proof. The `installation_id` GitHub appends to the setup URL is
 *    attacker-controllable, so it is only a hint for preselecting a choice.
 * 4. The user token is revoked and never stored; the list is kept for 30 minutes.
 * 5. A library can be added only for an installation and repository in that list, by the
 *    same person in the same session and organization. The installation is linked to the
 *    organization (`github_installations`) in the same transaction, and the library's
 *    composite foreign key requires that link.
 */

const STATE_TTL_MS = 10 * 60_000;
const RESULT_TTL_MS = 30 * 60_000;

const F = schema.githubLinkFlows;
const G = schema.githubInstallations;

export interface LinkedInstallation {
  id: number;
  account: { login: string; type: string };
  repositorySelection: "all" | "selected";
  suspended: boolean;
  repositories: UserRepository[];
  truncated: boolean;
}

export interface FlowResult {
  githubLogin: string;
  githubUserId: number;
  installations: LinkedInstallation[];
}

/** Fixed messages for the flow's failures; routes pass only the code in a redirect. */
export const GITHUB_LINK_MESSAGES = {
  not_configured:
    "This Shoko server is not set up for the GitHub App yet, so GitHub repositories other than public ones cannot be added.",
  start_again: "That GitHub authorization is not valid any more. Start again.",
  denied: "GitHub authorization was cancelled. Nothing was linked.",
  exchange_failed: "GitHub did not confirm the authorization (it may have expired). Start again.",
  user_token_refused: "GitHub did not accept the authorization. Start again.",
  not_your_installation: "Your GitHub account cannot see that installation.",
  unavailable: "GitHub could not be reached. Try again in a minute.",
  requested:
    "GitHub sent your request to install the Shoko GitHub App to an owner of that GitHub organization. Once they approve it, use Choose from installed.",
  forbidden: "Only owners and admins can add libraries.",
  verify_email: "Verify your email address first: open the link we sent you.",
} as const;
export type GithubLinkErrorCode = keyof typeof GITHUB_LINK_MESSAGES;

export class GithubLinkError extends ActionError {
  constructor(readonly code: GithubLinkErrorCode) {
    super(GITHUB_LINK_MESSAGES[code]);
    this.name = "GithubLinkError";
  }
}

export function callbackUrl(ctx: DashboardContext): string {
  return `${ctx.config.web.publicUrl}/api/github/callback`;
}

function userApp(ctx: DashboardContext) {
  const app = ctx.config.githubApp.user;
  if (!app) throw new GithubLinkError("not_configured");
  return app;
}

async function sessionIdOf(ctx: DashboardContext): Promise<string> {
  if (ctx.actor.sessionId) return ctx.actor.sessionId;
  const session = await ctx.auth.api.getSession({ headers: ctx.headers });
  if (!session || session.user.id !== ctx.actor.userId) {
    throw new GithubLinkError("start_again");
  }
  return session.session.id;
}

/**
 * Start a user authorization: returns the GitHub URL to send the browser to. `hint` is the
 * setup redirect's `installation_id` (untrusted; display only).
 */
export async function startGithubLink(
  ctx: DashboardContext,
  options: { installationHint?: number | null; now?: Date } = {},
): Promise<string> {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  const app = userApp(ctx);
  const sessionId = await sessionIdOf(ctx);
  const now = options.now ?? new Date();
  // Expired flows go here and in the worker's tick (the privacy page promises it).
  await ctx.db.delete(F).where(lt(F.expiresAt, now));
  const state = randomToken();
  const verifier = randomToken();
  await ctx.db.insert(F).values({
    organizationId: ctx.actor.organizationId,
    userId: ctx.actor.userId,
    sessionId,
    stateHash: sha256Hex(state),
    codeVerifier: verifier,
    installationHint:
      options.installationHint && Number.isSafeInteger(options.installationHint)
        ? options.installationHint
        : null,
    expiresAt: new Date(now.getTime() + STATE_TTL_MS),
  });
  return authorizeUrl({
    clientId: app.clientId,
    redirectUri: callbackUrl(ctx),
    state,
    codeChallenge: pkceChallenge(verifier),
  });
}

/**
 * The callback: check `state`, exchange the code, record what the person's GitHub user can
 * see, revoke the token. Returns the flow id the repository picker reads.
 */
export async function completeGithubLink(
  ctx: DashboardContext,
  input: { code: string; state: string; now?: Date },
): Promise<string> {
  await requireManage(ctx, "library.manage");
  const app = userApp(ctx);
  const sessionId = await sessionIdOf(ctx);
  const now = input.now ?? new Date();
  if (!input.state || !input.code || input.state.length > 200 || input.code.length > 200) {
    throw new GithubLinkError("start_again");
  }
  // Single use: the state is consumed whether or not the rest succeeds, so a replayed
  // callback (or a second tab) always fails.
  const [flow] = await ctx.db
    .update(F)
    .set({ usedAt: now })
    .where(
      and(
        eq(F.stateHash, sha256Hex(input.state)),
        isNull(F.usedAt),
        gt(F.expiresAt, now),
        eq(F.userId, ctx.actor.userId),
        eq(F.organizationId, ctx.actor.organizationId),
        eq(F.sessionId, sessionId),
      ),
    )
    .returning();
  if (!flow?.codeVerifier) throw new GithubLinkError("start_again");

  let token: string;
  try {
    token = await exchangeCode(
      app,
      { code: input.code, redirectUri: callbackUrl(ctx), codeVerifier: flow.codeVerifier },
      ctx.githubHttp,
    );
  } catch (error) {
    await ctx.db.update(F).set({ codeVerifier: null }).where(eq(F.id, flow.id));
    if (error instanceof GithubUserFlowError) throw new GithubLinkError(error.reason);
    throw error;
  }
  try {
    const github = new GithubUserClient(token, ctx.githubHttp);
    const me = await github.user();
    const installations: LinkedInstallation[] = [];
    for (const installation of await github.installations()) {
      // One installation the person cannot list (SAML SSO not authorized, access just
      // removed) is left without repositories instead of failing the whole callback.
      const { repositories, truncated } = installation.suspended
        ? { repositories: [], truncated: false }
        : await github.repositories(installation.id).catch((error: unknown) => {
            if (error instanceof GithubUserFlowError && error.reason === "not_your_installation") {
              return { repositories: [], truncated: false };
            }
            throw error;
          });
      installations.push({
        id: installation.id,
        account: { login: installation.account.login, type: installation.account.type },
        repositorySelection: installation.repositorySelection,
        suspended: installation.suspended,
        repositories,
        truncated,
      });
    }
    const result: FlowResult = { githubLogin: me.login, githubUserId: me.id, installations };
    await ctx.db
      .update(F)
      .set({
        codeVerifier: null,
        githubLogin: me.login,
        result: result as unknown as Record<string, unknown>,
        expiresAt: new Date(now.getTime() + RESULT_TTL_MS),
      })
      .where(eq(F.id, flow.id));
    return flow.id;
  } catch (error) {
    await ctx.db.update(F).set({ codeVerifier: null }).where(eq(F.id, flow.id));
    if (error instanceof GithubUserFlowError) throw new GithubLinkError(error.reason);
    throw error;
  } finally {
    // Requirement: the user token is discarded after the flow. Revoked at GitHub too
    // (best effort; it would expire after 8 hours).
    await revokeUserToken(app, token, ctx.githubHttp);
  }
}

/**
 * What the person's GitHub user could see, for the repository picker; null when the flow
 * is not theirs (user, organization, session), not finished, or expired.
 */
export async function githubChoices(
  ctx: DashboardContext,
  flowId: string,
  now = new Date(),
): Promise<(FlowResult & { installationHint: number | null }) | null> {
  if (!/^[0-9a-f-]{36}$/.test(flowId)) return null;
  const sessionId = await sessionIdOf(ctx);
  const [flow] = await ctx.db
    .select()
    .from(F)
    .where(
      and(
        eq(F.id, flowId),
        eq(F.userId, ctx.actor.userId),
        eq(F.organizationId, ctx.actor.organizationId),
        eq(F.sessionId, sessionId),
        gt(F.expiresAt, now),
        sql`${F.result} is not null`,
      ),
    )
    .limit(1);
  if (!flow?.result) return null;
  return { ...(flow.result as unknown as FlowResult), installationHint: flow.installationHint };
}

/** Git's ref-name rules (git check-ref-format), enough to refuse nonsense before syncing. */
const REF = /^(?!\/|.*(?:\/\/|\.\.|@\{|\/$|\.lock$|\.$))[^\s~^:?*[\\]{1,255}$/;
const hasControl = (value: string) =>
  [...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

export interface CreateGithubLibraryInput {
  flowId: string;
  installationId: string;
  repositoryId: string;
  ref?: string;
  name?: string;
  syncFrequency?: string;
  groupIds?: string[];
  everyone?: boolean;
}

/**
 * Add a library for a repository the person proved they can see through an installation
 * (D24). Links the installation to the organization in the same transaction.
 */
export async function createGithubLibrary(
  ctx: DashboardContext,
  input: CreateGithubLibraryInput,
  now = new Date(),
) {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  const choices = await githubChoices(ctx, input.flowId, now);
  if (!choices) throw new GithubLinkError("start_again");
  const installation = choices.installations.find((i) => String(i.id) === input.installationId);
  if (!installation) {
    throw new ValidationError({
      installationId: "Your GitHub account cannot see that installation. Choose one from the list.",
    });
  }
  if (installation.suspended) {
    throw new ValidationError({
      installationId: `The installation on ${installation.account.login} is suspended. Unsuspend it in GitHub first.`,
    });
  }
  const repository = installation.repositories.find((r) => String(r.id) === input.repositoryId);
  if (!repository) {
    throw new ValidationError({
      repositoryId: "Your GitHub account cannot see that repository in this installation.",
    });
  }
  const ref = (input.ref ?? "").trim();
  if (ref && (!REF.test(ref) || hasControl(ref)))
    throw new ValidationError({ ref: "That is not a branch name." });

  const name = (input.name ?? "").trim() || repository.fullName.split("/")[1]!;
  if (name.length > 80) throw new ValidationError({ name: "Use 80 characters or fewer." });
  const settings = await librarySettings(ctx, input);

  const orgId = ctx.actor.organizationId;
  return insertLibrary(ctx, {
    name,
    sourceType: "github",
    sourceConfig: {
      installationId: installation.id,
      repositoryId: repository.id,
      repo: repository.fullName,
      ...(ref ? { ref } : {}),
    },
    credential: null,
    ...settings,
    github: {
      installationId: installation.id,
      repositoryId: repository.id,
      link: async (tx) => {
        // One link per organization and installation (unique), race-free: insert, or
        // refresh the existing link with this new proof.
        const inserted = await tx
          .insert(G)
          .values({
            organizationId: orgId,
            installationId: installation.id,
            accountLogin: installation.account.login,
            accountType: installation.account.type,
            linkedByUserId: ctx.actor.userId,
            linkedByGithubLogin: choices.githubLogin,
            linkedAt: now,
            verifiedAt: now,
          })
          .onConflictDoNothing({ target: [G.installationId, G.organizationId] })
          .returning({ id: G.id });
        if (inserted.length === 0) {
          await tx
            .update(G)
            .set({
              accountLogin: installation.account.login,
              linkedByGithubLogin: choices.githubLogin,
              verifiedAt: now,
              removedAt: null,
              suspendedAt: null,
            })
            .where(and(eq(G.organizationId, orgId), eq(G.installationId, installation.id)));
          return;
        }
        await audit(
          tx,
          ctx.actor,
          "github.installation_link",
          { type: "github_installation", id: String(installation.id) },
          { account: installation.account.login, githubLogin: choices.githubLogin },
        );
      },
    },
  });
}

/** The GitHub installation behind a library, for its page (D24). */
export async function libraryInstallation(ctx: DashboardContext, installationId: number) {
  const [row] = await ctx.db
    .select({
      accountLogin: G.accountLogin,
      accountType: G.accountType,
      linkedAt: G.linkedAt,
      linkedByGithubLogin: G.linkedByGithubLogin,
      linkedByName: schema.users.name,
      linkedByStillMember: sql<boolean>`exists (select 1 from ${schema.members} m where m.user_id = ${G.linkedByUserId} and m.organization_id = ${G.organizationId})`,
      suspendedAt: G.suspendedAt,
      removedAt: G.removedAt,
    })
    .from(G)
    .leftJoin(schema.users, eq(schema.users.id, G.linkedByUserId))
    .where(
      and(eq(G.organizationId, ctx.actor.organizationId), eq(G.installationId, installationId)),
    )
    .limit(1);
  return row ?? null;
}
