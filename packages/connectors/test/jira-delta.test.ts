import { describe, expect, it } from "vitest";
import { createJiraConnector, jqlMinutesAgo, jqlTime } from "../src/jira";
import { ctx, json, mockFetch, on } from "./helpers";

/**
 * D14a, Jira delta against recorded responses. Checked against the Jira Cloud REST v3
 * OpenAPI spec (POST /rest/api/3/search/jql: jql, nextPageToken, maxResults, fields; bounded
 * JQL required; `isLast`) and the JQL field reference for `updated` (formats
 * "yyyy/MM/dd HH:mm", minute precision, the searching user's time zone; relative "-15m").
 */
const SITE = "https://acme.atlassian.net";
const settings = (extra: Record<string, unknown> = {}) =>
  ctx({ siteUrl: SITE, email: "ada@acme.test", ...extra }, "atl-token");
const since = (iso: string) => ({ cursor: null, lastSyncStartedAt: new Date(iso) });
const issue = (id: string, key: string, updated = "2026-11-22T05:00:00.000-0500") => ({
  id,
  key,
  fields: { summary: `Issue ${key}`, updated, project: { key: key.split("-")[0] } },
});

describe("JQL times", () => {
  it("writes the instant in the user's zone, rounded down to the minute", () => {
    // 09:50:59 UTC is 04:50 in New York (EST, UTC-5) on 22 November.
    expect(jqlTime(new Date("2026-11-22T09:50:59Z"), "America/New_York")).toBe("2026/11/22 04:50");
    expect(jqlTime(new Date("2026-11-22T09:50:00Z"), "UTC")).toBe("2026/11/22 09:50");
    // A zone 45 minutes off the hour, across midnight.
    expect(jqlTime(new Date("2026-11-22T18:20:00Z"), "Asia/Kathmandu")).toBe("2026/11/23 00:05");
    // West of UTC across midnight: the previous day.
    expect(jqlTime(new Date("2026-11-22T03:00:00Z"), "America/Los_Angeles")).toBe(
      "2026/11/21 19:00",
    );
  });

  it("starts an hour earlier next to a daylight-saving change", () => {
    // US clocks fall back at 06:00 UTC on 1 November 2026: 01:30 local happens twice.
    // 05:30 UTC is the first 01:30 (EDT); Jira might read "01:30" as the second one.
    expect(jqlTime(new Date("2026-11-01T05:30:00Z"), "America/New_York")).toBe("2026/11/01 00:30");
    // Spring forward in Europe (29 March 2026, 01:00 UTC): also widened, never narrowed.
    expect(jqlTime(new Date("2026-03-29T01:30:00Z"), "Europe/Berlin")).toBe("2026/03/29 01:30");
    // Far from any change: exact.
    expect(jqlTime(new Date("2026-07-01T12:00:00Z"), "Europe/Berlin")).toBe("2026/07/01 14:00");
  });

  it("throws for an unknown zone and offers relative minutes, rounded up", () => {
    expect(() => jqlTime(new Date(), "Mars/Olympus")).toThrow(RangeError);
    const now = Date.parse("2026-11-22T10:15:30Z");
    expect(jqlMinutesAgo(new Date("2026-11-22T09:50:00Z"), now)).toBe("-26m");
  });
});

describe("Jira delta", () => {
  it("asks for the user's time zone, then searches updated issues across projects", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", "/rest/api/3/myself", () => json({ accountId: "a", timeZone: "America/New_York" })),
      on("POST", "/rest/api/3/search/jql", () => json({ issues: [], isLast: true })),
    );
    const c = createJiraConnector({ fetch });
    const page = await c.listChanges!(
      settings({ projectKeys: ["ENG"] }),
      since("2026-11-22T10:00:00Z"),
      null,
    );
    expect(page).toEqual({ upserts: [], deletes: [], cursor: null, complete: false });
    expect(calls).toHaveLength(2);
    // 10 minutes of overlap, in New York time; bounded by the date clause.
    expect(calls[1]!.body).toEqual({
      jql: 'updated >= "2026/11/22 04:50" ORDER BY updated ASC',
      fields: ["summary", "updated", "project"],
      maxResults: 100,
    });
  });

  it("pages with nextPageToken under one fixed JQL, and removes issues moved out of the projects", async () => {
    let clock = Date.parse("2026-11-22T10:20:00Z");
    const { fetch, calls } = mockFetch(
      on("GET", "/rest/api/3/myself", () => json({ accountId: "a" })), // zone not visible
      on("POST", "/rest/api/3/search/jql", (call) => {
        clock += 5 * 60_000; // time passes between pages
        const b = call.body as { nextPageToken?: string };
        return b.nextPageToken
          ? json({ issues: [issue("3", "ENG-3")], isLast: true })
          : json({
              issues: [issue("1", "ENG-1"), issue("2", "OPS-7")],
              nextPageToken: "tok",
              isLast: false,
            });
      }),
    );
    const c = createJiraConnector({ fetch, now: () => clock });
    const first = await c.listChanges!(
      settings({ projectKeys: ["eng"] }),
      since("2026-11-22T10:00:00Z"),
      null,
    );
    if ("unavailable" in first) throw new Error();
    expect(first.upserts.map((r) => [r.sourceId, r.path, r.version])).toEqual([
      ["1", "ENG/ENG-1.md", "2026-11-22T05:00:00.000-0500"],
    ]);
    // OPS-7 was moved out of ENG (its id is what the library knows it by).
    expect(first.deletes).toEqual(["2"]);
    // Without a visible zone: minutes relative to Jira's now, frozen for the whole delta.
    expect(first.cursor).toEqual({ jql: "updated >= -30m ORDER BY updated ASC", next: "tok" });

    const second = await c.listChanges!(
      settings({ projectKeys: ["eng"] }),
      since("2026-11-22T10:00:00Z"),
      first.cursor,
    );
    if ("unavailable" in second) throw new Error();
    expect(second.upserts.map((r) => r.sourceId)).toEqual(["3"]);
    expect(second.cursor).toBeNull();
    expect(calls.filter((x) => x.url.pathname.endsWith("/myself"))).toHaveLength(1);
    expect(calls.at(-1)!.body).toMatchObject({
      jql: "updated >= -30m ORDER BY updated ASC",
      nextPageToken: "tok",
    });
  });

  it("falls back to relative minutes for a zone the runtime does not know", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", "/rest/api/3/myself", () => json({ accountId: "a", timeZone: "Mars/Olympus" })),
      on("POST", "/rest/api/3/search/jql", () => json({ issues: [], isLast: true })),
    );
    await createJiraConnector({ fetch, now: () => Date.parse("2026-11-22T10:00:00Z") })
      .listChanges!(settings(), since("2026-11-22T09:00:00Z"), null);
    expect((calls[1]!.body as { jql: string }).jql).toBe("updated >= -70m ORDER BY updated ASC");
  });
});
