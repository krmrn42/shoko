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
  ERROR_MESSAGE_NOT_SENT,
  EVENT_PROPERTIES,
  MAX_EXCEPTION_FRAMES,
  scrubEvent,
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

  // Issue #420: the SDK copies campaign and click parameters out of the link into properties
  // of their own, keeps them for the rest of the tab, and its list grows with each release. So
  // an event keeps only the properties `EVENT_PROPERTIES` names, and `utm_*`.
  it("keeps only the properties it names and utm_*, whatever else the SDK adds", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}/pricing?utm_source=hn&ref=sidebar&gclid=G`,
        $pathname: "/pricing",
        $browser: "Chrome",
        $lib: "web",
        distinct_id: "$posthog_cookieless",
        $cookieless_mode: true,
        $process_person_profile: false,
        $search_engine: "google",
        utm_source: "hn",
        utm_medium: null,
        // Click ids the SDK knows, one it was told to collect, a search keyword from the
        // referrer, and the same values under the SDK's own prefixes.
        gclid: "G",
        fbclid: "F",
        msclkid: "M",
        xyzclid: "X",
        ph_keyword: "salary review",
        $session_entry_gclid: "G",
        $initial_gclid: "G",
        $session_entry_url: `${ORIGIN}/pricing?gclid=G`,
        $set_once: { $initial_gclid: "G" },
        // A property no code of ours names.
        note: "anything",
      },
    };
    const scrubbed = scrubEvent(
      event,
      at("/pricing?utm_source=hn&ref=sidebar&gclid=G"),
      "Pricing",
    )!;
    expect(scrubbed.properties).toEqual({
      $current_url: `${ORIGIN}/pricing?utm_source=hn&ref=sidebar`,
      $pathname: "/pricing",
      $browser: "Chrome",
      $lib: "web",
      distinct_id: "$posthog_cookieless",
      $cookieless_mode: true,
      $process_person_profile: false,
      $search_engine: "google",
      utm_source: "hn",
      utm_medium: null,
      $title: "Pricing",
    });
  });

  // Review of PR #424: the same rule for the event itself, so a field a later SDK puts beside
  // `properties` is dropped too, not sent because nobody caught it.
  it("keeps only the event's uuid, name, time and properties", () => {
    const event = {
      uuid: "01a24db1-9292-7960-a4a8-09961a5e2979",
      event: "$pageview",
      timestamp: "2026-12-06T23:30:12.754Z",
      properties: { $current_url: `${ORIGIN}/pricing?gclid=G`, $pathname: "/pricing" },
      $set: { gclid: "G" },
      $set_once: { $initial_gclid: "G" },
      $unset: ["gclid"],
      extra: { gclid: "CLICK_TOP" },
    };
    const scrubbed = scrubEvent(event, at("/pricing?gclid=G"), "Pricing")!;
    expect(scrubbed).toEqual({
      uuid: "01a24db1-9292-7960-a4a8-09961a5e2979",
      event: "$pageview",
      timestamp: "2026-12-06T23:30:12.754Z",
      properties: { $current_url: `${ORIGIN}/pricing`, $pathname: "/pricing", $title: "Pricing" },
    });
  });

  // Review of PR #419 by merge-gate (F12): the privacy page lists what an event may contain, and
  // nothing else ties that list to this one. Any change here must change the page too.
  it("sends exactly the properties the privacy page names", () => {
    expect(
      [...EVENT_PROPERTIES].sort(),
      "A change to EVENT_PROPERTIES must also change apps/web/content/pages/privacy.md, " +
        'section "Analytics", which names every property an event may carry; then update this list.',
    ).toEqual(
      [
        "$browser",
        "$browser_language",
        "$browser_language_prefix",
        "$browser_version",
        "$config_defaults",
        "$cookieless_mode",
        "$current_url",
        "$device",
        "$device_id",
        "$device_type",
        "$exception_level",
        "$exception_list",
        "$host",
        "$initialization_time",
        "$insert_id",
        "$is_identified",
        "$lib",
        "$lib_custom_api_host",
        "$lib_rate_limit_remaining_tokens",
        "$lib_version",
        "$os",
        "$os_version",
        "$pageview_id",
        "$pathname",
        "$prev_pageview_duration",
        "$prev_pageview_id",
        "$prev_pageview_last_content",
        "$prev_pageview_last_content_percentage",
        "$prev_pageview_last_scroll",
        "$prev_pageview_last_scroll_percentage",
        "$prev_pageview_max_content",
        "$prev_pageview_max_content_percentage",
        "$prev_pageview_max_scroll",
        "$prev_pageview_max_scroll_percentage",
        "$prev_pageview_pathname",
        "$process_person_profile",
        "$raw_user_agent",
        "$referrer",
        "$referring_domain",
        "$screen_height",
        "$screen_width",
        "$sdk_debug_extensions_init_method",
        "$sdk_debug_extensions_init_time_ms",
        "$sdk_debug_retry_queue_size",
        "$sdk_dist_channel",
        "$search_engine",
        "$time",
        "$timezone",
        "$timezone_offset",
        "$title",
        "$viewport_height",
        "$viewport_width",
        "$webview_app",
        "$webview_app_version",
        "distinct_id",
        "title",
        "token",
      ].sort(),
    );
  });

  it("names only properties that carry no value of a query parameter but utm_* and ref", () => {
    for (const name of EVENT_PROPERTIES) {
      expect(name).not.toMatch(/^(\$initial_|\$session_entry_)|clid|keyword|campaign|^utm_/i);
    }
  });

  it("rewrites our URLs in every property it keeps", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}/app/agents/ag_secret`,
        $initial_current_url: `${ORIGIN}/app/agents/ag_secret?tab=keys`,
        $session_entry_pathname: "/app/agents/ag_secret",
        $prev_pageview_pathname: "/app/members/m_secret",
        $raw_user_agent: `Bot/1.0 (+${ORIGIN}/app/agents/ag_secret?x=1)`,
        $viewport_width: 2,
        $device_id: null,
      },
    };
    const scrubbed = scrubEvent(event, at("/app/agents/ag_secret"), "")!;
    expect(JSON.stringify(scrubbed)).not.toContain("secret");
    expect(scrubbed.properties).toEqual({
      $current_url: `${ORIGIN}/app/agents/[id]`,
      $prev_pageview_pathname: "/app/members/[id]",
      $raw_user_agent: `Bot/1.0 (+${ORIGIN}/app/agents/[id])`,
      $viewport_width: 2,
      $device_id: null,
      $title: "Agent",
    });
  });

  it("rewrites the page's own URL whole, wherever the browser left brackets unencoded", () => {
    const href = `/app/libraries/${LIBRARY}?x=1&q=contracts(ACME_SECRET_Q)#tab(ACME_SECRET_FRAG)`;
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}${href}`,
        // The fragment ends in a bracket, put back after the rewritten URL.
        $raw_user_agent: `opened ${ORIGIN}${href} from ${encodeURIComponent(`${ORIGIN}${href}`)}.`,
      },
    };
    const scrubbed = scrubEvent(event, at(href), "")!;
    expect(JSON.stringify(scrubbed)).not.toMatch(/SECRET|contracts|tab|x=1/);
    expect(scrubbed.properties).toMatchObject({
      $current_url: `${ORIGIN}/app/libraries/[id]`,
      $raw_user_agent: `opened ${ORIGIN}/app/libraries/[id]) from ${encodeURIComponent(`${ORIGIN}/app/libraries/[id]`)}).`,
    });
  });

  it("sends another site's referrer as its origin only", () => {
    const event = {
      event: "$pageview",
      properties: {
        $current_url: `${ORIGIN}/docs`,
        $referrer: "https://intranet.acme.example/projects/secret-merger?id=42",
        $referring_domain: "intranet.acme.example",
      },
    };
    expect(scrubEvent(event, at("/docs"), "Docs")!.properties).toEqual({
      $current_url: `${ORIGIN}/docs`,
      $referrer: "https://intranet.acme.example/",
      $referring_domain: "intranet.acme.example",
      $title: "Docs",
    });
  });

  describe("an error", () => {
    const CHUNK = `${ORIGIN}/_next/static/chunks/0kok75l8htu5p.js`;
    const exception = (entry: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      event: "$exception",
      properties: {
        $current_url: `${ORIGIN}/app/libraries/${LIBRARY}?q=salary`,
        $exception_list: [entry],
        $exception_level: "error",
        ...extra,
      },
    });
    const sent = (entry: Record<string, unknown>, extra?: Record<string, unknown>) =>
      scrubEvent(exception(entry, extra), at(`/app/libraries/${LIBRARY}`), "")!;
    const entryOf = (e: ReturnType<typeof sent>) =>
      (e.properties.$exception_list as Record<string, unknown>[])[0]!;

    // Review of PR #274, round 2, Low: what real browsers put in an error, after cleaning,
    // still carried the page's text. Nothing of the message goes now, whatever it says.
    it.each([
      [
        "V8 puts a value unquoted",
        "TypeError",
        `Cannot use 'in' operator to search for 'x' in Acme Payroll Q3 review`,
      ],
      [
        "a regular expression from data",
        "SyntaxError",
        "Invalid regular expression: /Acme Payroll (/: Unterminated group",
      ],
      [
        "a rejected string",
        "UnhandledRejection",
        "Non-Error promise rejection captured with value: Acme Payroll Q3 review not found",
      ],
      [
        "our URL without a scheme",
        "Error",
        "load stillshoko.com/app/libraries/x?q=salary+review failed",
      ],
      ["an encoded address", "Error", "owner%40acme.test owner@acme.\u0440\u0444"],
      [
        "V8 iterator and BigInt messages",
        "TypeError",
        "Iterator value Acme Payroll is not an entry object; Cannot convert Acme Payroll to a BigInt",
      ],
      ["Firefox's URL message", "TypeError", "URL constructor: Acme Payroll is not a valid URL."],
      ["a quote inside a quoted value", "Error", "'O'Brien Payroll' not found"],
    ])("sends no text of its message: %s", (_name, type, value) => {
      const scrubbed = sent({ type, value, mechanism: { type: "onerror", handled: false } });
      expect(entryOf(scrubbed)).toMatchObject({ type, value: ERROR_MESSAGE_NOT_SENT });
      expect(JSON.stringify(scrubbed)).not.toMatch(/Acme|Payroll|Brien|salary|owner/);
    });

    it("names it only by a built-in error name, otherwise Error", () => {
      expect(entryOf(sent({ type: "Acme Payroll Library", value: "x" })).type).toBe("Error");
      expect(entryOf(sent({ type: "ChunkLoadError", value: "x" })).type).toBe("ChunkLoadError");
      expect(entryOf(sent({ value: "x" })).type).toBe("Error");
    });

    it("keeps only our own bundle's frames: file, line, column and an identifier", () => {
      const frames = [
        { filename: "https://cdn.example/x.js", function: "f", lineno: 1, colno: 1 },
        { filename: `${ORIGIN}/app/libraries/${LIBRARY}`, function: "inline", lineno: 2 },
        { filename: "chrome-extension://abc/content.js", function: "g", lineno: 3 },
        {
          filename: `${CHUNK}?dpl=1`,
          function: "Acme Payroll()",
          lineno: 4,
          colno: 5,
          in_app: true,
          abs_path: "x",
          context_line: "const a = 'Acme'",
        },
        { filename: CHUNK, function: "LibraryPage.render", lineno: 6, colno: 7 },
        "not a frame",
        { filename: 42 },
      ];
      const scrubbed = sent({ type: "TypeError", value: "x", stacktrace: { type: "raw", frames } });
      expect(entryOf(scrubbed).stacktrace).toEqual({
        type: "raw",
        frames: [
          { platform: "web:javascript", filename: CHUNK, lineno: 4, colno: 5, in_app: true },
          {
            platform: "web:javascript",
            filename: CHUNK,
            lineno: 6,
            colno: 7,
            function: "LibraryPage.render",
            in_app: false,
          },
        ],
      });
    });

    it(`keeps the ${MAX_EXCEPTION_FRAMES} frames nearest the throw`, () => {
      const frames = Array.from({ length: 50 }, (_, i) => ({ filename: CHUNK, lineno: i }));
      const kept = (
        entryOf(sent({ value: "x", stacktrace: { frames } })).stacktrace as {
          frames: { lineno: number }[];
        }
      ).frames;
      expect(kept).toHaveLength(MAX_EXCEPTION_FRAMES);
      expect(kept.at(-1)!.lineno).toBe(49);
    });

    it("keeps how it was caught and its level, and drops every other $exception property", () => {
      const scrubbed = sent(
        {
          type: "Error",
          value: "x",
          mechanism: {
            type: "onunhandledrejection",
            handled: true,
            synthetic: true,
            exception_id: 0,
            data: "Acme",
          },
        },
        {
          $exception_message: "Acme Payroll",
          $exception_values: ["Acme Payroll"],
          $exception_types: ["Acme"],
          $exception_steps: [{ $message: "opened Acme handbook" }],
          $exception_personURL: "https://eu.posthog.com/person/x",
        },
      );
      expect(scrubbed.properties).toEqual({
        $current_url: `${ORIGIN}/app/libraries/[id]`,
        $exception_level: "error",
        $exception_list: [
          {
            type: "Error",
            value: ERROR_MESSAGE_NOT_SENT,
            mechanism: {
              type: "onunhandledrejection",
              handled: true,
              synthetic: true,
              exception_id: 0,
            },
            stacktrace: { type: "raw", frames: [] },
          },
        ],
        $title: "Library",
      });
      expect(
        sent({ value: "x", mechanism: { type: "Acme" } }, { $exception_level: "Acme" }).properties,
      ).toMatchObject({ $exception_list: [{ mechanism: { type: "generic" } }] });
      expect(sent({ value: "x" }, { $exception_level: "Acme" }).properties).not.toHaveProperty(
        "$exception_level",
      );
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
