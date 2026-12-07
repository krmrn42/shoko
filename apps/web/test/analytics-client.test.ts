// @vitest-environment jsdom
/**
 * Issue #259: the real PostHog SDK, as the browser runs it with our configuration. Every
 * request it makes is captured here: where it goes, what it says, and what it leaves on the
 * device.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyticsClient, startAnalytics as Start } from "../lib/analytics/client";
import { ERROR_MESSAGE_NOT_SENT } from "../lib/analytics/pages";

const KEY = "phc_TestProjectKey0123456789";
const LIBRARY = "lib_01JDX4M8Q2W3E4R5T6Y7U8I9O0";

interface Sent {
  url: string;
  headers: Record<string, string>;
  events: { event: string; properties: Record<string, unknown> }[];
  raw: string;
}

let sent: Sent[];
let beacons: unknown[];
/** One SDK for the whole file, as in a browser tab: started once, then navigated. */
let posthog: AnalyticsClient | null = null;

/** The browser's network: every request PostHog makes lands in `sent`. */
async function capture(url: string, init: RequestInit): Promise<Response> {
  const body = Buffer.from(init.body as ArrayBuffer);
  let raw: string;
  try {
    raw = gunzipSync(body).toString("utf8");
  } catch {
    raw = body.toString("utf8");
  }
  const parsed = JSON.parse(raw) as { batch?: Sent["events"] } & Sent["events"][number];
  sent.push({
    url: String(url),
    headers: Object.fromEntries(new Headers(init.headers as HeadersInit)),
    events: parsed.batch ?? [parsed],
    raw,
  });
  return new Response(JSON.stringify({ status: 1 }), { status: 200 });
}

let startAnalytics: typeof Start;

/** The page the browser says the visitor came from. */
const setReferrer = (value: string) =>
  Object.defineProperty(document, "referrer", { value, configurable: true });

beforeAll(async () => {
  // The SDK takes the page's fetch when it loads, as it would in a browser: stub it first.
  vi.stubGlobal("fetch", vi.fn(capture));
  // Without the browser's async CompressionStream the SDK gzips synchronously (its own
  // fallback): the same body, sent within the timer tick, so the test needs no real waiting.
  vi.stubGlobal("CompressionStream", undefined);
  // The visitor came from another site: that is what tells marketing which channel worked.
  setReferrer("https://news.ycombinator.com/");
  ({ startAnalytics } = await import("../lib/analytics/client"));
});
afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  sent = [];
  beacons = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (...args: unknown[]) => beacons.push(args),
  });
});

afterEach(() => {
  // Nothing is ever left on the device: no cookie, no localStorage, no sessionStorage.
  expect(document.cookie).toBe("");
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  expect(beacons).toEqual([]);
  vi.useRealTimers();
  for (const name of ["globalPrivacyControl", "doNotTrack"]) {
    delete (navigator as unknown as Record<string, unknown>)[name];
  }
});

/** Open `path` (the first visit starts PostHog, later ones navigate) and count a page view. */
async function visit(path: string, title: string): Promise<AnalyticsClient> {
  history.replaceState({}, "", path);
  document.title = title;
  posthog ??= startAnalytics(KEY);
  posthog!.capture("$pageview");
  return posthog!;
}

let markers = 0;
const events = () => sent.flatMap((r) => r.events);

/**
 * A marker this test captured: an event by its name, an exception by the public page it was
 * raised on (no property of an exception's own reaches PostHog, and nor does its message).
 */
const isMarker = (e: Sent["events"][number], marker = "test-marker") =>
  e.event.startsWith(marker) || String(e.properties.$pathname ?? "").startsWith(`/${marker}`);

/**
 * Everything PostHog sent since the test began, once it has sent all it holds. PostHog keeps
 * exceptions in a batch of their own, so a marker goes into each batch last, from a public
 * page, and the queues are let run until both markers have arrived.
 */
