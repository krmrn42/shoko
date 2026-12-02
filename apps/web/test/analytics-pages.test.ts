/**
 * Issue #259: what an analytics event may say about the page it came from. Nothing private
 * leaves: no id in a path, no query but `utm_*` and `ref`, no title built from customer data,
 * and nothing at all from a URL that carries a credential.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PRIVATE_ROUTES,
  analyticsPath,
  pageSends,
  rewriteUrl,
  scrubEvent,
  scrubMessage,
} from "../lib/analytics/pages";

const ORIGIN = "https://stillshoko.com";
const LIBRARY = "lib_01JDX4M8Q2W3E4R5T6Y7U8I9O0";

describe("analyticsPath", () => {
  it("replaces every id under /app with its route pattern", () => {
    expect(analyticsPath(`/app/libraries/${LIBRARY}`)).toBe("/app/libraries/[id]");
    expect(analyticsPath("/app/agents/ag_7")).toBe("/app/agents/[id]");
    expect(analyticsPath("/app/groups/g-1")).toBe("/app/groups/[id]");
    expect(analyticsPath("/app/members/m_1")).toBe("/app/members/[id]");
    expect(analyticsPath("/accept-invitation/inv_1")).toBe("/accept-invitation/[id]");
  });

  it("keeps the app's fixed pages, preferring a fixed segment to an id", () => {
    for (const path of [
      "/app",
      "/app/libraries",
      "/app/libraries/new",
      "/app/libraries/new/github",
      "/app/libraries/new/connection",
      "/app/settings/billing",
    ]) {
      expect(analyticsPath(path), path).toBe(path);
    }
    expect(analyticsPath("/app/libraries/")).toBe("/app/libraries");
  });

  it("hides any app path it does not know, rather than guess which segment is an id", () => {
    expect(analyticsPath(`/app/libraries/${LIBRARY}/runs/r_1`)).toBe("/app/[other]");
    expect(analyticsPath("/app/billing/anything")).toBe("/app/[other]");
    expect(analyticsPath("/app/acme-docs")).toBe("/app/[other]");
  });

  it("keeps public pages as they are", () => {
    for (const path of [
      "/",
      "/pricing",
      "/docs/quickstart",
      "/privacy",
      "/changelog",
      "/sign-in",
    ]) {
      expect(analyticsPath(path), path).toBe(path);
    }
  });
});

describe("rewriteUrl", () => {
  it("drops the query except utm_* and ref, and the fragment", () => {
    expect(rewriteUrl(`${ORIGIN}/app/libraries/${LIBRARY}?x=1`, ORIGIN)).toBe(
      `${ORIGIN}/app/libraries/[id]`,
    );
    expect(
      rewriteUrl(
        `${ORIGIN}/?utm_source=hn&utm_campaign=launch&ref=producthunt&email=a%40b.c#top`,
        ORIGIN,
      ),
    ).toBe(`${ORIGIN}/?utm_source=hn&utm_campaign=launch&ref=producthunt`);
    expect(rewriteUrl(`${ORIGIN}/sign-in?next=%2Fapp%2Flibraries%2F${LIBRARY}`, ORIGIN)).toBe(
      `${ORIGIN}/sign-in`,
    );
  });

  it("leaves a credential URL with no credential in it", () => {
    expect(rewriteUrl(`${ORIGIN}/reset-password?token=secret`, ORIGIN)).toBe(
      `${ORIGIN}/reset-password`,
    );
    expect(rewriteUrl(`${ORIGIN}/accept-invitation/inv_secret`, ORIGIN)).toBe(
      `${ORIGIN}/accept-invitation/[id]`,
    );
  });

  it("rebuilds our URL whole, so nothing after a bracket, quote or backtick survives (review Low 3)", () => {
    expect(
      rewriteUrl(
        `${ORIGIN}/app/libraries/${LIBRARY}?x=1&q=contracts(ACME_SECRET_Q)#tab(ACME_SECRET_FRAG)`,
        ORIGIN,
      ),
    ).toBe(`${ORIGIN}/app/libraries/[id]`);
    expect(
      rewriteUrl(`${ORIGIN}/sign-in?callbackURL=/app/libraries/${LIBRARY}&x[]=1`, ORIGIN),
    ).toBe(`${ORIGIN}/sign-in`);
    expect(rewriteUrl(`${ORIGIN}/docs?utm_source=a{b}&q=\`secret\`'x'`, ORIGIN)).toBe(
      `${ORIGIN}/docs?utm_source=a%7Bb%7D`,
    );
  });

  it("cuts another site's URL to its origin: no referring page's path or query", () => {
    expect(rewriteUrl("https://news.ycombinator.com/", ORIGIN)).toBe(
      "https://news.ycombinator.com/",
    );
    expect(
      rewriteUrl("https://intranet.acme.example/projects/secret-merger?id=42#notes", ORIGIN),
    ).toBe("https://intranet.acme.example/");
  });

  it("leaves a string that is not a URL", () => {
    expect(rewriteUrl("$direct", ORIGIN)).toBe("$direct");
  });
});

describe("scrubMessage", () => {
  it.each([
    ["Cannot load /app/libraries/lib_SECRETID?q=x", "Cannot load /app/libraries/[id]"],
    [`see ${ORIGIN}/app/agents/abc?k=1#x(y)).`, `see ${ORIGIN}/app/agents/[id])).`],
    [
      "visit https://react.dev/errors/418?args[]=Acme%20secret for the full message",
      "visit https://react.dev/ for the full message",
    ],
    [
      `bad redirect ${encodeURIComponent(`${ORIGIN}/app/libraries/lib_SECRETID`)}`,
      "bad redirect [url]",
    ],
    [
      "Cannot read properties of undefined (reading 'name')",
      "Cannot read properties of undefined (reading '\u2026')",
    ],
    ["typed \u201cAcme handbook\u201d and `heron`", "typed \u201c\u2026\u201d and `\u2026`"],
    [
      "sync of /api/libraries/9b3471e6-4585-43df-8072-7f8e56f2c74b/sync failed",
      "sync of /api/libraries/[id]/sync failed",
    ],
    [
      "user zV3kq9TtR2mN8pL1xY4wB6cD0eF7gH5j, key shk_abcdef, order 12345678",
      "user [id], key [id], order [id]",
    ],
    ["NEXT_REDIRECT;replace;/app/members/m1;307;", "NEXT_REDIRECT;replace;/app/members/[id];"],
    ["Minified React error #418", "Minified React error #418"],
    [
      `failed at ${ORIGIN}/pricing?utm_source=hn&q=contracts(ACME)`,
      `failed at ${ORIGIN}/pricing?utm_source=hn)`,
    ],
    ["TypeError: x.map is not a function", "TypeError: x.map is not a function"],
    ["Failed to fetch", "Failed to fetch"],
  ])("%s", (message, scrubbed) => {
    expect(scrubMessage(message, ORIGIN)).toBe(scrubbed);
  });
});

describe("pageSends", () => {
  it("sends nothing from a page whose URL carries a credential, the same list as the request log", () => {
    for (const path of [
      "/accept-invitation/inv_1",
      "/choose-password?token=abc",
      "/choose-password",
      "/reset-password?token=abc",
      "/reset-password",
      "/api/auth/verify-email?token=abc&callbackURL=%2Fapp",
      "/sign-in?token=abc",
      "/app/libraries?x=1&token=abc",
      "/api/auth/callback/google?code=c&state=s",
      "/api/github/callback?code=c&state=s",
      "/api/connections/fake/callback?code=c&state=s",
    ]) {
      expect(pageSends(`${ORIGIN}${path}`), path).toBe(false);
    }
  });

  it("sends from every other page", () => {
    for (const path of ["/", "/pricing", "/sign-up", "/app", `/app/libraries/${LIBRARY}?x=1`]) {
      expect(pageSends(`${ORIGIN}${path}`), path).toBe(true);
    }
  });
});

describe("scrubEvent", () => {
  const at = (href: string) => ({ origin: ORIGIN, href: `${ORIGIN}${href}` });

  it("turns a page view of a library into its pattern, with the route's own title", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}/app/libraries/${LIBRARY}?x=1`,
        $pathname: `/app/libraries/${LIBRARY}`,
        $host: "stillshoko.com",
        $title: "Acme customer contracts · Shoko",
        title: "Acme customer contracts · Shoko",
        $referrer: `${ORIGIN}/app/libraries?created=${LIBRARY}`,
        $referring_domain: "stillshoko.com",
        $browser: "Chrome",
      },
      $set: { $current_url: `${ORIGIN}/app/libraries/${LIBRARY}` },
      $set_once: { $initial_pathname: `/app/libraries/${LIBRARY}` },
    };
    const scrubbed = scrubEvent(event, at(`/app/libraries/${LIBRARY}?x=1`), "ignored")!;
    expect(scrubbed.properties).toEqual({
      $current_url: `${ORIGIN}/app/libraries/[id]`,
      $pathname: "/app/libraries/[id]",
      $host: "stillshoko.com",
      $title: "Library",
      title: "Library",
      $referrer: `${ORIGIN}/app/libraries`,
      $referring_domain: "stillshoko.com",
      $browser: "Chrome",
    });
    expect(scrubbed).not.toHaveProperty("$set");
    expect(scrubbed).not.toHaveProperty("$set_once");
    expect(JSON.stringify(scrubbed)).not.toContain(LIBRARY);
  });

  it("rewrites our URLs wherever they appear, at any depth (exceptions, initial properties)", () => {
    const event = {
      event: "$exception",
      properties: {
        $current_url: `${ORIGIN}/app/agents/ag_secret`,
        $initial_current_url: `${ORIGIN}/app/agents/ag_secret?tab=keys`,
        $session_entry_pathname: "/app/agents/ag_secret",
        $prev_pageview_pathname: "/app/members/m_secret",
        $exception_list: [
          {
            value: `Failed to load ${ORIGIN}/app/agents/ag_secret?x=1 (see ${ORIGIN}/app/members/m_secret)`,
            stacktrace: {
              frames: [{ filename: `${ORIGIN}/app/agents/ag_secret`, lineno: 1 }],
            },
          },
        ],
        count: 2,
        nothing: null,
      },
    };
    const text = JSON.stringify(scrubEvent(event, at("/app/agents/ag_secret"), ""));
    expect(text).not.toContain("secret");
    expect(text).toContain(
      `Failed to load ${ORIGIN}/app/agents/[id] (see ${ORIGIN}/app/members/[id])`,
    );
    expect(text).toContain(`"filename":"${ORIGIN}/app/agents/[id]"`);
    expect(text).toContain('"$prev_pageview_pathname":"/app/members/[id]"');
    expect(text).toContain('"count":2');
  });

  it("rewrites the page's own URL whole, wherever the browser left brackets unencoded", () => {
    const href = `/app/libraries/${LIBRARY}?x=1&q=contracts(ACME_SECRET_Q)#tab(ACME_SECRET_FRAG)`;
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}${href}`,
        $initial_current_url: `${ORIGIN}${href}`,
        // The fragment ends in a bracket, put back after the rewritten URL.
        note: `opened ${ORIGIN}${href} from ${encodeURIComponent(`${ORIGIN}${href}`)}.`,
      },
    };
    const scrubbed = scrubEvent(event, at(href), "")!;
    expect(JSON.stringify(scrubbed)).not.toMatch(/SECRET|contracts|tab|x=1/);
    expect(scrubbed.properties).toMatchObject({
      $current_url: `${ORIGIN}/app/libraries/[id]`,
      $initial_current_url: `${ORIGIN}/app/libraries/[id]`,
      note: `opened ${ORIGIN}/app/libraries/[id]) from ${encodeURIComponent(`${ORIGIN}/app/libraries/[id]`)}).`,
    });
  });

  it("sends another site's referrer as its origin only", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}/docs`,
        $referrer: "https://intranet.acme.example/projects/secret-merger?id=42",
        $initial_referrer: "https://intranet.acme.example/projects/secret-merger?id=42",
        $referring_domain: "intranet.acme.example",
      },
    };
    expect(scrubEvent(event, at("/docs"), "Docs")!.properties).toEqual({
      $current_url: `${ORIGIN}/docs`,
      $referrer: "https://intranet.acme.example/",
      $initial_referrer: "https://intranet.acme.example/",
      $referring_domain: "intranet.acme.example",
      $title: "Docs",
    });
  });

  it("scrubs an error's message, and drops breadcrumbs we never add", () => {
    const event = {
      event: "$exception",
      properties: {
        $current_url: `${ORIGIN}/app/libraries/${LIBRARY}`,
        $exception_list: [
          {
            type: "Error",
            value: "Cannot load /app/libraries/lib_SECRETID?q=x for owner@acme.test",
            stacktrace: {
              frames: [{ filename: `${ORIGIN}/_next/static/chunks/0kok75l8htu5p.js` }],
            },
          },
          "not an entry",
        ],
        $exception_message: `Unexpected token 'h', "handbook c"... is not valid JSON`,
        $exception_values: ["Library 9b3471e6-4585-43df-8072-7f8e56f2c74b not found", 3],
        $exception_steps: [{ $message: "opened Acme handbook" }],
      },
    };
    const scrubbed = scrubEvent(event, at(`/app/libraries/${LIBRARY}`), "")!;
    expect(scrubbed.properties).toEqual({
      $current_url: `${ORIGIN}/app/libraries/[id]`,
      $exception_list: [
        {
          type: "Error",
          value: "Cannot load /app/libraries/[id] for [email]",
          stacktrace: { frames: [{ filename: `${ORIGIN}/_next/static/chunks/0kok75l8htu5p.js` }] },
        },
        "not an entry",
      ],
      $exception_message: "Unexpected token '\u2026', \"\u2026\"... is not valid JSON",
      $exception_values: ["Library [id] not found", 3],
      $title: "Library",
    });
  });

  it("keeps a public page's own title, and another site's referrer", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}/pricing?utm_source=reddit`,
        $pathname: "/pricing",
        $title: "Pricing · Shoko",
        $referrer: "https://www.reddit.com/",
      },
    };
    expect(
      scrubEvent(event, at("/pricing?utm_source=reddit"), "Pricing · Shoko")!.properties,
    ).toEqual({
      $current_url: `${ORIGIN}/pricing?utm_source=reddit`,
      $pathname: "/pricing",
      $title: "Pricing · Shoko",
      $referrer: "https://www.reddit.com/",
    });
  });

  it("drops every event of a page that carries a credential, whatever the event says", () => {
    const event = { event: "$pageview", properties: { $current_url: `${ORIGIN}/sign-in` } };
    expect(scrubEvent(event, at("/reset-password?token=abc"), "")).toBeNull();
    expect(
      scrubEvent(
        { event: "$pageview", properties: { $current_url: `${ORIGIN}/accept-invitation/i` } },
        at("/sign-in"),
        "",
      ),
    ).toBeNull();
    expect(scrubEvent(null, at("/"), "")).toBeNull();
  });
});

/** Every page of the app and of sign-in, as its route pattern, with its static title. */
function pagesOnDisk(): { pattern: string; title: string | null }[] {
  const root = new URL("../app", import.meta.url).pathname;
  const found: { pattern: string; title: string | null }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name === "page.tsx") {
        const segments = relative(root, dir)
          .split(sep)
          .filter((s) => s && !/^\(.*\)$/.test(s));
        const group = relative(root, dir).split(sep)[0];
        if (group !== "(app)" && group !== "(auth)") continue;
        const source = readFileSync(path, "utf8");
        found.push({
          pattern: `/${segments.join("/")}`,
          title: /export const metadata = \{ title: "([^"]+)"/.exec(source)?.[1] ?? null,
        });
      }
    }
  };
  walk(root);
  return found;
}

