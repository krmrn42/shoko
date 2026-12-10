/**
 * What each source needs from the person connecting it (D4, D25). The dashboard renders
 * its connector gallery and, for the sources that still take a pasted token, their form
 * from this; each connector reads the same keys from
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
   * repositories). `authorization`: through its provider's connection flow when this server
   * has a client for that provider (`connectionProviders`); until then by this form, so a
   * source keeps working while its provider is switched off (Linear, issue #35).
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
    summary: "Issues, projects and documents.",
    // Issue #35: with a Linear client configured, a library is one team picked through the
    // connection (`teamId`, `team`, `teamKey`) and this form is not offered. Without one
    // (production until Linear is switched on), the pasted key below, as before.
    fields: [
      {
        key: "teamKeys",
        label: "Teams",
        placeholder: "ENG, OPS (empty for all)",
        required: false,
        kind: "list",
      },
    ],
    credential: {
      label: "Personal API key",
      help: "Linear → Settings → Security & access → Personal API keys.",
      placeholder: "lin_api_…",
    },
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
