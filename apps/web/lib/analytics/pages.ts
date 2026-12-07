import { urlCarriesCredential } from "../credential-urls";

/**
 * Issue #259, D31: what an analytics event may say about the page it came from. Runs in the
 * browser, on every event, before PostHog sends it (`before_send`).
 *
 * - The app's pages are sent as their route pattern (`/app/libraries/[id]`) with the route's
 *   own fixed title, never one built from customer data. An app path this table does not
 *   know is sent as `/app/[other]`.
 * - The query is dropped except `utm_*` and `ref`; the fragment always.
 * - An event carries only the properties `EVENT_PROPERTIES` names, and `utm_*` (issue #420):
 *   no click id, no search keyword, nothing the SDK adds that we have not named.
 * - A page whose URL carries a credential sends nothing at all.
 * - Public pages (the marketing site, docs) keep their path and title.
 * - An error carries no text of the page's: a built-in name, no message, and only our own
 *   bundle's stack frames (`allowException`).
 */

/**
 * Every page of the signed-in app and of sign-in, with its title (each page's
 * `metadata.title`; test/analytics-pages.test.ts holds the two to one list). `[id]` matches
 * any one segment; a fixed segment wins over it.
 */
export const PRIVATE_ROUTES: readonly { pattern: string; title: string }[] = [
  { pattern: "/app", title: "Get started" },
  { pattern: "/app/agents", title: "Agents" },
  { pattern: "/app/agents/[id]", title: "Agent" },
  { pattern: "/app/connect", title: "Connect" },
  { pattern: "/app/groups", title: "Groups" },
  { pattern: "/app/groups/[id]", title: "Group" },
  { pattern: "/app/libraries", title: "Libraries" },
  { pattern: "/app/libraries/[id]", title: "Library" },
  { pattern: "/app/libraries/new", title: "Add library" },
  { pattern: "/app/libraries/new/connection", title: "Add libraries" },
  { pattern: "/app/libraries/new/github", title: "Add GitHub repositories" },
  { pattern: "/app/members", title: "Members" },
  { pattern: "/app/members/[id]", title: "Member" },
  { pattern: "/app/settings", title: "Settings" },
  { pattern: "/app/settings/account", title: "Account" },
  { pattern: "/app/settings/billing", title: "Billing" },
  { pattern: "/no-organization", title: "Choose an organization" },
  { pattern: "/accept-invitation/[id]", title: "Invitation" },
  // Its title is built per request from the error; this is the general one.
  { pattern: "/auth-error", title: "That did not work" },
  { pattern: "/choose-password", title: "Choose your password" },
  { pattern: "/consent", title: "Allow access" },
  { pattern: "/forgot-password", title: "Reset password" },
  { pattern: "/reset-password", title: "Reset password" },
  { pattern: "/sign-in", title: "Sign in" },
  { pattern: "/sign-out", title: "Sign out" },
  { pattern: "/sign-up", title: "Create account" },
];

/** Pages that send nothing even without a token in the URL: they exist to take one. */
const SILENT_PATHS = ["/choose-password", "/reset-password"];

const OTHER_APP_PAGE = "/app/[other]";

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

function matchRoute(pathname: string): { pattern: string; title: string } | null {
  const segments = segmentsOf(pathname);
  let best: { route: (typeof PRIVATE_ROUTES)[number]; fixed: number } | null = null;
  for (const route of PRIVATE_ROUTES) {
    const pattern = segmentsOf(route.pattern);
    if (pattern.length !== segments.length) continue;
    if (!pattern.every((p, i) => p === "[id]" || p === segments[i])) continue;
    const fixed = pattern.filter((p) => p !== "[id]").length;
    if (!best || fixed > best.fixed) best = { route, fixed };
  }
  return best?.route ?? null;
}

const isAppPath = (pathname: string) => pathname === "/app" || pathname.startsWith("/app/");

/** The path an event may name: a private page's pattern, a public page's own path. */
export function analyticsPath(pathname: string): string {
  const route = matchRoute(pathname);
  if (route) return route.pattern;
  if (isAppPath(pathname)) return OTHER_APP_PAGE;
  return pathname;
}

