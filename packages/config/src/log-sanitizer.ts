/**
 * What an error may say in a production log (security review I7). Error messages are not
 * written for logs: a failed Drizzle query carries its bound parameters, an HTTP client
 * error carries the response body (which can echo the embedded text, a glob, a regex or a
 * search query), and Better Auth and our own messages can carry email addresses and
 * invitation or verification links. The logger passes every error, and every string
 * `error` field, through here before writing it.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_WITH_PATH = /\b(https?:\/\/[^\s/"'<>]+)(\/[^\s"'<>]*)?/g;
/** Drizzle: `Failed query: <sql>\nparams: <values>`. */
const QUERY_PARAMS = /(\bparams:)[\s\S]*$/i;
/**
 * The same block, for logs that are otherwise left as they are (redaction off): only after
 * Drizzle's "Failed query:", so an ordinary message that happens to say "params:" keeps
 * its text. And Postgres's own account of the offending values, which arrives as the
 * `detail` of its error: `Key (email)=(a@b.c) already exists.`, `Failing row contains (…)`.
 */
const FAILED_QUERY_PARAMS = /(\bFailed query:[\s\S]*?\bparams:)[\s\S]*$/;
const PG_KEY_DETAIL =
  /(\bKey \([^)\n]*\)=)\([^\n]*\)( already exists| is not present in table| is still referenced)/g;
const PG_ROW_DETAIL = /(\bFailing row contains )\([^\n]*\)/g;

/**
 * D25, issue #30: credentials of the sources Shoko connects to. Three nets, because an
 * error message is not written for logs: an `Authorization` value; an OAuth parameter by
 * name (form or query `name=value` for all of them, JSON `"name":"value"` for the ones
 * that are always secret); and the token shapes of the providers Shoko talks to, wherever
 * they appear (GitHub `ghs_`/`ghu_`…, Notion `ntn_`/`secret_`, Linear `lin_…`, Shoko's own
 * `shk_`, the fake provider's `fko_`/`fkr_`/`fkc_`, and any JWT, which is what Atlassian
 * issues).
 *
 * Issue #338: GitHub's tokens come in two shapes. The classic one is the prefix and 36
 * alphanumerics. The stateless one, rolled out to installation tokens since 2026-04-27 and
 * next to user-to-server tokens, is the prefix, the app id, `_` and a JWT: about 520
 * characters with `_`, `-` and two dots. So a GitHub token runs on through `_`, `-` and any
 * dot that a token character follows (GitHub's own advice is `ghs_[A-Za-z0-9.\-_]{36,}`),
 * and a JWT is a JWT wherever it starts, also right after a word character. `token` is
 * GitHub's own `Authorization` scheme, so it is one only after `Authorization`, where
 * "the token expired" is not.
 *
 * No shape waits for a word boundary (review of PR #344, L1): a JSON-stringified value
 * puts `\n` or `\t` right before a token, and a URL `%20` or `%3D`, and each ends in a word
 * character. No identifier in our code or its dependencies has a shape glued to a letter.
 */
