import { gunzipSync, gzipSync } from "node:zlib";
import { CLIENT_IP_HEADER, rateLimitKeyForIp } from "@shoko/auth/client-ip";
import type { Config } from "@shoko/config";
import { POSTHOG_EU_INGEST_HOST } from "@shoko/config/analytics";
import type { Logger } from "@shoko/config/logger";
import { createTokenBucket, type RateLimiter } from "@shoko/config/rate-limit";

/**
 * Issue #259, D31: the forwarding path behind `/ingest/*` (app/ingest/[...path]/route.ts).
 * The browser sends analytics only to our own origin, so the CSP keeps `connect-src 'self'`;
 * this passes each request on to PostHog EU.
 *
 * A route rather than a Next.js rewrite: a rewrite to another host forwards every request
 * header, the session cookie included. Here what goes to PostHog is chosen, not filtered:
 *
 * - Only `POST /ingest/e` (the SDK's capture endpoint), to the fixed EU host; nothing in the
 *   request picks the target.
 * - Only our own project: the browser's body is decoded into its events and web sends a body
 *   it builds itself, `{ api_key: <our key>, batch: [...] }`, with every token an event names
 *   (`token`, `$token`, `api_key`, `properties.token`) replaced by ours. PostHog reads a
 *   project from several of those fields, so checking them would only be as good as our list
 *   of them; replacing the body makes the path no relay into anyone else's project (review of
 *   PR #274, Low 1). The browser's bytes are never forwarded.
 * - Small and proportionate (review of PR #274, round 2, Medium): at most
 *   MAX_ANALYTICS_BODY_BYTES in, and the decoded events at most that too, decompression
 *   stopping as soon as it passes the cap; what goes upstream is gzipped again, so it is about
 *   the size the browser sent. Each network address gets ANALYTICS_RATE_LIMIT per instance;
 *   over it, 429 and nothing is read or sent.
 * - Headers: Content-Type, User-Agent (PostHog's cookieless hash needs it), and
 *   X-Forwarded-For set to the one address proxy.ts trusts (L6), as PostHog's proxy guides
 *   forward it; the project discards it (an owner setting). No cookie, no Authorization,
 *   nothing else. Query: only `compression=gzip-js`, which says the body is gzipped.
 * - Back to the browser: PostHog's status and body, with no header of PostHog's but the
 *   content type; so never a Set-Cookie.
 * - Nothing is logged on success; a failure is logged without the URL.
 */

/**
 * The most a batch may hold, compressed or not. Measured with the SDK in Chromium: a page view
 * is about 1.9 KB of JSON and an error about 2.3 KB (`scrubEvent` keeps at most
 * MAX_EXCEPTION_FRAMES frames, about 6 KB at most); a batch is what the SDK queued in 3
 * seconds, and its own limiter lets through at most 10 errors of one kind at once. 64 KB holds
 * that with room to spare; a bigger batch is refused whole (413).
 */
export const MAX_ANALYTICS_BODY_BYTES = 64 * 1024;

/**
 * Batches one network address may send to one instance: a burst of 30, then one every 2
 * seconds. The SDK sends at most one batch of page views and one of errors per 3 seconds, so
 * a visitor clicking through pages stays well under it.
 */
export const ANALYTICS_RATE_LIMIT = { capacity: 30, refillPerSecond: 0.5 };
const defaultLimiter = createTokenBucket(ANALYTICS_RATE_LIMIT);

const FORWARDED_PATHS = ["e"];
/** Where PostHog reads a project token from an event, besides `properties.token`. */
const EVENT_TOKEN_FIELDS = ["token", "$token", "api_key"];
const UPSTREAM_TIMEOUT_MS = 10_000;

export interface ForwardDeps {
  config: Pick<Config, "analytics">;
  fetch?: typeof fetch;
  logger?: Logger;
  /** Per network address; one per process by default. */
  limiter?: RateLimiter;
}

const answer = (status: number, body: string | ArrayBuffer = "", type = "text/plain") =>
  new Response(body, {
    status,
    headers: { "Content-Type": type, "Cache-Control": "no-store" },
  });

