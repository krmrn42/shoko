import { ConnectorError } from "./errors";

/**
 * How far before `DeltaSince.lastSyncStartedAt` a time-based delta starts: covers clock skew
 * between the worker and the source, minute-granular filters (JQL, CQL) and search indexes
 * that lag a few minutes behind edits (Notion, Confluence, Jira).
 */
export const DELTA_OVERLAP_MS = 10 * 60_000;

/**
 * A title as one path segment: no slashes or control characters, whitespace collapsed,
 * at most 100 characters. Glob metacharacters are kept out so agents can glob on paths.
 */
export function pathSegment(title: string | null | undefined, fallback = "Untitled"): string {
  const cleaned = (title ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[/\\]/g, "-")
    .replace(/[*?[\]{}]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 100)
    .trim();
  return cleaned || fallback;
}

/** `list` fields arrive as string[] from the dashboard; accept a comma-separated string too. */
export function listSetting(config: Record<string, unknown>, key: string): string[] {
  const value = config[key];
  const items = Array.isArray(value)
    ? value.map(String)
    : typeof value === "string"
      ? value.split(",")
      : [];
  return [...new Set(items.map((s) => s.trim()).filter(Boolean))];
}

export function stringSetting(config: Record<string, unknown>, key: string): string | undefined {
  const value = config[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Upper-case keys (Jira projects, Confluence spaces, Linear teams), validated. */
export function keyList(config: Record<string, unknown>, key: string, what: string): string[] {
  const keys = listSetting(config, key).map((k) => k.toUpperCase());
  const bad = keys.find((k) => !/^[A-Z0-9_~-]{1,255}$/.test(k));
  if (bad) {
    throw new ConnectorError(
      "config",
      `"${bad.slice(0, 40)}" is not a valid ${what} key. Use keys like ENG, separated by commas.`,
    );
  }
  return keys;
}

export function requireCredential(credential: string | null, what: string): string {
  const token = credential?.trim();
  if (!token) throw new ConnectorError("auth", `The ${what} is missing. Paste it again.`);
  return token;
}

/** A small "key: value" header placed above the body of tickets and pages. */
export function metadataHeader(
  title: string,
  fields: Array<[string, string | number | null | undefined | string[]]>,
): string {
  const lines = [`# ${title}`, ""];
  for (const [k, v] of fields) {
    if (v === null || v === undefined) continue;
    const text = Array.isArray(v) ? v.join(", ") : String(v);
    if (text) lines.push(`- ${k}: ${text}`);
  }
  return lines.join("\n");
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
