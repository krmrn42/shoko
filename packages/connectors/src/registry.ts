import { createConfluenceConnector } from "./confluence";
import { createGithubConnector } from "./github";
import type { HttpDeps } from "./http";
import type { Connector, SourceType } from "./index";
import { createJiraConnector } from "./jira";
import { createLinearConnector } from "./linear";
import { createNotionConnector } from "./notion";

export interface ConnectorOptions extends HttpDeps {
  /** Shoko-owned token for public GitHub repositories (`GITHUB_TOKEN`), or null. */
  githubToken?: string | null;
}

/**
 * A fresh connector for one sync slice or one validation. Connectors keep small caches
 * (Notion titles, Confluence space keys) and a request pacer per instance, so do not share
 * an instance across libraries.
 */
export function createConnector(type: SourceType, options: ConnectorOptions = {}): Connector {
  const { githubToken, ...http } = options;
  switch (type) {
    case "github_public":
      return createGithubConnector("github_public", { ...http, publicToken: githubToken ?? null });
    case "github":
      return createGithubConnector("github", http);
    case "linear":
      return createLinearConnector(http);
    case "notion":
      return createNotionConnector(http);
    case "jira":
      return createJiraConnector(http);
    case "confluence":
      return createConfluenceConnector(http);
  }
}
