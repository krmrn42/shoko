import { redactText, sanitizeField, stripQueryParams } from "./log-sanitizer";

/**
 * Structured JSON logs, one object per line, in the shape Cloud Logging understands
 * (`severity`, `message`). Never log Authorization headers, tokens, keys or query text.
 *
 * Fields are sanitised at this boundary in production (security review I7, extended by the
 * second review's I-2 from the `error` field to every field): Errors go through
 * `sanitizeError`, strings (also inside objects and arrays) through `redactText`, so bound
 * SQL parameters, API response bodies, email addresses and links never reach the log.
 * Outside production errors are logged in full for debugging.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

export interface LoggerOptions {
  /** Sanitise errors (I7). Default: on when NODE_ENV is production. */
  redact?: boolean;
}

/**
 * An error outside production: everything it says, except the bound parameters of a failed
 * query (see `stripQueryParams`). The stack repeats the message, parameters and all, so it
 * is rebuilt from the stripped message and the frames; the cause is kept the same way.
 */
function fullError(error: Error, depth = 0): Record<string, unknown> {
  const message = stripQueryParams(String(error.message ?? ""));
  const frames = (error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
  const cause = (error as { cause?: unknown }).cause;
  return {
    name: error.name,
    message,
    stack: [`${error.name}: ${message}`, ...frames].join("\n"),
    ...(cause instanceof Error && depth < 3 ? { cause: fullError(cause, depth + 1) } : {}),
  };
}

/**
 * A field outside production: as it is, except that errors and strings at any depth (to a
 * bound) lose the bound parameters of a failed query and Postgres's echo of the values.
 */
function unredacted(value: unknown, depth = 0): unknown {
  if (value instanceof Error) return fullError(value);
  if (typeof value === "string") return stripQueryParams(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= 6) return "[nested too deep to log]";
  if (Array.isArray(value)) return value.map((item) => unredacted(item, depth + 1));
  // Dates, buffers and the like are logged as they always were.
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, unredacted(item, depth + 1)]),
  );
}

export function createLogger(
  service: string,
  level: LogLevel = "info",
  base: Record<string, unknown> = {},
  write: (line: string) => void = (line) => process.stdout.write(line + "\n"),
  options: LoggerOptions = {},
): Logger {
  const redact = options.redact ?? process.env.NODE_ENV === "production";
  const emit = (severity: LogLevel, message: string, fields?: Record<string, unknown>) => {
    if (ORDER[severity] < ORDER[level]) return;
    const entry: Record<string, unknown> = {
      severity: severity.toUpperCase(),
      time: new Date().toISOString(),
      service,
      message: redact ? redactText(message) : stripQueryParams(message),
      ...base,
      ...fields,
    };
    for (const [key, value] of Object.entries(entry)) {
      if (key === "severity" || key === "time" || key === "service" || key === "message") continue;
      if (redact) entry[key] = sanitizeField(key, value);
      else entry[key] = unredacted(value);
    }
    write(JSON.stringify(entry));
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    child: (fields) => createLogger(service, level, { ...base, ...fields }, write, options),
  };
}

export { redactText, sanitizeError, sanitizeValue } from "./log-sanitizer";