export async function forwardAnalytics(
  request: Request,
  path: string[],
  { config, fetch: send = fetch, logger, limiter = defaultLimiter }: ForwardDeps,
): Promise<Response> {
  const projectKey = config.analytics?.projectKey;
  if (!projectKey || path.length !== 1 || !FORWARDED_PATHS.includes(path[0]!)) {
    return answer(404, "Not found");
  }
  if (request.method !== "POST") return answer(405, "Method not allowed");

  // Before anything is read. Without an address (only outside Cloud Run) all share one key.
  const ip = request.headers.get(CLIENT_IP_HEADER);
  const wait = limiter.take(`analytics:${rateLimitKeyForIp(ip) ?? "unknown"}`);
  if (wait > 0) {
    const res = answer(429, "Too many requests");
    res.headers.set("Retry-After", String(wait));
    return res;
  }

  const body = await readCapped(request);
  if (!body) return answer(413, "Too large");

  const compression = new URL(request.url).searchParams.get("compression");
  const events = decodeEvents(body, request.headers.get("content-type"), compression);
  if (events === "too large") return answer(413, "Too large");
  if (!events) return answer(400, "Bad request");

  const headers = new Headers({ "content-type": "text/plain" });
  const agent = request.headers.get("user-agent");
  if (agent) headers.set("user-agent", agent);
  if (ip) headers.set("x-forwarded-for", ip);

  let upstream: Response;
  try {
    // PostHog's capture service reads `compression=gzip-js` and also detects gzip by its
    // first bytes (rust/capture/src/v0_request.rs, `RawRequest::from_bytes`).
    upstream = await send(`${POSTHOG_EU_INGEST_HOST}/${path[0]}/?compression=gzip-js`, {
      method: "POST",
      headers,
      body: new Uint8Array(
        gzipSync(
          JSON.stringify({
            api_key: projectKey,
            batch: events.map((e) => forProject(e, projectKey)),
          }),
        ),
      ),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    logger?.warn("analytics forward failed", { error });
    return answer(502, "Bad gateway");
  }
  return answer(
    upstream.status,
    await upstream.arrayBuffer(),
    upstream.headers.get("content-type") ?? "text/plain",
  );
}

/** The body, or null past MAX_ANALYTICS_BODY_BYTES (read no further than that). */
async function readCapped(request: Request): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_ANALYTICS_BODY_BYTES) return null;
  if (!request.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_ANALYTICS_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

type Event = Record<string, unknown> & { event: string };

const isEvent = (value: unknown): value is Event =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  typeof (value as Event).event === "string";

/**
 * The events of a capture request as the SDK sends it: JSON, gzipped (`compression=gzip-js`)
 * or base64 in a form field (`compression=base64`, sendBeacon); one event, an array, or
 * `{ batch: [...] }`. Null when it is none of these or holds no event; "too large" when it
 * decompresses past MAX_ANALYTICS_BODY_BYTES (zlib stops there, so no more is ever held).
 */
function decodeEvents(
  body: Buffer,
  contentType: string | null,
  compression: string | null,
): Event[] | null | "too large" {
  let payload: unknown;
  try {
    let bytes = body;
    if (compression === "base64" || contentType?.startsWith("application/x-www-form-urlencoded")) {
      bytes = Buffer.from(new URLSearchParams(body.toString("utf8")).get("data") ?? "", "base64");
    }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try {
        bytes = gunzipSync(bytes, { maxOutputLength: MAX_ANALYTICS_BODY_BYTES });
      } catch (error) {
        if (error instanceof RangeError) return "too large";
        throw error;
      }
    }
    payload = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  const batch = (payload as { batch?: unknown } | null)?.batch;
  const list = Array.isArray(payload) ? payload : Array.isArray(batch) ? batch : [payload];
  return list.length > 0 && list.every(isEvent) ? list : null;
}

/** An event with every token it names removed, and ours as its properties' token. */
function forProject(event: Event, projectKey: string): Event {
  const copy: Event = { ...event };
  for (const field of EVENT_TOKEN_FIELDS) delete copy[field];
  const properties = copy.properties;
  copy.properties = {
    ...(properties && typeof properties === "object" && !Array.isArray(properties)
      ? properties
      : {}),
    token: projectKey,
  };
  return copy;
}