describe("PRIVATE_ROUTES", () => {
  it("names every page of the app and of sign-in, with the title the page itself has", () => {
    const pages = pagesOnDisk();
    expect(pages.length).toBeGreaterThan(20);
    const table = new Map(PRIVATE_ROUTES.map((r) => [r.pattern, r.title]));
    for (const page of pages) {
      expect(table.has(page.pattern), page.pattern).toBe(true);
      // A page whose title is built per request (auth-error) is given a fixed one here.
      if (page.title) expect(table.get(page.pattern), page.pattern).toBe(page.title);
      // A page with an id in its path is sent as its pattern.
      expect(analyticsPath(page.pattern.replace(/\[[^\]]+\]/g, "x_1"))).toBe(page.pattern);
    }
    expect(PRIVATE_ROUTES.map((r) => r.pattern).sort()).toEqual(pages.map((p) => p.pattern).sort());
  });

  it("gives every private page a title without customer data", () => {
    for (const { pattern } of PRIVATE_ROUTES) {
      const scrubbed = scrubEvent(
        { event: "$pageview", properties: { $title: "Acme secret" } },
        { origin: ORIGIN, href: `${ORIGIN}${pattern.replace(/\[id\]/g, "x")}` },
        "Acme secret",
      );
      if (scrubbed) expect(scrubbed.properties.$title, pattern).not.toContain("Acme");
    }
  });
});
