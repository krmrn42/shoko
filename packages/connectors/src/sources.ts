/**
 * What each source needs from the person connecting it (D4, D25). The dashboard renders
 * its connector gallery and, for the sources that still take a pasted token (Notion, Jira,
 * Confluence until issues #32 to #34), their form from this; each connector reads the same keys from
 * `libraries.source_config` and the decrypted credential. Phase 3: owned jointly — the
 * connector agent may refine help text, but keys and types are a contract with the dashboard.
 */
import type { SourceType } from "./index";

export interface SourceField {
  /** Key in `libraries.source_config`. */
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  required: boolean;
  /** `list` is a comma-separated input stored as string[]. */
  kind: "text" | "url" | "email" | "list";
}

export interface SourceDefinition {
  type: SourceType;
  label: string;
  /** One line shown under the label. */
  summary: string;
  fields: SourceField[];
  /** Null when the source needs no secret. Stored encrypted (D15), never in source_config. */
  credential: { label: string; help: string; placeholder?: string } | null;
  /**
   * D24, D25: how the source is connected instead of this form's fields. `github_app`:
   * through the Shoko GitHub App (install it or adjust an installation on GitHub, then tick
   * repositories). `authorization`: only through its provider's connection flow
   * (`connectionProviders`); without that provider configured the source cannot be added.
   */
  connect?: "github_app" | "authorization";
}

export const SOURCES: SourceDefinition[] = [
  {
    type: "github",
    label: "GitHub",
    summary: "Repositories, through the Shoko GitHub App.",
    // The repository comes from the installation (D24, D25): `installationId`,
    // `repositoryId` and `repo` (owner/name when added). The branch is the repository's
    // default branch; libraries added before D25 may carry a `ref`.
    fields: [],
    credential: null,
    connect: "github_app",
  },
  {
    type: "linear",
    label: "Linear",
    summary: "Issues, projects and documents, one team per library.",
    // D25, issue #35: the team comes from the connection's picker (`teamId`, `team`,
    // `teamKey`); nothing is typed and no key is pasted.
    fields: [],
    credential: null,
    connect: "authorization",
  },
  {
    type: "notion",
    label: "Notion",
    summary: "Pages and databases shared with your integration.",
    fields: [],
    credential: {
      label: "Internal integration secret",
      help: "Create an internal integration, then share the pages you want indexed with it.",
      placeholder: "ntn_…",
    },
  },
  {
    type: "jira",
    label: "Jira",
    summary: "Issues and comments from Jira Cloud.",
    fields: [
      {
        key: "siteUrl",
        label: "Site",
        placeholder: "https://your-team.atlassian.net",
        required: true,
        kind: "url",
      },
      { key: "email", label: "Account email", required: true, kind: "email" },
      {
        key: "projectKeys",
        label: "Projects",
        placeholder: "ENG, OPS (empty for all)",
        required: false,
        kind: "list",
      },
    ],
    credential: { label: "Atlassian API token", help: "id.atlassian.com → Security → API tokens." },
  },
  {
    type: "confluence",
    label: "Confluence",
    summary: "Pages from Confluence Cloud.",
    fields: [
      {
        key: "siteUrl",
        label: "Site",
        placeholder: "https://your-team.atlassian.net",
        required: true,
        kind: "url",
      },
      { key: "email", label: "Account email", required: true, kind: "email" },
      {
        key: "spaceKeys",
        label: "Spaces",
        placeholder: "DOCS, ENG (empty for all)",
        required: false,
        kind: "list",
      },
    ],
    credential: { label: "Atlassian API token", help: "id.atlassian.com → Security → API tokens." },
  },
];

/**
 * The error of a library of a source that is connected only by authorization but has no
 * connection: one added with a pasted key before its connector moved to authorization
 * (Linear, issue #35, migration 0026). The migration writes the same text; every later sync
 * fails with it without a request to the source.
 */
export function pastedKeyLibraryMessage(label: string): string {
  return `This library was added with a pasted ${label} API key, which Shoko no longer uses: ${label} is now connected by authorization, so Shoko stopped syncing this library and deleted the key. What was indexed stays searchable. To sync it again, connect ${label} from Add library, tick the team, then delete this library. The key itself still works at ${label} until you revoke it there.`;
}