/** The title an event may name: a private page's fixed title, a public page's own. */
function analyticsTitle(pathname: string, documentTitle: string): string {
  const route = matchRoute(pathname);
  if (route) return route.title;
  if (isAppPath(pathname)) return "Shoko";
  return documentTitle;
}

const keptParameter = (name: string) => name.startsWith("utm_") || name === "ref";

/**
 * One whole URL as an event may name it. Ours is rebuilt from its origin, the path's pattern
 * and the `utm_*` and `ref` parameters, so nothing else of it survives, whatever characters it
 * holds. Any other site's is cut to its origin: attribution needs no more, and a referring
 * page's own path and query are that site's business. A string that is not a URL is left.
 */
export function rewriteUrl(value: string, origin: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.origin !== origin) return `${url.protocol}//${url.host}/`;
  const kept = new URLSearchParams();
  for (const [name, v] of url.searchParams) if (keptParameter(name)) kept.append(name, v);
  const query = kept.size ? `?${kept}` : "";
  return `${url.origin}${analyticsPath(url.pathname)}${query}`;
}

/** A value that is exactly one absolute URL (`$current_url`, `$referrer`, a frame's file). */
const WHOLE_URL = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;
/**
 * A URL inside free text runs to the next whitespace: browsers leave brackets, quotes and
 * backticks unencoded in a query or fragment, so stopping earlier would keep their rest.
 */
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
/** The same, percent-encoded, as inside another URL's query (`https%3A%2F%2F...`). */
const ENCODED_URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*%3A%2F%2F\S+/gi;
/** Punctuation that ends a sentence or closes a bracket after a URL; put back after it. */
const TRAILING = /[)\]}>"'`.,;:!?]+$/;

function rewriteUrlInText(match: string, rewrite: (url: string) => string): string {
  const trailing = TRAILING.exec(match)?.[0] ?? "";
  return rewrite(match.slice(0, match.length - trailing.length)) + trailing;
}

/** Every URL in a string, ours and others', rewritten by `rewriteUrl`. */
function rewriteText(text: string, origin: string): string {
  if (WHOLE_URL.test(text)) return rewriteUrl(text, origin);
  return text
    .replace(URL_IN_TEXT, (m) => rewriteUrlInText(m, (u) => rewriteUrl(u, origin)))
    .replace(ENCODED_URL_IN_TEXT, (m) =>
      rewriteUrlInText(m, (u) => {
        try {
          return encodeURIComponent(rewriteUrl(decodeURIComponent(u), origin));
        } catch {
          return "[url]";
        }
      }),
    );
}

/** Whether the page at `href` may send anything at all. */
export function pageSends(href: string): boolean {
  const url = new URL(href);
  return (
    !urlCarriesCredential(url.pathname, url.search) &&
    !SILENT_PATHS.includes(url.pathname.replace(/\/+$/, ""))
  );
}

/** Every value of an event, with the URLs in any string and every `*pathname` rewritten. */
function rewriteValue(value: unknown, key: string, rewrite: (s: string) => string): unknown {
  if (typeof value === "string") {
    if (/pathname$/i.test(key) && value.startsWith("/")) {
      return analyticsPath(new URL(value, "http://x").pathname);
    }
    return rewrite(value);
  }
  if (Array.isArray(value)) return value.map((v) => rewriteValue(v, key, rewrite));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, rewriteValue(v, k, rewrite)]),
    );
  }
  return value;
}

/**
 * Issue #420: the only properties an event may carry, besides `utm_*`. The SDK copies
 * campaign and click parameters out of the link (`gclid`, `fbclid`, any name in
 * `custom_campaign_params`) and the search a referrer carried (`ph_keyword`) into properties of
 * their own, and keeps them for the rest of the tab, so a property is sent because it is named
 * here, never because it was not caught. Each one names the browser, the page or the SDK, and
 * none carries a value of a query parameter: the URLs are rewritten, `$pathname` is a path.
 * A property the SDK adds in a new version is dropped until it is named here, with a test.
 */
