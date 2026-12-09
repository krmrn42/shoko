/**
 * Issue #262: what the privacy and subprocessors pages say about analytics is what the code
 * does (D31). Each claim a reader can check is held here against the function that makes it
 * true, so a change to the analytics code that makes a page untrue fails until the page says
 * so too.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POSTHOG_EU_INGEST_HOST } from "@shoko/config/analytics";
import { ANALYTICS_PATH, analyticsAllowed, startAnalytics } from "../lib/analytics/client";
import { ERROR_MESSAGE_NOT_SENT, PRIVATE_ROUTES, rewriteUrl } from "../lib/analytics/pages";

const pages = path.resolve(import.meta.dirname, "..", "content", "pages");
const read = (name: string) => readFileSync(path.join(pages, `${name}.md`), "utf8");
const privacy = read("privacy");
const subprocessors = read("subprocessors");

/** The text of one `## ` section of a page, without its heading. */
function section(page: string, heading: string): string {
  const start = page.indexOf(`\n## ${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const rest = page.slice(start + heading.length + 5);
  const end = rest.indexOf("\n## ");
  return end === -1 ? rest : rest.slice(0, end);
}

const ORIGIN = "https://stillshoko.com";

/** A stand-in for the browser window `analyticsAllowed` reads the privacy signals from. */
const browser = (signals: { gpc?: boolean; dnt?: string; windowDnt?: string }) =>
  ({
    navigator: { globalPrivacyControl: signals.gpc, doNotTrack: signals.dnt ?? null },
    doNotTrack: signals.windowDnt ?? null,
  }) as unknown as Window;

describe("the privacy page's analytics section", () => {
  const analytics = section(privacy, "Analytics");

  it("says what an error is sent with instead of its message", () => {
    expect(analytics).toContain(`"${ERROR_MESSAGE_NOT_SENT}"`);
  });

  it("keeps only utm_* and ref of the query, and nothing after #, as it says", () => {
    expect(analytics).toContain("only `utm_*` tags and `ref` are kept, and nothing after `#`");
    expect(rewriteUrl(`${ORIGIN}/pricing?utm_source=a&email=b&ref=c#top`, ORIGIN)).toBe(
      `${ORIGIN}/pricing?utm_source=a&ref=c`,
    );
  });

  it("cuts the referring site to its address with no path, as its example shows", () => {
    expect(analytics).toContain("`https://news.ycombinator.com/`");
    expect(rewriteUrl("https://news.ycombinator.com/item?id=1#c", ORIGIN)).toBe(
      "https://news.ycombinator.com/",
    );
  });

  it("gives a dashboard page's pattern and fixed title as the code sends them", () => {
    expect(analytics).toContain('`/app/libraries/[id]`, "Library"');
    expect(PRIVATE_ROUTES).toContainEqual({ pattern: "/app/libraries/[id]", title: "Library" });
    expect(rewriteUrl(`${ORIGIN}/app/libraries/lib_123?tab=docs`, ORIGIN)).toBe(
      `${ORIGIN}/app/libraries/[id]`,
    );
  });

  it("names the path the browser sends to, on our own host", () => {
    expect(analytics).toContain(`\`stillshoko.com${ANALYTICS_PATH}\``);
  });

  it("says PostHog's EU cloud, which is the only host the code sends to", () => {
    expect(analytics).toContain("EU cloud, in Frankfurt, Germany");
    expect(new URL(POSTHOG_EU_INGEST_HOST).hostname).toBe("eu.i.posthog.com");
  });

  it("names the two signals that turn it off, and with either the code does not start", () => {
    // The chunk is still fetched (app/analytics.tsx imports it before asking), so the page
    // says the code does not start, not that it is not loaded (merge-gate on PR #419).
    expect(analytics).toContain(
      "Global Privacy Control or Do Not Track, the analytics code does not start",
    );
    for (const signals of [{ gpc: true }, { dnt: "1" }, { windowDnt: "1" }]) {
      expect(startAnalytics("phc_TestProjectKey0123456789", browser(signals))).toBeNull();
    }
    expect(analyticsAllowed(browser({}))).toBe(true);
    expect(analyticsAllowed(browser({ gpc: true }))).toBe(false);
    expect(analyticsAllowed(browser({ dnt: "1" }))).toBe(false);
    expect(analyticsAllowed(browser({ windowDnt: "1" }))).toBe(false);
  });

  it("lists exactly the six milestone events of #78", () => {
    // #78 builds these; its PR replaces this list with the names its code sends.
    const milestones = [...analytics.matchAll(/^ {2}- `([a-z_]+)`:/gm)].map((m) => m[1]);
    expect(milestones).toEqual([
      "signed_up",
      "library_added",
      "first_sync_succeeded",
      "agent_connected",
      "first_search",
      "became_paying",
    ]);
  });
});

describe("the subprocessors page", () => {
  it("lists PostHog with its EU region", () => {
    const row = subprocessors.split("\n").find((line) => line.startsWith("| PostHog "));
    expect(row).toBeDefined();
    expect(row).toContain("European Union (PostHog's EU cloud, Frankfurt, Germany)");
  });

  it("never says PostHog itself does not train on the data: by default its terms let it", () => {
    for (const page of [privacy, subprocessors]) {
      expect(page).not.toMatch(/PostHog (does not|doesn't|never) (train|use)/i);
    }
    expect(subprocessors).toContain("PostHog itself may");
  });

  it("no longer says there is no analytics vendor", () => {
    for (const page of [privacy, subprocessors]) {
      expect(page).not.toMatch(/no analytics (or advertising )?(vendors|scripts)/i);
    }
  });
});
