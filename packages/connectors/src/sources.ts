/**
 * What each source needs from the person connecting it (D4). The dashboard renders its
 * "add library" form from this; each connector reads the same keys from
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
   * D24: the source is connected through the Shoko GitHub App (install or choose an
   * installation, then pick a repository) instead of this form's fields.
   */
  connect?: "github_app";
}

export const SOURCES: SourceDefinition[] = [
  {
    type: "github_public",
    label: "Public GitHub repository",
    summary: "Any public repository. Nothing to authorize.",
    fields: [
      {
        key: "repo",
        label: "Repository",
        placeholder: "owner/name or a github.com URL",
        required: true,
        kind: "text",
      },
      { key: "ref", label: "Branch", placeholder: "default branch", required: false, kind: "text" },
    ],
    credential: null,
  },
  {
    type: "github",
    label: "GitHub through the Shoko app",
    summary: "Private and organization repositories. Install the Shoko GitHub App; no token.",
    // Repository and branch come from the installation (D24): `installationId`,
    // `repositoryId`, `repo` (owner/name when added) and optional `ref`.
    fields: [],
    credential: null,
    connect: "github_app",
  },
  {
    type: "linear",
    label: "Linear",
    summary: "Issues, projects and documents.",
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