export const EVENT_PROPERTIES: ReadonlySet<string> = new Set([
  // The device and browser (posthog-js `getEventProperties`).
  "$os",
  "$os_version",
  "$browser",
  "$browser_version",
  "$browser_language",
  "$browser_language_prefix",
  "$webview_app",
  "$webview_app_version",
  "$device",
  "$device_type",
  "$raw_user_agent",
  "$screen_height",
  "$screen_width",
  "$viewport_height",
  "$viewport_width",
  "$timezone",
  "$timezone_offset",
  // The page, and where the visitor came from: rewritten by `scrubEvent`.
  "$current_url",
  "$host",
  "$pathname",
  "$title",
  "title",
  "$referrer",
  "$referring_domain",
  "$search_engine",
  // One page view and the one before it.
  "$pageview_id",
  "$prev_pageview_id",
  "$prev_pageview_pathname",
  "$prev_pageview_duration",
  "$prev_pageview_last_scroll",
  "$prev_pageview_last_scroll_percentage",
  "$prev_pageview_max_scroll",
  "$prev_pageview_max_scroll_percentage",
  "$prev_pageview_last_content",
  "$prev_pageview_last_content_percentage",
  "$prev_pageview_max_content",
  "$prev_pageview_max_content_percentage",
  // Cookieless, with no person: what tells PostHog to count without a profile.
  "distinct_id",
  "$device_id",
  "$cookieless_mode",
  "$process_person_profile",
  "$is_identified",
  // The SDK and the event itself; `token` is replaced by ours in `forward.ts`.
  "token",
  "$lib",
  "$lib_version",
  "$lib_custom_api_host",
  "$lib_rate_limit_remaining_tokens",
  "$sdk_dist_channel",
  "$sdk_debug_extensions_init_method",
  "$sdk_debug_extensions_init_time_ms",
  "$sdk_debug_retry_queue_size",
  "$config_defaults",
  "$initialization_time",
  "$insert_id",
  "$time",
  // An error, as `allowException` rebuilds it.
  "$exception_list",
  "$exception_level",
]);

/** The fields an event may carry beside `properties`. */
const EVENT_FIELDS: ReadonlySet<string> = new Set(["uuid", "event", "timestamp"]);

/** `utm_*` is allowed by D31, from the link the visitor opened and on the pages after it. */
const allowedProperty = (name: string) => EVENT_PROPERTIES.has(name) || name.startsWith("utm_");

interface EventLike {
  event?: string;
  properties: Record<string, unknown>;
  $set?: unknown;
  $set_once?: unknown;
}

/**
 * The error names an `$exception` may carry: the language's and the DOM's built-in ones,
 * Next.js's chunk loading failure, and PostHog's own name for a rejection that is not an Error.
 * Any other name (a library's class, an object's `name` property) is sent as `Error`.
 */
const ERROR_TYPES = new Set([
  "Error",
  "AggregateError",
  "EvalError",
  "InternalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "DOMException",
  "DOMError",
  "AbortError",
  "DataCloneError",
  "EncodingError",
  "HierarchyRequestError",
  "InvalidCharacterError",
  "InvalidStateError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "NotSupportedError",
  "OperationError",
  "QuotaExceededError",
  "SecurityError",
  "TimeoutError",
  "ChunkLoadError",
  "UnhandledRejection",
]);
const MECHANISMS = new Set(["generic", "onerror", "onunhandledrejection"]);
const LEVELS = new Set(["fatal", "error", "warning", "info", "debug", "log"]);
/** The frames nearest the throw that are kept; a deep stack is cut, not refused. */
export const MAX_EXCEPTION_FRAMES = 30;
/** What an error's message says when it reaches PostHog: never the page's text. */
export const ERROR_MESSAGE_NOT_SENT = "(message not sent)";
const IDENTIFIER = /^[A-Za-z_$][\w$]{0,63}(?:\.[A-Za-z_$][\w$]{0,63}){0,3}$/;

const isInteger = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

