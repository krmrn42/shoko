import type { Logger } from "@shoko/config/logger";

/**
 * Uncaught server errors in the web app (second security review, I-2). Next.js prints
 * them with console.error, message and all; a failed query's message carries its bound
 * parameters, and a reset or invitation link may be in the request path. In production
 * both routes below go through Shoko's sanitising logger instead.
 */

/** What Next.js passes to `onRequestError` (only the fields used here). */
export interface RequestErrorInfo {
  path?: string;
  method?: string;
}
export interface RequestErrorContext {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
}

/** The path without its query string: a query may hold a token. */
const pathOnly = (path: string | undefined) => (path ?? "").split("?")[0]!.slice(0, 200);

export function reportRequestError(
  logger: Logger,
  error: unknown,
  request: RequestErrorInfo,
  context: RequestErrorContext,
): void {
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest: unknown }).digest)
      : undefined;
  logger.error("uncaught server error", {
    error,
    digest,
    method: request.method,
    // The route pattern (e.g. /accept-invitation/[id]) rather than the path, when known.
    route: context.routePath ?? pathOnly(request.path),
    routeType: context.routeType,
  });
}

/**
 * Send console.error and console.warn through `logger` (one sanitised JSON line each), so
 * what Next.js and libraries print on their own is redacted like everything else. Errors
 * among the arguments are logged as errors, the rest joined as the message.
 */
export function routeConsoleThroughLogger(logger: Logger, target: Console = console): void {
  const route =
    (level: "error" | "warn") =>
    (...args: unknown[]) => {
      const error = args.find((a): a is Error => a instanceof Error);
      const text = args
        .filter((a) => !(a instanceof Error))
        .map((a) => (typeof a === "string" ? a : safeJson(a)))
        .join(" ");
      logger[level](text || (error ? error.name : "console output"), error ? { error } : {});
    };
  target.error = route("error");
  target.warn = route("warn");
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
