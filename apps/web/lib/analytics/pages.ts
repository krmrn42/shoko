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

/** One of our URLs as an event may name it; any other site's URL as it is. */
export function rewriteUrl(value: string, origin: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.origin !== origin) return value;
  const kept = new URLSearchParams();
  for (const [name, v] of url.searchParams) {
    if (name.startsWith("utm_") || name === "ref") kept.append(name, v);
  }
  const query = kept.size ? `?${kept}` : "";
  return `${url.origin}${analyticsPath(url.pathname)}${query}`;
}

/** Whether the page at `href` may send anything at all. */
export function pageSends(href: string): boolean {
  const url = new URL(href);
  return (
    !urlCarriesCredential(url.pathname, url.search) &&
    !SILENT_PATHS.includes(url.pathname.replace(/\/+$/, ""))
  );
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every value of an event, with our URLs in any string and every `*pathname` rewritten. */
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
  // Every occurrence of one of our URLs inside any string: a referrer, an exception message,
  // a stack frame's file.
  const ours = new RegExp(`${escapeRegExp(location.origin)}[^\\s"'<>()\\[\\]{}\\\\]*`, "g");
  const rewrite = (s: string) => s.replace(ours, (url) => rewriteUrl(url, location.origin));
  const { $set: _set, $set_once: _setOnce, ...rest } = event;
  const properties = rewriteValue(event.properties, "", rewrite) as Record<string, unknown>;
  // The page's title: PostHog sends it as `$title`, and a page view also as `title`.
  const title = analyticsTitle(new URL(location.href).pathname, documentTitle);
  properties.$title = title;
  if ("title" in properties) properties.title = title;
  return { ...rest, properties } as E;
}
