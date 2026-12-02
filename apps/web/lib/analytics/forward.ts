import { gunzipSync } from "node:zlib";
import { CLIENT_IP_HEADER } from "@shoko/auth/client-ip";
import type { Config } from "@shoko/config";
import { POSTHOG_EU_INGEST_HOST } from "@shoko/config/analytics";
import type { Logger } from "@shoko/config/logger";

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
 * - Headers: Content-Type (JSON), User-Agent (PostHog's cookieless hash needs it), and
 *   X-Forwarded-For set to the one address proxy.ts trusts (L6), as PostHog's proxy guides
 *   forward it; the project discards it (an owner setting). No cookie, no Authorization,
 *   nothing else. No query.
 * - Back to the browser: PostHog's status and body, with no header of PostHog's but the
 *   content type; so never a Set-Cookie.
 * - Nothing is logged on success; a failure is logged without the URL.
 */

/** Our events are page views and errors, a few kilobytes; PostHog's own cap is far above. */
export const MAX_ANALYTICS_BODY_BYTES = 512 * 1024;

const FORWARDED_PATHS = ["e"];
/** Where PostHog reads a project token from an event, besides `properties.token`. */
const EVENT_TOKEN_FIELDS = ["token", "$token", "api_key"];
const UPSTREAM_TIMEOUT_MS = 10_000;

export interface ForwardDeps {
  config: Pick<Config, "analytics">;
  fetch?: typeof fetch;
  logger?: Logger;
}

const answer = (status: number, body: string | ArrayBuffer = "", type = "text/plain") =>
  new Response(body, {
    status,
    headers: { "Content-Type": type, "Cache-Control": "no-store" },
  });

export async function forwardAnalytics(
  request: Request,
  path: string[],
  { config, fetch: send = fetch, logger }: ForwardDeps,
): Promise<Response> {
  const projectKey = config.analytics?.projectKey;
  if (!projectKey || path.length !== 1 || !FORWARDED_PATHS.includes(path[0]!)) {
    return answer(404, "Not found");
  }
  if (request.method !== "POST") return answer(405, "Method not allowed");

  const body = await readCapped(request);
  if (!body) return answer(413, "Too large");

  const compression = new URL(request.url).searchParams.get("compression");
  const events = decodeEvents(body, request.headers.get("content-type"), compression);
  if (!events) return answer(400, "Bad request");

  const headers = new Headers({ "content-type": "application/json" });
  const agent = request.headers.get("user-agent");
  if (agent) headers.set("user-agent", agent);
  const ip = request.headers.get(CLIENT_IP_HEADER);
  if (ip) headers.set("x-forwarded-for", ip);

  let upstream: Response;
  try {
    upstream = await send(`${POSTHOG_EU_INGEST_HOST}/${path[0]}/`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        api_key: projectKey,
        batch: events.map((e) => forProject(e, projectKey)),
      }),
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
 * `{ batch: [...] }`. Null when it is none of these or holds no event.
 */
function decodeEvents(
  body: Buffer,
  contentType: string | null,
  compression: string | null,
): Event[] | null {
  let payload: unknown;
  try {
    let bytes = body;
    if (compression === "base64" || contentType?.startsWith("application/x-www-form-urlencoded")) {
      bytes = Buffer.from(new URLSearchParams(body.toString("utf8")).get("data") ?? "", "base64");
    }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      bytes = gunzipSync(bytes, { maxOutputLength: 16 * MAX_ANALYTICS_BODY_BYTES });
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
