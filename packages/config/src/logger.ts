/**
 * Structured JSON logs, one object per line, in the shape Cloud Logging understands
 * (`severity`, `message`). Never log Authorization headers, tokens, keys or query text.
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

export function createLogger(
  service: string,
  level: LogLevel = "info",
  base: Record<string, unknown> = {},
  write: (line: string) => void = (line) => process.stdout.write(line + "\n"),
): Logger {
  const emit = (severity: LogLevel, message: string, fields?: Record<string, unknown>) => {
    if (ORDER[severity] < ORDER[level]) return;
    const entry: Record<string, unknown> = {
      severity: severity.toUpperCase(),
      time: new Date().toISOString(),
      service,
      message,
      ...base,
      ...fields,
    };
    if (entry.error instanceof Error) {
      entry.error = {
        name: entry.error.name,
        message: entry.error.message,
        stack: entry.error.stack,
      };
    }
    write(JSON.stringify(entry));
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    child: (fields) => createLogger(service, level, { ...base, ...fields }, write),
  };
}
