import { createConfluenceConnector } from "./confluence";
import { createFakeConnector } from "./connections/fake";
import { createGithubConnector } from "./github";
import type { HttpDeps } from "./http";
import type { Connector, SourceType } from "./index";
import { createJiraConnector } from "./jira";
import { createLinearConnector } from "./linear";
import { createNotionConnector } from "./notion";

export type ConnectorOptions = HttpDeps;

/**
 * A fresh connector for one sync slice or one validation. Connectors keep small caches
 * (Notion titles, Confluence space keys) and a request pacer per instance, so do not share
 * an instance across libraries.
 */
export function createConnector(type: SourceType, options: ConnectorOptions = {}): Connector {
  const http = options;
  switch (type) {
    case "github":
      return createGithubConnector(http);
    case "linear":
      return createLinearConnector(http);
    case "notion":
      return createNotionConnector(http);
    case "jira":
      return createJiraConnector(http);
    case "confluence":
      return createConfluenceConnector(http);
    case "fake":
      return createFakeConnector(http);
  }
}
