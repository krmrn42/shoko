import { urlCarriesCredential } from "../credential-urls";

/**
 * Issue #259, D31: what an analytics event may say about the page it came from. Runs in the
 * browser, on every event, before PostHog sends it (`before_send`).
 *
 * - The app's pages are sent as their route pattern (`/app/libraries/[id]`) with the route's
 *   own fixed title, never one built from customer data. An app path this table does not
 *   know is sent as `/app/[other]`.
 * - The query is dropped except `utm_*` and `ref`; the fragment always.
 * - A page whose URL carries a credential sends nothing at all.
 * - Public pages (the marketing site, docs) keep their path and title.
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

/** A path inside an error message, after a space, a bracket, a quote or `=`. */
const PATH_IN_TEXT = /(^|[\s([{'"`=:;,])(\/(?!\/)[^\s]*)/g;
const EMAIL = /[^\s@"'`<>()[\]{},;:]+@[^\s@"'`<>()[\]{},;:]+\.[a-z]{2,}/gi;
const QUOTED = /'[^']*'|"[^"]*"|`[^`]*`|\u2018[^\u2019]*\u2019|\u201c[^\u201d]*\u201d/g;
/**
 * What looks like an id or a secret: a UUID, a prefixed id (`lib_...`, `shk_...`), a run of
 * letters and digits with both in it, a long run of either, a long number.
 */
const ID_LIKE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?!utm_)[a-z]{2,10}_[A-Za-z0-9_-]{4,}\b|\b(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{8,}\b|\b[A-Za-z0-9]{20,}\b|\b\d{6,}\b/g;

/**
 * An error message as an event may carry it. URLs as everywhere (`rewriteText`); then a
 * percent-encoded URL goes, a path is cut to its pattern without query or fragment, and
 * addresses, quoted text (where V8 and our code put a value: `reading 'name'`,
 * `"handbook c"... is not valid JSON`) and anything shaped like an id are replaced. Plain words
 * stay, which is why client code never builds a message from customer data (kb/dev-guide.md,
 * "Analytics").
 */
export function scrubMessage(text: string, origin: string): string {
  return scrubMessageText(rewriteText(text, origin));
}

/** `scrubMessage` for a message whose URLs `rewriteText` has already rewritten. */
function scrubMessageText(text: string): string {
  return text
    .replace(ENCODED_URL_IN_TEXT, "[url]")
    .replace(EMAIL, "[email]")
    .replace(QUOTED, (q) => `${q[0]}\u2026${q[q.length - 1]}`)
    .replace(PATH_IN_TEXT, (_m, before: string, path: string) => {
      const trailing = TRAILING.exec(path)?.[0] ?? "";
      const bare = path.slice(0, path.length - trailing.length).split(/[?#]/)[0]!;
      return `${before}${analyticsPath(bare)}${trailing}`;
    })
    .replace(ID_LIKE, "[id]");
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

interface EventLike {
  properties: Record<string, unknown>;
  $set?: unknown;
  $set_once?: unknown;
}

/**
 * The message fields of an `$exception` event, each scrubbed like `scrubMessage` (their URLs
 * are already rewritten: rewriting twice would read a pattern's `]` as trailing punctuation).
 */
function scrubException(properties: Record<string, unknown>): void {
  const message = (v: unknown) => (typeof v === "string" ? scrubMessageText(v) : v);
  if ("$exception_message" in properties) {
    properties.$exception_message = message(properties.$exception_message);
  }
  if (Array.isArray(properties.$exception_values)) {
    properties.$exception_values = properties.$exception_values.map(message);
  }
  if (Array.isArray(properties.$exception_list)) {
    properties.$exception_list = properties.$exception_list.map((entry: unknown) =>
      entry && typeof entry === "object" && "value" in entry
        ? { ...entry, value: message(entry.value) }
        : entry,
    );
  }
  // Breadcrumbs the SDK can attach to an error; we add none, so nothing there is ours to send.
  delete properties.$exception_steps;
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
  const { $set: _set, $set_once: _setOnce, ...rest } = event;
  // Every URL inside any string, at any depth: a referrer, an exception, a stack frame's file.
  const properties = rewriteValue(event.properties, "", (s) =>
    rewriteText(s, location.origin),
  ) as Record<string, unknown>;
  scrubException(properties);
  // The page's title: PostHog sends it as `$title`, and a page view also as `title`.
  const title = analyticsTitle(new URL(location.href).pathname, documentTitle);
  properties.$title = title;
  if ("title" in properties) properties.title = title;
  return { ...rest, properties } as E;
}
