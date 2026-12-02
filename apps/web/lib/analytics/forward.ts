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
 * - Only `POST /ingest/e/`, the one endpoint the SDK uses with our settings, to the fixed
 *   EU host; nothing in the request picks the target.
 * - Only events for our own project, so the path is no relay for anyone else's.
 * - Headers: Content-Type, Content-Encoding, User-Agent (PostHog's cookieless hash needs
 *   it), and X-Forwarded-For set to the one address proxy.ts trusts (L6), as PostHog's proxy
 *   guides forward it; the project discards it (an owner setting). No cookie, no
 *   Authorization, nothing else.
 * - Query: only `compression`, which says how the body is encoded.
 * - Back to the browser: PostHog's status and body, with no header of PostHog's but the
 *   content type; so never a Set-Cookie.
 * - Nothing is logged on success; a failure is logged without the URL.
 */

/** Our events are page views and errors, a few kilobytes; PostHog's own cap is far above. */
export const MAX_ANALYTICS_BODY_BYTES = 512 * 1024;

const FORWARDED_PATHS = ["e"];
const COMPRESSIONS = ["gzip-js", "base64"];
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

  const query = new URL(request.url).searchParams;
  const compression = query.get("compression");
  const upstreamQuery =
    compression && COMPRESSIONS.includes(compression) ? `?compression=${compression}` : "";
  if (!isForProject(body, request.headers.get("content-type"), compression, projectKey)) {
    return answer(400, "Bad request");
  }

  const headers = new Headers();
  for (const name of ["content-type", "content-encoding", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const ip = request.headers.get(CLIENT_IP_HEADER);
  if (ip) headers.set("x-forwarded-for", ip);

  let upstream: Response;
  try {
    upstream = await send(`${POSTHOG_EU_INGEST_HOST}/${path[0]}/${upstreamQuery}`, {
      method: "POST",
      headers,
      body: new Uint8Array(body),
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

/** Whether every project token the payload names is ours (and it names at least one). */
function isForProject(
  body: Buffer,
  contentType: string | null,
  compression: string | null,
  projectKey: string,
): boolean {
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
    return false;
  }
  const tokens: unknown[] = [];
  const tokenOf = (event: unknown) => {
    if (event && typeof event === "object") {
      const properties = (event as { properties?: { token?: unknown } }).properties;
      if (properties?.token !== undefined) tokens.push(properties.token);
    }
  };
  if (Array.isArray(payload)) payload.forEach(tokenOf);
  else if (payload && typeof payload === "object") {
    const { api_key: apiKey, batch } = payload as { api_key?: unknown; batch?: unknown };
    if (apiKey !== undefined) tokens.push(apiKey);
    if (Array.isArray(batch)) batch.forEach(tokenOf);
    else tokenOf(payload);
  }
  return tokens.length > 0 && tokens.every((t) => t === projectKey);
}
