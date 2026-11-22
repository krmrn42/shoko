import { describe, expect, it } from "vitest";
import { createNotionConnector, NOTION_VERSION } from "../src/notion";
import { ctx, fakeSleep, json, mockFetch, on } from "./helpers";

const title = (t: string) => ({ Name: { type: "title", title: [{ plain_text: t }] } });

const pages = {
  root: {
    object: "page",
    id: "11111111-1111-1111-1111-111111111111",
    url: "https://www.notion.so/root",
    last_edited_time: "2026-11-01T00:00:00.000Z",
    parent: { type: "workspace", workspace: true },
    properties: title("Engineering"),
  },
  child: {
    object: "page",
    id: "22222222-2222-2222-2222-aaaaaaaaaaaa",
    url: "https://www.notion.so/child",
    last_edited_time: "2026-11-02T00:00:00.000Z",
    parent: { type: "page_id", page_id: "11111111-1111-1111-1111-111111111111" },
    properties: title("Setup / Onboarding"),
  },
  twin: {
    object: "page",
    id: "33333333-3333-3333-3333-bbbbbbbbbbbb",
    url: "https://www.notion.so/twin",
    last_edited_time: "2026-11-02T00:00:00.000Z",
    parent: { type: "page_id", page_id: "11111111-1111-1111-1111-111111111111" },
    properties: title("Setup / Onboarding"),
  },
  row: {
    object: "page",
    id: "44444444-4444-4444-4444-cccccccccccc",
    url: "https://www.notion.so/row",
    last_edited_time: "2026-11-03T00:00:00.000Z",
    parent: { type: "data_source_id", data_source_id: "ds1", database_id: "db1" },
    properties: {
      Name: { type: "title", title: [{ plain_text: "Fix login" }] },
      Status: { type: "status", status: { name: "Done" } },
      Tags: { type: "multi_select", multi_select: [{ name: "auth" }, { name: "web" }] },
    },
  },
  trashed: {
    object: "page",
    id: "55555555-5555-5555-5555-dddddddddddd",
    url: "u",
    last_edited_time: "2026-11-03T00:00:00.000Z",
    in_trash: true,
    parent: { type: "workspace", workspace: true },
    properties: title("Old"),
  },
};

describe("Notion connector", () => {
  it("lists shared pages with hierarchical, unique paths and skips trashed ones", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/v1/search", (call) => {
        const b = call.body as { start_cursor?: string; sort: unknown };
        expect(b.sort).toEqual({ timestamp: "last_edited_time", direction: "ascending" });
        return b.start_cursor
          ? json({ results: [pages.row, pages.trashed], has_more: false, next_cursor: null })
          : json({
              results: [pages.child, pages.twin, pages.root],
              has_more: true,
              next_cursor: "n1",
            });
      }),
      on("GET", "/v1/data_sources/ds1", () =>
        json({
          title: [{ plain_text: "Tasks" }],
          parent: { type: "page_id", page_id: pages.root.id },
        }),
      ),
    );
    const c = createNotionConnector({ fetch, sleep: fakeSleep().sleep });
    const first = await c.list(ctx({}, "ntn_x"), null);
    expect(first.documents.map((d) => d.path)).toEqual([
      "Engineering/Setup - Onboarding aaaaaaaaaaaa.md",
      "Engineering/Setup - Onboarding bbbbbbbbbbbb.md",
      "Engineering 111111111111.md",
    ]);
    expect(first.cursor).toEqual({ next: "n1" });
    const second = await c.list(ctx({}, "ntn_x"), first.cursor);
    expect(second.documents).toHaveLength(1);
    expect(second.documents[0]).toMatchObject({
      sourceId: pages.row.id,
      path: "Engineering/Tasks/Fix login cccccccccccc.md",
      version: "2026-11-03T00:00:00.000Z",
    });
    expect(second.cursor).toBeNull();
    expect(calls[0]!.headers["notion-version"]).toBe(NOTION_VERSION);
    expect(calls[0]!.headers.authorization).toBe("Bearer ntn_x");
  });

  it("stops a path at an ancestor the integration cannot read", async () => {
    const { fetch } = mockFetch(
      on("POST", "/v1/search", () =>
        json({ results: [pages.child], has_more: false, next_cursor: null }),
      ),
      on("GET", `/v1/pages/${pages.root.id}`, () =>
        json({ object: "error", code: "object_not_found" }, 404),
      ),
    );
    const c = createNotionConnector({ fetch, sleep: fakeSleep().sleep });
    const { documents } = await c.list(ctx({}, "ntn_x"), null);
    expect(documents[0]!.path).toBe("Setup - Onboarding aaaaaaaaaaaa.md");
  });

  it("fetches markdown (v2) with a header of database properties", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", `/v1/pages/${pages.row.id}/markdown`, (call) => {
        expect(call.url.searchParams.get("markdown_version")).toBe("v2");
        return json({ object: "page_markdown", markdown: "Body text\n", truncated: false });
      }),
      on("GET", `/v1/pages/${pages.row.id}`, () => json(pages.row)),
      on("GET", "/v1/pages/gone/markdown", () => json({ code: "object_not_found" }, 404)),
    );
    const c = createNotionConnector({ fetch, sleep: fakeSleep().sleep });
    const doc = await c.fetch(ctx({}, "ntn_x"), {
      sourceId: pages.row.id,
      path: "Tasks/Fix login.md",
      title: "Fix login",
      url: "https://www.notion.so/row",
    });
    expect(doc!.content).toBe(
      "# Fix login\n\n- Status: Done\n- Tags: auth, web\n- Last edited: 2026-11-03\n- URL: https://www.notion.so/row\n\nBody text",
    );
    expect(calls).toHaveLength(2);
    expect(await c.fetch(ctx({}, "ntn_x"), { sourceId: "gone", path: "x.md" })).toBeNull();
  });

  it("paces requests, honours Retry-After, and explains a bad secret or nothing shared", async () => {
    const s = fakeSleep();
    let n = 0;
    const { fetch } = mockFetch(
      on("GET", "/v1/users/me", () => json({ id: "bot" })),
      on("POST", "/v1/search", () =>
        ++n === 1
          ? json({ code: "rate_limited" }, 429, { "retry-after": "1" })
          : json({ results: [], has_more: false, next_cursor: null }),
      ),
    );
    await expect(
      createNotionConnector({ fetch, sleep: s.sleep, now: () => 0 }).validate(ctx({}, "ntn_x")),
    ).rejects.toThrow(/no pages are shared/);
    expect(s.waits).toContain(1000);
    expect(s.waits).toContain(350);

    const bad = mockFetch(on("GET", "/v1/users/me", () => json({ code: "unauthorized" }, 401)));
    await expect(
      createNotionConnector({ fetch: bad.fetch, sleep: s.sleep }).validate(ctx({}, "ntn_bad")),
    ).rejects.toMatchObject({ kind: "auth" });
  });
});
