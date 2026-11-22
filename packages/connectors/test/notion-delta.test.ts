import { describe, expect, it } from "vitest";
import { createNotionConnector } from "../src/notion";
import { ctx, json, mockFetch, on, type Call } from "./helpers";

/**
 * D14a, Notion delta against recorded responses. Checked against the API reference for
 * version 2026-03-11: POST /v1/search sorts by `last_edited_time` (`descending`), pages
 * carry `in_trash` and `is_archived`, trash is listed with `filter.in_trash: true`, the
 * index lags edits, and `last_edited_time` is minute-rounded.
 */
const title = (t: string) => ({ Name: { type: "title", title: [{ plain_text: t }] } });
const page = (id: string, t: string, edited: string, extra: Record<string, unknown> = {}) => ({
  object: "page",
  id,
  url: `https://www.notion.so/${id}`,
  last_edited_time: edited,
  parent: { type: "workspace", workspace: true },
  properties: title(t),
  in_trash: false,
  is_archived: false,
  ...extra,
});
const since = { cursor: null, lastSyncStartedAt: new Date("2026-11-22T10:00:00.000Z") };
type Search = { filter: Record<string, unknown>; start_cursor?: string; sort: unknown };
const search = (c: Call) => c.body as Search;

describe("Notion delta", () => {
  it("is two searches when nothing changed: live pages, then the trash", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/v1/search", () =>
        json({
          results: [page("a", "Old", "2026-11-22T09:00:00.000Z")],
          has_more: true,
          next_cursor: "more",
        }),
      ),
    );
    const c = createNotionConnector({ fetch, minIntervalMs: 0 });
    const first = await c.listChanges!(ctx({}), since, null);
    expect(first).toEqual({
      upserts: [],
      deletes: [],
      cursor: { phase: "trash", next: null },
      complete: false,
    });
    const second = await c.listChanges!(
      ctx({}),
      since,
      (first as unknown as { cursor: Record<string, unknown> }).cursor,
    );
    expect(second).toMatchObject({ upserts: [], deletes: [], cursor: null });
    expect(calls).toHaveLength(2);
    expect(search(calls[0]!)).toEqual({
      filter: { property: "object", value: "page" },
      sort: { timestamp: "last_edited_time", direction: "descending" },
      page_size: 100,
    });
    expect(search(calls[1]!).filter).toEqual({
      property: "object",
      value: "page",
      in_trash: true,
    });
  });

  it("pages through changes newest first, stops at the cutoff, and lists trashed pages as removals", async () => {
    const { fetch } = mockFetch(
      on("POST", "/v1/search", (call) => {
        const b = search(call);
        if (b.filter.in_trash) {
          return json({
            results: [
              page("t1", "Binned", "2026-11-22T10:05:00.000Z", { in_trash: true }),
              page("t0", "Binned long ago", "2026-10-01T00:00:00.000Z", { in_trash: true }),
            ],
            has_more: false,
            next_cursor: null,
          });
        }
        if (b.start_cursor === "p2") {
          return json({
            results: [
              // Minute-rounded and inside the overlap window: still reported.
              page("c", "Edited at 09:51", "2026-11-22T09:51:00.000Z"),
              page("d", "Too old", "2026-11-22T09:49:00.000Z"),
              page("e", "Older still", "2026-11-22T09:00:00.000Z"),
            ],
            has_more: true,
            next_cursor: "p3",
          });
        }
        return json({
          results: [
            page("a", "New", "2026-11-22T10:30:00.000Z"),
            page("b", "Archived", "2026-11-22T10:20:00.000Z", { is_archived: true }),
          ],
          has_more: true,
          next_cursor: "p2",
        });
      }),
    );
    const c = createNotionConnector({ fetch, minIntervalMs: 0 });
    const one = await c.listChanges!(ctx({}), since, null);
    if ("unavailable" in one) throw new Error();
    expect(one.upserts).toEqual([
      {
        sourceId: "a",
        path: "New a.md",
        title: "New",
        url: "https://www.notion.so/a",
        version: "2026-11-22T10:30:00.000Z",
        updatedAt: new Date("2026-11-22T10:30:00.000Z"),
      },
    ]);
    expect(one.deletes).toEqual(["b"]);
    expect(one.cursor).toEqual({ phase: "live", next: "p2" });

    const two = await c.listChanges!(ctx({}), since, one.cursor);
    if ("unavailable" in two) throw new Error();
    expect(two.upserts.map((r) => r.sourceId)).toEqual(["c"]);
    expect(two.cursor).toEqual({ phase: "trash", next: null }); // p3 not requested

    const three = await c.listChanges!(ctx({}), since, two.cursor);
    if ("unavailable" in three) throw new Error();
    expect(three.deletes).toEqual(["t1"]);
    expect(three.upserts).toEqual([]);
    expect(three.cursor).toBeNull();
  });
});
