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
 * D25, issue #30: credentials of the sources Shoko connects to. Three nets, because an
 * error message is not written for logs: an `Authorization` value; an OAuth parameter by
 * name (form or query `name=value` for all of them, JSON `"name":"value"` for the ones
 * that are always secret); and the token shapes of the providers Shoko talks to, wherever
 * they appear (GitHub `ghs_`/`ghu_`…, Notion `ntn_`/`secret_`, Linear `lin_<kind>_…`
 * (`lin_api_`, `lin_oauth_`, and any other kind it issues: its refresh tokens' prefix is not
 * documented, issue #35), Shoko's own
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
/**
 * The value runs to its closing quote, past escaped ones (`\"`). A value cut short by
 * REDACT_WINDOW has no closing quote: it is redacted to the end. `token` is the field
 * GitHub's `POST /app/installations/{id}/access_tokens` answers with (issue #338).
 */
const OAUTH_JSON_FIELD =
  /"(access_token|refresh_token|id_token|client_secret|code_verifier|token)"\s*:\s*"(?:[^"\\]|\\[\s\S]?)*(?:"|$)/gi;
const TOKEN_SHAPE =
  /gh[opsur]_(?:[A-Za-z0-9_-]|\.(?=[A-Za-z0-9_-])){20,}|github_pat_[A-Za-z0-9_]{20,}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,}|lin_[a-z]{2,12}_[A-Za-z0-9]{20,}|shk_[A-Za-z0-9_-]{20,}|fk[ocr]_[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
/** Field names whose string value is a secret whatever it looks like. */
const SECRET_FIELD = /token|secret|password|authorization|verifier|credential/i;
const MAX_MESSAGE = 500;
const MAX_DEPTH = 3;

/**
 * Issue #343: the patterns of `redactText` can each be tried at every position of a long
 * run (`aaaa…`, `eyJ-eyJ-…`, a long URL) and scan to its end, so their cost grows with the
 * square of the input: 5 s for a 60 KB `callbackURL` that anyone can make Better Auth log.
 * They are run on the first REDACT_WINDOW characters only, which bounds the time whatever
 * the input; the output keeps MAX_MESSAGE of them anyway.
 *
 * A value cut in two at the window's end could be missed by a pattern that needs it whole
 * (a token's 20 characters, an email's domain, a Bearer value's 8): so the window also
 * drops everything after its last whitespace. Every pattern but two matches no
 * whitespace, so whatever it would have matched across the cut is gone whole; an
 * `Authorization` scheme (`Bearer`, `Basic`, `token`) keeps only its keyword; a JSON OAuth
 * field's value may hold spaces, and OAUTH_JSON_FIELD redacts an unclosed one to the end.
 */
export const REDACT_WINDOW = 2_000;

/**
 * The bound parameters of a failed query, removed. This one is not a production-only rule
 * (third review of issue #62, R1): a failed `insert into "users"` carries a person's name
 * and address, and a development or staging log is a log too. A logger with `redact` off
 * applies it to every message and error (with `redact` on, `redactText` removes the same
 * and more), and to the whole text, so it is written to take time in proportion to the
 * text (issue #343), not as regular expressions that scan from every start, and it reads
 * only the lines that can hold a Postgres detail: after Drizzle's "Failed query:" only, so an ordinary message
 * that happens to say "params:" keeps its text; and Postgres's own account of the
 * offending values, which arrives as the `detail` of its error:
 * `Key (email)=(a@b.c) already exists.`, `Failing row contains (…)`.
 */
export function stripQueryParams(text: string): string {
  const keys = onLinesWith(stripFailedQueryParams(text), KEY_ENDING, stripKeyDetail);
  return onLinesWith(keys, /\bFailing row contains \(/g, stripRowDetail);
}

/** `change` applied to each line on which `marker` (global) matches; other lines as they are. */
function onLinesWith(text: string, marker: RegExp, change: (line: string) => string): string {
  let out = "";
  let done = 0;
  for (let found = marker.exec(text); found; found = marker.exec(text)) {
    const start = text.lastIndexOf("\n", found.index) + 1;
    const end = text.indexOf("\n", found.index);
    const stop = end < 0 ? text.length : end;
    out += text.slice(done, start) + change(text.slice(start, stop));
    done = stop;
    marker.lastIndex = stop;
  }
  return out + text.slice(done);
}

/** `/(\bFailed query:[\s\S]*?\bparams:)[\s\S]*$/` → `$1 [redacted]`. */
function stripFailedQueryParams(text: string): string {
  const failed = /\bFailed query:/.exec(text);
  if (!failed) return text;
  const params = /\bparams:/g;
  params.lastIndex = failed.index + failed[0].length;
  const found = params.exec(text);
  return found ? `${text.slice(0, found.index + found[0].length)} [redacted]` : text;
}

const KEY_ENDINGS = [") already exists", ") is not present in table", ") is still referenced"];
const KEY_ENDING = /\) (?:already exists|is not present in table|is still referenced)/g;
const KEY_START = /\bKey \(/g;

/**
 * One line, `/(\bKey \([^)\n]*\)=)\([^\n]*\)(<ending>)/g` → `$1([redacted])$2`. The values
 * run greedily to the line's last `)<ending>`, so a line has at most one match: the first
 * `Key (` whose first `)` is followed by `=(` and comes before that ending.
 */
function stripKeyDetail(line: string): string {
  let end = -1;
  for (const ending of KEY_ENDINGS) end = Math.max(end, line.lastIndexOf(ending));
  if (end < 0) return line;
  KEY_START.lastIndex = 0;
  for (let start = KEY_START.exec(line); start; start = KEY_START.exec(line)) {
    const close = line.indexOf(")", start.index + start[0].length);
    if (close < 0 || close + 3 > end) return line;
    if (line.startsWith("=(", close + 1))
      return `${line.slice(0, close + 2)}([redacted])${line.slice(end + 1)}`;
    // Every `Key (` before this `)` has the same first `)`, and fails the same way.
    KEY_START.lastIndex = close + 1;
  }
  return line;
}

/** One line, `/(\bFailing row contains )\([^\n]*\)/g` → `$1([redacted])`: to its last `)`. */
function stripRowDetail(line: string): string {
  const start = /\bFailing row contains \(/.exec(line);
  if (!start) return line;
  const open = start.index + start[0].length - 1;
  const close = line.lastIndexOf(")");
  return close > open ? `${line.slice(0, open)}([redacted])${line.slice(close + 1)}` : line;
}

/**
 * Remove bound parameters, source credentials (see above), email addresses, and the path
 * and query of every URL. Only the first REDACT_WINDOW characters are read (see there).
 */
export function redactText(text: string): string {
  const cut = text.length > REDACT_WINDOW;
  const redacted = redactWhole(cut ? beforeLastWhitespace(text.slice(0, REDACT_WINDOW)) : text);
  return (cut ? `${redacted} [cut]` : redacted).slice(0, MAX_MESSAGE);
}

function redactWhole(text: string): string {
  return text
    .replace(QUERY_PARAMS, "$1 [redacted]")
    .replace(AUTHORIZATION, "$1 [redacted]")
    .replace(OAUTH_JSON_FIELD, '"$1":"[redacted]"')
    .replace(OAUTH_PARAMETER, "$1=[redacted]")
    .replace(TOKEN_SHAPE, "[token]")
    .replace(EMAIL, "[email]")
    .replace(URL_WITH_PATH, (_m, origin: string, path?: string) =>
      path && path !== "/" ? `${origin}/[redacted]` : origin,
    );
}

/** The text before its last whitespace (the same `\s` the patterns use), or nothing. */
function beforeLastWhitespace(text: string): string {
  for (let i = text.length - 1; i >= 0; i--) if (/\s/.test(text[i]!)) return text.slice(0, i);
  return "";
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