async function sentEvents(): Promise<Sent["events"]> {
  const marker = `test-marker-${++markers}`;
  const [here, title] = [location.pathname + location.search, document.title];
  history.replaceState({}, "", `/${marker}`);
  document.title = "Shoko";
  posthog!.capture(marker);
  posthog!.captureException(new Error(marker));
  history.replaceState({}, "", here);
  document.title = title;
  // PostHog batches on a timer: advance the clock until both markers have been sent.
  const arrived = () => events().filter((e) => isMarker(e, marker)).length === 2;
  for (let i = 0; i < 100 && !arrived(); i++) {
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(arrived()).toBe(true);
  return events().filter((e) => !isMarker(e));
}

describe("analytics in the browser", () => {
  it("sends a library's page view as its pattern, with no id, no query and no customer title", async () => {
    await visit(`/app/libraries/${LIBRARY}?x=1&utm_source=hn`, "Acme contracts · Shoko");
    const [pageview, ...rest] = await sentEvents();
    expect(rest).toEqual([]);
    expect(pageview!.event).toBe("$pageview");
    expect(pageview!.properties).toMatchObject({
      $current_url: `${location.origin}/app/libraries/[id]?utm_source=hn`,
      $pathname: "/app/libraries/[id]",
      $title: "Library",
      title: "Library",
      distinct_id: "$posthog_cookieless",
      $cookieless_mode: true,
      $process_person_profile: false,
      $referrer: "https://news.ycombinator.com/",
      $referring_domain: "news.ycombinator.com",
    });
    for (const request of sent) {
      // No trailing slash, so Next.js does not answer each batch with a 308 first.
      expect(new URL(request.url).origin).toBe(location.origin);
      expect(new URL(request.url).pathname).toBe("/ingest/e");
      expect(request.raw).not.toContain(LIBRARY);
      expect(request.raw).not.toContain("Acme");
      expect(request.raw).not.toContain("x=1");
      // No credential of ours rides along, and the project key is in the body.
      expect(Object.keys(request.headers)).toEqual(["content-type"]);
    }
  });

  it("keeps a public page's path, title and campaign, and drops the rest of the query", async () => {
    await visit("/pricing?utm_campaign=launch&ref=hn&email=a%40b.c", "Pricing · Shoko");
    const [pageview] = await sentEvents();
    expect(pageview!.properties).toMatchObject({
      $current_url: `${location.origin}/pricing?utm_campaign=launch&ref=hn`,
      $pathname: "/pricing",
      $title: "Pricing · Shoko",
      utm_campaign: "launch",
    });
    for (const request of sent) {
      expect(request.raw).not.toContain("a%40b.c");
      expect(request.raw).not.toContain("a@b.c");
    }
  });

  // Issue #420: the SDK copies ad click ids (gclid, fbclid, ...) out of the link into
  // properties of their own, and keeps them for the rest of the tab. No value of any parameter
  // but utm_* and ref may leave: not from the page, not from an error on it, not from a later
  // page. Every value below starts with CLICK_, so one search of each request finds any of them.
  const CLICKS = "gclid=CLICK_G&fbclid=CLICK_F&msclkid=CLICK_M&xyzclid=CLICK_X&email=CLICK_E";
  const expectNoClickValue = () => {
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) expect(request.raw).not.toContain("CLICK_");
  };

  it("sends no value of a public link's other parameters, then or on a later page, and keeps its campaign", async () => {
    const posthog = await visit(
      `/pricing?${CLICKS}&utm_source=hn&utm_campaign=launch&ref=sidebar`,
      "Pricing · Shoko",
    );
    posthog.captureException(new TypeError("could not load"));
    await visit("/docs", "Docs · Shoko");
    posthog.captureException(new RangeError("later"));
    const sentNow = await sentEvents();
    const at = (event: string, path: string) =>
      sentNow.find((e) => e.event === event && e.properties.$pathname === path)!;
    for (const [event, path] of [
      ["$pageview", "/pricing"],
      ["$exception", "/pricing"],
      ["$pageview", "/docs"],
      ["$exception", "/docs"],
    ] as const) {
      expect(at(event, path), `${event} of ${path}`).toBeDefined();
    }
    expect(at("$pageview", "/pricing").properties).toMatchObject({
      $current_url: `${location.origin}/pricing?utm_source=hn&utm_campaign=launch&ref=sidebar`,
      utm_source: "hn",
      utm_campaign: "launch",
    });
    expect(at("$pageview", "/docs").properties.$current_url).toBe(`${location.origin}/docs`);
    expectNoClickValue();
  });

  it("sends no value of an app link's other parameters, then or on a later page", async () => {
    const posthog = await visit(`/app/libraries/${LIBRARY}?${CLICKS}`, "Acme contracts · Shoko");
    posthog.captureException(new TypeError("could not load"));
    await visit("/app/settings", "Settings · Shoko");
    const sentNow = await sentEvents();
    expect(sentNow.map((e) => e.properties.$pathname)).toEqual(
      expect.arrayContaining(["/app/libraries/[id]", "/app/settings"]),
    );
    expectNoClickValue();
  });

  it("sends no click id the SDK is told to collect, whatever its list holds", async () => {
    posthog!.set_config({ custom_campaign_params: ["xyzclid"] });
    try {
      await visit("/pricing?xyzclid=CLICK_CUSTOM", "Pricing · Shoko");
      expect((await sentEvents()).some((e) => e.properties.$pathname === "/pricing")).toBe(true);
    } finally {
      posthog!.set_config({ custom_campaign_params: [] });
    }
    expectNoClickValue();
  });

  it("sends nothing of the referring page's query, not even the search a visitor came from", async () => {
    setReferrer("https://www.google.com/search?q=CLICK_SEARCH&gclid=CLICK_REF");
    try {
      await visit("/pricing", "Pricing · Shoko");
      // The tab keeps the referrer it opened with, but reads the search engine on every event:
      // the SDK saw this one, and may say which engine it was, not what was searched.
      const [pageview] = await sentEvents();
      expect(pageview!.properties.$search_engine).toBe("google");
    } finally {
      setReferrer("https://news.ycombinator.com/");
    }
    expectNoClickValue();
  });

  for (const path of [
    "/reset-password?token=secret-token",
    "/choose-password?token=secret-token",
    "/accept-invitation/inv_secret",
    "/sign-in?token=secret-token",
  ]) {
    it(`sends nothing from ${path.split("?")[0]}, not even an error`, async () => {
      const posthog = await visit(path, "Reset password · Shoko");
      posthog.captureException(new Error(`failed at ${location.href}`));
      expect(await sentEvents()).toEqual([]);
      for (const request of sent) expect(request.raw).not.toContain("secret");
    });
  }

  it("reports an error by its name and page, without its message", async () => {
    const posthog = await visit(`/app/agents/ag_secret?tab=keys`, "Agent · Shoko");
    posthog.captureException(new RangeError(`could not load ${location.href}`));
    const exception = (await sentEvents()).find((e) => e.event === "$exception")!;
    expect(exception).toBeDefined();
    const text = JSON.stringify(exception);
    expect(text).not.toContain("ag_secret");
    expect(text).not.toContain("tab=keys");
    expect(text).not.toContain("could not load");
    expect(exception.properties).toMatchObject({
      $current_url: `${location.origin}/app/agents/[id]`,
      $title: "Agent",
      $exception_list: [{ type: "RangeError", value: ERROR_MESSAGE_NOT_SENT }],
    });
  });

  // Review of PR #274, Low 2: nothing hooked the page's uncaught errors and rejections, so
  // none was ever reported. These go through window.onerror and onunhandledrejection, the
  // hooks the browser calls, not through captureException.
  it("reports uncaught errors and unhandled rejections by itself, with no text of theirs", async () => {
    await visit(`/app/libraries/${LIBRARY}`, "Acme contracts · Shoko");
    // The page handles it after PostHog has seen it, so the test runner does not count it.
    const handled = (e: Event) => e.preventDefault();
    window.addEventListener("error", handled);
    const uncaught = new Error(`Cannot load /app/libraries/${LIBRARY}?q=x for owner@acme.test`);
    window.dispatchEvent(
      new ErrorEvent("error", {
        error: uncaught,
        message: uncaught.message,
        filename: location.href,
      }),
    );
    // What the browser dispatches; jsdom has no PromiseRejectionEvent of its own.
    const rejection = Object.defineProperties(new Event("unhandledrejection"), {
      reason: { value: new TypeError(`Unexpected token 'h', "handbook c"... is not valid JSON`) },
      [Symbol.toStringTag]: { value: "PromiseRejectionEvent" },
    });
    window.dispatchEvent(rejection);
    window.removeEventListener("error", handled);
    const exceptions = (await sentEvents()).filter((e) => e.event === "$exception");
    expect(exceptions.map((e) => e.properties.$exception_list)).toMatchObject([
      [{ type: "Error", value: ERROR_MESSAGE_NOT_SENT, mechanism: { handled: false } }],
      [
        {
          type: "TypeError",
          value: ERROR_MESSAGE_NOT_SENT,
          mechanism: { handled: false },
        },
      ],
    ]);
    const text = JSON.stringify(exceptions);
    for (const secret of [LIBRARY, "acme", "Acme", "handbook", "q=x"]) {
      expect(text).not.toContain(secret);
    }
    for (const e of exceptions)
      expect(e.properties.$current_url).toBe(`${location.origin}/app/libraries/[id]`);
  });

  it("does not even start with Global Privacy Control or Do Not Track set", async () => {
    Object.defineProperty(navigator, "globalPrivacyControl", { configurable: true, value: true });
    expect(startAnalytics(KEY)).toBeNull();
    delete (navigator as unknown as Record<string, unknown>).globalPrivacyControl;
    Object.defineProperty(navigator, "doNotTrack", { configurable: true, value: "1" });
    expect(startAnalytics(KEY)).toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual([]);
  });
});
