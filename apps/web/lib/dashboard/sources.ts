import { SOURCES, type SourceDefinition, type SourceType } from "@shoko/connectors";
import { ValidationError } from "./context";

/**
 * Turns the form of a source that takes a pasted token into `libraries.source_config` and a credential, using the
 * field definitions in @shoko/connectors (`SOURCES`). Keys are the contract with the
 * connectors; nothing here invents a key.
 */

export function sourceDefinition(type: string): SourceDefinition | null {
  return SOURCES.find((s) => s.type === type) ?? null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_CREDENTIAL = 4096;

export interface ParsedSource {
  type: SourceType;
  sourceConfig: Record<string, unknown>;
  credential: string | null;
  suggestedName: string;
}

export function parseSourceForm(
  type: string,
  values: Record<string, string | undefined>,
  credentialInput: string | undefined,
): ParsedSource {
  const def = sourceDefinition(type);
  if (!def) throw new ValidationError({ sourceType: "Choose a source." });

  const errors: Record<string, string> = {};
  const config: Record<string, unknown> = {};

  for (const field of def.fields) {
    const raw = (values[field.key] ?? "").trim();
    if (!raw) {
      if (field.required) errors[field.key] = `Enter the ${field.label.toLowerCase()}.`;
      continue;
    }
    if (raw.length > 500) {
      errors[field.key] = "That is too long.";
      continue;
    }
    switch (field.kind) {
      case "list": {
        const items = raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (items.some((s) => !/^[A-Za-z0-9_.~-]+$/.test(s))) {
          errors[field.key] = "Use letters and numbers, separated by commas.";
        } else if (items.length > 0) config[field.key] = items;
        break;
      }
      case "url": {
        const url = URL.canParse(raw) ? new URL(raw) : null;
        if (!url || url.protocol !== "https:") {
          errors[field.key] = "Enter a full https:// address.";
        } else config[field.key] = `${url.protocol}//${url.host}`;
        break;
      }
      case "email":
        if (!EMAIL.test(raw)) errors[field.key] = "Enter an email address.";
        else config[field.key] = raw;
        break;
      default:
        config[field.key] = raw;
    }
  }

  let credential: string | null = null;
  if (def.credential) {
    const token = (credentialInput ?? "").trim();
    if (!token) errors.credential = `Paste the ${def.credential.label.toLowerCase()}.`;
    else if (token.length > MAX_CREDENTIAL || /\s/.test(token)) {
      errors.credential = "That does not look like a token.";
    } else credential = token;
  }

  if (Object.keys(errors).length > 0) throw new ValidationError(errors);

  return {
    type: def.type,
    sourceConfig: config,
    credential,
    suggestedName: suggestName(def, config),
  };
}

function suggestName(def: SourceDefinition, config: Record<string, unknown>): string {
  if (typeof config.siteUrl === "string") {
    const host = new URL(config.siteUrl).host.split(".")[0];
    return `${def.label} ${host}`;
  }
  return def.label;
}

/** Non-secret, human-readable summary of a library's source settings. */
export function describeSourceConfig(
  type: string,
  config: Record<string, unknown>,
): Array<{ label: string; value: string }> {
  const def = sourceDefinition(type);
  if (!def) return [];
  if (def.connect === "github_app") {
    // D24, D25: set by the GitHub App flow, not by form fields. A `ref` exists only on
    // libraries added before D25.
    return [
      ...(typeof config.repo === "string" ? [{ label: "Repository", value: config.repo }] : []),
      { label: "Branch", value: typeof config.ref === "string" ? config.ref : "Default branch" },
    ];
  }
  if (def.connect === "authorization" && typeof config.team === "string") {
    // D25: set by the connection's picker. Linear (issue #35): the team, and its key. A
    // library added with a pasted key shows its form's fields, below.
    const team = typeof config.team === "string" ? config.team : null;
    const key = typeof config.teamKey === "string" ? config.teamKey : null;
    return team ? [{ label: "Team", value: key ? `${team} (${key})` : team }] : [];
  }
  return def.fields.flatMap((field) => {
    const value = config[field.key];
    if (value === undefined || value === null || value === "") return [];
    return [{ label: field.label, value: Array.isArray(value) ? value.join(", ") : String(value) }];
  });
}

export function sourceLabel(type: string): string {
  return sourceDefinition(type)?.label ?? sourceShortLabel(type);
}

/** Shorter labels for tables. */
export function sourceShortLabel(type: string): string {
  const short: Record<string, string> = {
    github: "GitHub",
    linear: "Linear",
    notion: "Notion",
    jira: "Jira",
    confluence: "Confluence",
    fake: "Fake provider",
  };
  return short[type] ?? type;
}