const AUTHORIZATION =
  /\b(Bearer|Basic|(?<=\bauthorization["']?\s*[:=]\s*["']?)token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const OAUTH_PARAMETER =
  /\b(access_token|refresh_token|id_token|client_secret|code_verifier|code|state|token|assertion)=[^&\s"'<>]+/gi;
/** `token` is the field GitHub's `POST /app/installations/{id}/access_tokens` answers with. */
const OAUTH_JSON_FIELD =
  /"(access_token|refresh_token|id_token|client_secret|code_verifier|token)"\s*:\s*"[^"]*"/gi;
const TOKEN_SHAPE =
  /gh[opsur]_(?:[A-Za-z0-9_-]|\.(?=[A-Za-z0-9_-])){20,}|github_pat_[A-Za-z0-9_]{20,}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,}|lin_(?:api|oauth)_[A-Za-z0-9]{20,}|shk_[A-Za-z0-9_-]{20,}|fk[ocr]_[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
/** Field names whose string value is a secret whatever it looks like. */
const SECRET_FIELD = /token|secret|password|authorization|verifier|credential/i;
const MAX_MESSAGE = 500;
const MAX_DEPTH = 3;

/**
 * The bound parameters of a failed query, removed. This one is not a production-only rule
 * (third review of issue #62, R1): a failed `insert into "users"` carries a person's name
 * and address, and a development or staging log is a log too. Every logger applies it to
 * every message and error, whatever its `redact` setting.
 */
export function stripQueryParams(text: string): string {
  return text
    .replace(FAILED_QUERY_PARAMS, "$1 [redacted]")
    .replace(PG_KEY_DETAIL, "$1([redacted])$2")
    .replace(PG_ROW_DETAIL, "$1([redacted])");
}

/**
 * Remove bound parameters, source credentials (see above), email addresses, and the path
 * and query of every URL.
 */
export function redactText(text: string): string {
  return text
    .replace(QUERY_PARAMS, "$1 [redacted]")
    .replace(AUTHORIZATION, "$1 [redacted]")
    .replace(OAUTH_JSON_FIELD, '"$1":"[redacted]"')
    .replace(OAUTH_PARAMETER, "$1=[redacted]")
    .replace(TOKEN_SHAPE, "[token]")
    .replace(EMAIL, "[email]")
    .replace(URL_WITH_PATH, (_m, origin: string, path?: string) =>
      path && path !== "/" ? `${origin}/[redacted]` : origin,
    )
    .slice(0, MAX_MESSAGE);
}

export interface SanitizedError {
  name: string;
  message: string;
  stack?: string;
  code?: string | number;
  status?: number;
  cause?: SanitizedError | string;
}

/**
 * A log-safe copy of an error. Only name, code, status, a redacted message, the stack
 * frames (never the message lines of the stack) and the cause are kept; any other
 * property (request, response, body, config, params, detail) is dropped. An error with an
 * HTTP status is an API response: its message is replaced by the status, because the body
 * it quotes is attacker- or customer-controlled.
 */
export function sanitizeError(error: unknown, depth = 0): SanitizedError | string {
  if (!(error instanceof Error)) {
    return typeof error === "string" ? redactText(error) : `non-error value (${typeof error})`;
  }
  const e = error as Error & { code?: unknown; status?: unknown; cause?: unknown };
  const status = typeof e.status === "number" ? e.status : undefined;
  const message =
    status !== undefined ? `${e.name} (HTTP ${status})` : redactText(String(e.message ?? ""));
  const out: SanitizedError = { name: e.name, message };
  if (typeof e.code === "string" || typeof e.code === "number") out.code = e.code;
  if (status !== undefined) out.status = status;
  const frames = (e.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .map((line) => redactText(line))
    .join("\n");
  if (frames) out.stack = `${e.name}: ${message}\n${frames}`;
  if (e.cause !== undefined && depth < MAX_DEPTH) out.cause = sanitizeError(e.cause, depth + 1);
  return out;
}

/**
 * A log-safe copy of any field value (second review, I-2): Errors sanitised, strings
 * redacted, objects and arrays walked to a small depth and size; numbers, booleans and null
 * kept as they are. A string under a field named like a secret (`token`, `secret`,
 * `authorization`, …) is replaced whole.
 */
export function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value instanceof Error) return sanitizeError(value);
  if (typeof value === "string") return redactText(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[object]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value).slice(0, 50))
    out[key] = sanitizeField(key, v, depth + 1);
  return out;
}

/** One named field: a string under a secret's name is replaced, anything else sanitised. */
export function sanitizeField(key: string, value: unknown, depth = 0): unknown {
  return typeof value === "string" && SECRET_FIELD.test(key)
    ? "[redacted]"
    : sanitizeValue(value, depth);
}
