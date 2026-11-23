import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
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
import { insertLibraries, librarySettings } from "../dashboard/libraries";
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
 *
 * D25: this is the only way a GitHub repository is added, public ones included, and the one
 * path from the person's view: the GitHub tile goes to GitHub's installation page (install
 * on a new account, or adjust the repositories of an installed one), GitHub's Setup URL
 * comes back to `/api/github/setup`, which starts the authorization above. GitHub does not
 * come back when the person changed nothing on an installed account, so the same
 * authorization can be started directly (`/api/github/authorize`, "Continue").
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
    "This Shoko server is not set up for the Shoko GitHub App yet, so GitHub repositories cannot be added.",
  start_again: "That GitHub authorization is not valid any more. Start again.",
  denied: "GitHub authorization was cancelled. Nothing was linked.",
  exchange_failed: "GitHub did not confirm the authorization (it may have expired). Start again.",
  user_token_refused: "GitHub did not accept the authorization. Start again.",
  not_your_installation: "Your GitHub account cannot see that installation.",
  unavailable: "GitHub could not be reached. Try again in a minute.",
  requested:
    "GitHub sent your request to install the Shoko GitHub App to an owner of that GitHub organization. Once they approve it, choose GitHub here again.",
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

/** Most repositories one submission may add (the page lists at most 1,000 per installation). */
export const MAX_REPOSITORIES_PER_SUBMISSION = 100;

export interface CreateGithubLibrariesInput {
  flowId: string;
  /** The ticked repositories: GitHub's numeric ids, as the checklist posted them. */
  repositories: Array<{ installationId: string; repositoryId: string }>;
  syncFrequency?: string;
}

/**
 * Add one library per ticked repository (D24, D25). Each must be in what the person's own
 * GitHub authorization listed for this session; each installation used is linked to the
 * organization in the same transaction. The name is `owner/repo`, the branch is the
 * repository's default branch (no `ref` is stored: every full sync reads the default
 * branch again), and the library is granted to Everyone. All or nothing: a selection that
 * does not fit the plan, holds a repository that is already added, or a name that is
 * taken adds no library.
 */
export async function createGithubLibraries(
  ctx: DashboardContext,
  input: CreateGithubLibrariesInput,
  now = new Date(),
) {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  const choices = await githubChoices(ctx, input.flowId, now);
  if (!choices) throw new GithubLinkError("start_again");
  const wanted = [
    ...new Map(
      input.repositories.map((r) => [`${r.installationId}:${r.repositoryId}`, r]),
    ).values(),
  ];
  if (wanted.length === 0) {
    throw new ValidationError({ repositories: "Tick at least one repository." });
  }
  if (wanted.length > MAX_REPOSITORIES_PER_SUBMISSION) {
    throw new ValidationError({
      repositories: `Add up to ${MAX_REPOSITORIES_PER_SUBMISSION} repositories at a time. You selected ${wanted.length}.`,
    });
  }

  const picked = wanted.map((choice) => {
    const installation = choices.installations.find((i) => String(i.id) === choice.installationId);
    if (!installation) {
      throw new ValidationError({
        repositories:
          "Your GitHub account cannot see one of those installations. Nothing was added.",
      });
    }
    if (installation.suspended) {
      throw new ValidationError({
        repositories: `The installation on ${installation.account.login} is suspended. Unsuspend it in GitHub first. Nothing was added.`,
      });
    }
    const repository = installation.repositories.find((r) => String(r.id) === choice.repositoryId);
    if (!repository) {
      throw new ValidationError({
        repositories:
          "Your GitHub account cannot see one of those repositories in its installation. Nothing was added.",
      });
    }
    return { installation, repository };
  });
  const settings = await librarySettings(ctx, {
    syncFrequency: input.syncFrequency,
    // D25: no "Who can read it" at creation. Everyone in the organization, the default the
    // form had; grants are edited on the library's page.
    everyone: true,
  });

  const orgId = ctx.actor.organizationId;
  const installations = [
    ...new Map(picked.map((p) => [p.installation.id, p.installation])).values(),
  ];
  return insertLibraries(ctx, {
    ...settings,
    libraries: picked.map(({ installation, repository }) => ({
      name: repository.fullName,
      sourceType: "github" as const,
      sourceConfig: {
        installationId: installation.id,
        repositoryId: repository.id,
        repo: repository.fullName,
      },
      credential: null,
      github: { installationId: installation.id, repositoryId: repository.id },
    })),
    prepare: async (tx) => {
      // One library per repository and organization. Under the plan lock, so two
      // submissions cannot both add it.
      const existing = await tx
        .select({ repositoryId: schema.libraries.githubRepositoryId, name: schema.libraries.name })
        .from(schema.libraries)
        .where(
          and(
            eq(schema.libraries.organizationId, orgId),
            inArray(
              schema.libraries.githubRepositoryId,
              picked.map((p) => p.repository.id),
            ),
          ),
        );
      if (existing.length > 0) {
        throw new ValidationError({
          repositories: `Already added: ${existing.map((e) => e.name).join(", ")}. Reload the page and try again. Nothing was added.`,
        });
      }
      for (const installation of installations) {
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
          continue;
        }
        await audit(
          tx,
          ctx.actor,
          "github.installation_link",
          { type: "github_installation", id: String(installation.id) },
          { account: installation.account.login, githubLogin: choices.githubLogin },
        );
      }
    },
  });
}

/**
 * The repositories of this organization's GitHub libraries, by GitHub's repository id, for
 * the checklist's "Added" marks. A library being deleted still holds its name, so it
 * counts until the worker has removed it.
 */
export async function addedRepositories(ctx: DashboardContext) {
  await requireManage(ctx, "library.manage");
  const rows = await ctx.db
    .select({
      repositoryId: schema.libraries.githubRepositoryId,
      libraryId: schema.libraries.id,
      deleting: sql<boolean>`${schema.libraries.deletionRequestedAt} is not null`,
    })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.organizationId, ctx.actor.organizationId),
        sql`${schema.libraries.githubRepositoryId} is not null`,
      ),
    );
  return new Map(
    rows.map((r) => [String(r.repositoryId), { libraryId: r.libraryId, deleting: r.deleting }]),
  );
}

/** The GitHub accounts linked to this organization (D25: one connection each). */
export async function linkedAccounts(ctx: DashboardContext) {
  await requireManage(ctx, "library.manage");
  return ctx.db
    .select({ accountLogin: G.accountLogin, suspendedAt: G.suspendedAt, removedAt: G.removedAt })
    .from(G)
    .where(eq(G.organizationId, ctx.actor.organizationId))
    .orderBy(sql`lower(${G.accountLogin})`);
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
