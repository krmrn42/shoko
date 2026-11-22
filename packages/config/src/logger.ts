import { redactText, sanitizeError } from "./log-sanitizer";

/**
 * Structured JSON logs, one object per line, in the shape Cloud Logging understands
 * (`severity`, `message`). Never log Authorization headers, tokens, keys or query text.
 *
 * Errors are sanitised at this boundary in production (security review I7): any field
 * holding an Error, and a string `error` field, goes through `sanitizeError` /
 * `redactText`, so bound SQL parameters, API response bodies, email addresses and links
 * never reach the log. Outside production errors are logged in full for debugging.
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

function fullError(error: Error) {
  return { name: error.name, message: error.message, stack: error.stack };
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
      message: redact ? redactText(message) : message,
      ...base,
      ...fields,
    };
    for (const [key, value] of Object.entries(entry)) {
      if (value instanceof Error) entry[key] = redact ? sanitizeError(value) : fullError(value);
      else if (redact && key === "error" && typeof value === "string") {
        entry[key] = redactText(value);
      }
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

export { redactText, sanitizeError } from "./log-sanitizer";