/** A stack frame from our own bundle (`/_next/`), with only its place in the code. */
function bundleFrame(frame: unknown, origin: string): Record<string, unknown> | null {
  if (!frame || typeof frame !== "object") return null;
  const {
    filename,
    lineno,
    colno,
    function: name,
    in_app: inApp,
  } = frame as Record<string, unknown>;
  let url: URL;
  try {
    url = new URL(String(filename));
  } catch {
    return null;
  }
  if (url.origin !== origin || !url.pathname.startsWith("/_next/")) return null;
  return {
    platform: "web:javascript",
    filename: `${origin}${url.pathname}`,
    ...(isInteger(lineno) ? { lineno } : {}),
    ...(isInteger(colno) ? { colno } : {}),
    ...(typeof name === "string" && IDENTIFIER.test(name) ? { function: name } : {}),
    in_app: inApp === true,
  };
}

/** One entry of `$exception_list`, rebuilt from what may be sent. */
function exceptionEntry(entry: unknown, origin: string): Record<string, unknown> {
  const { type, mechanism, stacktrace } = (entry ?? {}) as Record<string, unknown>;
  const m = (mechanism ?? {}) as Record<string, unknown>;
  const frames = Array.isArray((stacktrace as { frames?: unknown } | undefined)?.frames)
    ? (stacktrace as { frames: unknown[] }).frames
    : [];
  return {
    type: typeof type === "string" && ERROR_TYPES.has(type) ? type : "Error",
    value: ERROR_MESSAGE_NOT_SENT,
    mechanism: {
      type: typeof m.type === "string" && MECHANISMS.has(m.type) ? m.type : "generic",
      handled: m.handled === true,
      synthetic: m.synthetic === true,
      ...(isInteger(m.exception_id) ? { exception_id: m.exception_id } : {}),
      ...(isInteger(m.parent_id) ? { parent_id: m.parent_id } : {}),
    },
    stacktrace: {
      type: "raw",
      frames: frames
        .map((f) => bundleFrame(f, origin))
        .filter((f) => f !== null)
        .slice(-MAX_EXCEPTION_FRAMES),
    },
  };
}

/**
 * An error as it may leave the browser: allowed, not cleaned (review of PR #274, round 2). No
 * text of the page's can reach PostHog through it: the message is replaced, the name is a
 * built-in one or `Error`, and the stack keeps only frames from our own bundle, with file,
 * line, column and an identifier-shaped function name. Every other `$exception*` property is
 * dropped. What PostHog learns is where the site breaks, not what was on the page.
 */
function allowException(properties: Record<string, unknown>, origin: string): void {
  const list = properties.$exception_list;
  const level = properties.$exception_level;
  for (const key of Object.keys(properties)) {
    if (key.startsWith("$exception")) delete properties[key];
  }
  if (Array.isArray(list)) {
    properties.$exception_list = list.map((entry) => exceptionEntry(entry, origin));
  }
  if (typeof level === "string" && LEVELS.has(level)) properties.$exception_level = level;
}

/**
 * PostHog's `before_send`: the event as it may leave the browser, or null to send nothing.
 * `location` is the page's (window.location); `documentTitle` its title, used only for a
 * public page.
 */
export function scrubEvent<E extends EventLike>(
  event: E | null,
  location: { origin: string; href: string },
  documentTitle: string,
): E | null {
  if (!event) return null;
  const current = event.properties.$current_url;
  if (!pageSends(location.href)) return null;
  if (typeof current === "string" && current.startsWith(location.origin) && !pageSends(current)) {
    return null;
  }
  // The event itself keeps only these beside `properties` (review of PR #424): no `$set`,
  // `$set_once` or `$unset`, and nothing a later SDK adds there.
  const fields = Object.fromEntries(
    Object.entries(event).filter(([name]) => EVENT_FIELDS.has(name)),
  );
  const named = Object.fromEntries(
    Object.entries(event.properties).filter(([name]) => allowedProperty(name)),
  );
  // Every URL inside any string, at any depth: a referrer, an exception, a stack frame's file.
  const properties = rewriteValue(named, "", (s) => rewriteText(s, location.origin)) as Record<
    string,
    unknown
  >;
  if (event.event === "$exception" || "$exception_list" in properties) {
    allowException(properties, location.origin);
  }
  // The page's title: PostHog sends it as `$title`, and a page view also as `title`.
  const title = analyticsTitle(new URL(location.href).pathname, documentTitle);
  properties.$title = title;
  if ("title" in properties) properties.title = title;
  return { ...fields, properties } as unknown as E;
}
