import { ConnectorError } from "./errors";

/**
 * The one HTTP client every connector uses: plain `fetch`, retries with backoff on 429,
 * 5xx and network errors, `Retry-After` honoured, an optional minimum interval between
 * requests (Notion's ~3 req/s), a per-request timeout, and no automatic redirects (a
 * redirect is followed only when the connector allows the target, so a user-supplied
 * site cannot bounce us to a private address).
 *
 * It never logs and never puts headers into errors, so credentials cannot leak from here.
 */

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface HttpDeps {
  fetch?: FetchLike;
  /** Injectable for tests. Rejects when the signal aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

export interface HttpClientOptions extends HttpDeps {
  /** Human name of the service, used in error messages ("GitHub", "Notion"). */
  service: string;
  headers?: Record<string, string>;
  /** Minimum milliseconds between request starts (client-side rate limit). */
  minIntervalMs?: number;
  /** Attempts after the first one, for retryable failures. */
  maxRetries?: number;
  /** Longest single wait we accept from Retry-After before giving up with `rate_limited`. */
  maxWaitMs?: number;
  /** Per-request timeout. */
  timeoutMs?: number;
  /**
   * Extra rate-limit detection (GitHub signals its primary limit with 403 plus
   * `x-ratelimit-remaining: 0`). Return the wait in ms, or null when not rate limited.
   */
  rateLimitWait?: (res: Response, now: number) => number | null;
  /** Hosts a redirect may lead to. Default: none. */
  allowRedirect?: (target: URL) => boolean;
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** JSON-serialised when not a string. */
  body?: unknown;
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);

export const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** Parses `Retry-After` (seconds or an HTTP date) into milliseconds from `now`. */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export class HttpClient {
  readonly service: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: NonNullable<HttpDeps["sleep"]>;
  private readonly now: () => number;
  private nextSlot = 0;

  constructor(private readonly opts: HttpClientOptions) {
    this.service = opts.service;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.sleep = opts.sleep ?? defaultSleep;
    this.now = opts.now ?? Date.now;
  }

  private async throttle(signal?: AbortSignal) {
    const interval = this.opts.minIntervalMs ?? 0;
    if (interval <= 0) return;
    const now = this.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + interval;
    if (slot > now) await this.sleep(slot - now, signal);
  }

  /**
   * Performs the request with retries. Returns the final response, which may be a non-2xx
   * status the caller maps to a user-facing error (401, 403, 404...). Throws
   * `ConnectorError` for exhausted retries, long rate limits and refused redirects.
   */
  async request(url: string | URL, options: RequestOptions = {}): Promise<Response> {
    const maxRetries = this.opts.maxRetries ?? 5;
    const maxWaitMs = this.opts.maxWaitMs ?? 60_000;
    let target = new URL(url);
    let redirects = 0;
    for (let attempt = 0; ; attempt++) {
      await this.throttle(options.signal);
      const timeout = AbortSignal.timeout(options.timeoutMs ?? this.opts.timeoutMs ?? 60_000);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      const headers: Record<string, string> = { ...this.opts.headers, ...options.headers };
      let body: string | undefined;
      if (options.body !== undefined) {
        body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
        headers["content-type"] ??= "application/json";
      }
      let res: Response;
      try {
        res = await this.fetchImpl(target, {
          method: options.method ?? "GET",
          headers,
          body,
          signal,
          redirect: "manual",
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (attempt >= maxRetries) {
          throw new ConnectorError(
            "unavailable",
            `${this.service} could not be reached. Shoko will try again on the next sync.`,
            { detail: `network error on ${target.pathname}`, cause: error },
          );
        }
        await this.sleep(this.backoff(attempt), options.signal);
        continue;
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        const next = new URL(res.headers.get("location")!, target);
        await res.body?.cancel();
        if (
          redirects >= 3 ||
          next.protocol !== "https:" ||
          !(this.opts.allowRedirect?.(next) ?? false)
        ) {
          throw new ConnectorError(
            "config",
            `${this.service} redirected the request to ${next.host}, which Shoko does not follow. Check the address in the library settings.`,
            { detail: `redirect ${res.status} from ${target.pathname} to ${next.host}` },
          );
        }
        redirects++;
        target = next;
        attempt--; // a redirect is not a retry
        continue;
      }

      const now = this.now();
      const limitWait = this.opts.rateLimitWait?.(res, now) ?? null;
      const retryable = RETRY_STATUS.has(res.status) || limitWait !== null;
      if (!retryable) return res;

      const wait =
        parseRetryAfter(res.headers.get("retry-after"), now) ?? limitWait ?? this.backoff(attempt);
      const rateLimited = res.status === 429 || limitWait !== null;
      if (rateLimited && wait > maxWaitMs) {
        await res.body?.cancel();
        const retryAt = new Date(now + wait);
        throw new ConnectorError(
          "rate_limited",
          `${this.service} rate limit reached. Shoko will continue after ${retryAt.toISOString().slice(11, 16)} UTC.`,
          { detail: `status ${res.status} on ${target.pathname}`, retryAt },
        );
      }
      if (attempt >= maxRetries) {
        if (rateLimited) {
          await res.body?.cancel();
          throw new ConnectorError(
            "rate_limited",
            `${this.service} kept asking Shoko to slow down. Shoko will try again on the next sync.`,
            { detail: `status ${res.status} on ${target.pathname}`, retryAt: new Date(now + wait) },
          );
        }
        return res;
      }
      await res.body?.cancel();
      await this.sleep(Math.min(wait, maxWaitMs), options.signal);
    }
  }

  private backoff(attempt: number): number {
    const base = Math.min(30_000, 1000 * 2 ** attempt);
    return base / 2 + Math.random() * (base / 2);
  }
}

/** Reads a response body as JSON, or returns undefined when it is not JSON. */
export async function readJson<T = unknown>(res: Response): Promise<T | undefined> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** A generic error for a status the connector has no specific message for. */
export function unexpectedStatus(service: string, res: Response, path: string): ConnectorError {
  if (res.status >= 500) {
    return new ConnectorError(
      "unavailable",
      `${service} returned an error (${res.status}). Shoko will try again on the next sync.`,
      { detail: `status ${res.status} on ${path}` },
    );
  }
  return new ConnectorError(
    "unavailable",
    `${service} rejected a request (${res.status}). If this keeps happening, reconnect the library.`,
    { detail: `status ${res.status} on ${path}` },
  );
}
