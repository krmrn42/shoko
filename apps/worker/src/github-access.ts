import { and, eq } from "drizzle-orm";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import { ConnectorError, GithubAppClient, libraryAccess, type HttpDeps } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";

type Library = typeof schema.libraries.$inferSelect;

/**
 * The error of a GitHub library that has no installation: one added by public URL or with
 * a pasted token before the Shoko GitHub App became the only way (D25). Migration 0014
 * writes the same text on those rows.
 */
export const LEGACY_GITHUB_LIBRARY =
  "This library was added before GitHub repositories went through the Shoko GitHub App, so Shoko no longer syncs it. What was indexed stays searchable. To sync it again, delete this library and add the repository from Add library, GitHub.";

/** What a slice reads a library with: the credential and the settings its connector sees. */
export interface LibraryAccessResult {
  credential: string | null;
  config: Record<string, unknown>;
}

/**
 * Credentials of GitHub libraries (D24, D25), resolved at the start of every sync slice:
 * the installation must be linked to the library's organization (`github_installations`),
 * exist on GitHub, belong to this app, not be suspended, and still cover the repository;
 * then a token for that one repository, `contents: read` and `metadata: read`, lives for
 * this slice only. Uninstalled, suspended or removed: the slice fails with a message the
 * dashboard shows, the link row records it, and nothing falls back to any other
 * credential. There is no other way to read GitHub: a library without an installation
 * (added by public URL or with a pasted token before D25, migration 0014) fails with a
 * message to add the repository through the app.
 *
 * Returns null for every other source (the engine decrypts its stored token).
 */
export function createGithubAccess(deps: {
  db: Database;
  logger: Logger;
  app: GithubAppClient | null;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const { db } = deps;
  const G = schema.githubInstallations;

  return async function resolveAccess(library: Library): Promise<LibraryAccessResult | null> {
    if (library.sourceType !== "github") return null;

    const installationId = library.githubInstallationId;
    const repositoryId = library.githubRepositoryId;
    if (installationId === null || repositoryId === null) {
      throw new ConnectorError(
        "config",
        LEGACY_GITHUB_LIBRARY,
        { detail: "github library without installation" },
      );
    }
    if (!deps.app) {
      throw new ConnectorError(
        "unavailable",
        "This Shoko server is not connected to its GitHub App right now, so the library was not synced. Shoko will try again on the next sync.",
        { detail: "GITHUB_APP_PRIVATE_KEY or GITHUB_APP_CLIENT_ID not configured" },
      );
    }
    const where = and(
      eq(G.organizationId, library.organizationId),
      eq(G.installationId, installationId),
    );
    const [link] = await db.select().from(G).where(where).limit(1);
    if (!link) {
      // The composite foreign key makes this unreachable; refuse rather than trust config.
      throw new ConnectorError(
        "config",
        "This library's GitHub installation is not linked to this organization. Add the repository again through the Shoko GitHub App.",
        { detail: "no github_installations row" },
      );
    }
    const repo = typeof library.sourceConfig.repo === "string" ? library.sourceConfig.repo : "";
    try {
      const access = await libraryAccess(deps.app, { installationId, repositoryId, repo });
      if (
        link.suspendedAt ||
        link.removedAt ||
        link.accountLogin !== access.installation.account?.login
      ) {
        await db
          .update(G)
          .set({
            suspendedAt: null,
            removedAt: null,
            ...(access.installation.account
              ? { accountLogin: access.installation.account.login }
              : {}),
          })
          .where(where);
      }
      return { credential: access.token, config: { ...library.sourceConfig, repo: access.repo } };
    } catch (error) {
      if (error instanceof ConnectorError) {
        const at = new Date(now());
        if (error.detail === "installation_not_found" && !link.removedAt) {
          await db.update(G).set({ removedAt: at }).where(where);
        } else if (error.detail === "installation_suspended" && !link.suspendedAt) {
          await db.update(G).set({ suspendedAt: at }).where(where);
        }
        deps.logger.warn("github installation check refused the sync", {
          libraryId: library.id,
          installationId,
          reason: error.detail ?? error.kind,
        });
      }
      throw error;
    }
  };
}

/** The worker's GitHub App client from configuration; null when the app is not configured. */
export function githubAppFromConfig(config: Config, http: HttpDeps = {}): GithubAppClient | null {
  const settings = config.githubApp.app;
  if (!settings) return null;
  return new GithubAppClient({
    ...http,
    credentials: {
      clientId: settings.clientId,
      appId: settings.appId,
      get privateKey() {
        return settings.privateKey;
      },
    },
  });
}
