import { describe, expect, it } from "vitest";
import { createConfluenceConnector } from "../src/confluence";
import { ctx, json, mockFetch, on } from "./helpers";

/**
 * D14a, Confluence delta against recorded responses. Parameters checked against the v2
 * OpenAPI spec (GET /wiki/api/v2/pages: `space-id` up to 100, `status` current | archived |
 * deleted | trashed, `sort` includes `-modified-date`, `limit` 1-250, `_links.next`).
 */
const SITE = "https://acme.atlassian.net";
const settings = (extra: Record<string, unknown> = {}) =>
  ctx({ siteUrl: SITE, email: "ada@acme.test", ...extra }, "atl-token");
const spaces = [{ id: "10", key: "DOCS", name: "Docs" }];
const since = (iso: string, cursor: Record<string, unknown> | null = { spaces }) => ({
  cursor,
  lastSyncStartedAt: new Date(iso),
});
const meta = (
  id: string,
  title: string,
  modified: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  title,
  status: "current",
  spaceId: "10",
  parentId: null,
  parentType: null,
  version: { number: 2, createdAt: modified },
  _links: { webui: `/spaces/DOCS/pages/${id}` },
  ...extra,
});

describe("Confluence delta", () => {
  it("is one request when nothing changed: newest first, stopping at the cutoff", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", "/wiki/api/v2/pages", () =>
        json({
          results: [meta("1", "Old", "2026-11-22T09:00:00.000Z")],
          _links: { next: "/api/v2/pages?cursor=abc" },
        }),
      ),
    );
    const c = createConfluenceConnector({ fetch });
    const page = await c.listChanges!(settings(), since("2026-11-22T10:00:00Z"), null);
    expect(page).toEqual({
      upserts: [],
      deletes: [],
      cursor: null,
      deltaCursor: { spaces },
      complete: false,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.search).toBe(
      "?space-id=10&status=current,archived,trashed&sort=-modified-date&limit=250",
    );
  });

  it("reports changed pages with their paths, archived and trashed ones as removals, and pages on", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", "/wiki/api/v2/pages", (call) =>
        call.url.searchParams.get("cursor") === "abc"
          ? json({
              results: [
                meta("5", "Later", "2026-11-22T09:55:00.000Z"), // inside the 10-minute overlap
                meta("6", "Older", "2026-11-22T09:49:59.000Z"),
              ],
              _links: { next: "/api/v2/pages?cursor=def" },
            })
          : json({
              results: [
                meta("2", "Child / Two", "2026-11-22T10:30:00.000Z", {
                  parentId: "100",
                  parentType: "page",
                }),
                meta("3", "Gone", "2026-11-22T10:20:00.000Z", { status: "trashed" }),
                meta("4", "Shelved", "2026-11-22T10:10:00.000Z", { status: "archived" }),
              ],
              _links: { next: "/api/v2/pages?cursor=abc" },
            }),
      ),
      // The unchanged parent and its folder, looked up to build the path.
      on("GET", "/wiki/api/v2/pages/100", () =>
        json(
          meta("100", "Guides", "2026-01-01T00:00:00.000Z", {
            parentId: "f1",
            parentType: "folder",
          }),
        ),
      ),
      on("GET", "/wiki/api/v2/folders/f1", () => json({ title: "Team", parentId: null })),
    );
    const c = createConfluenceConnector({ fetch });
    const first = await c.listChanges!(settings(), since("2026-11-22T10:00:00Z"), null);
    if ("unavailable" in first) throw new Error();
    expect(first.upserts).toEqual([
      {
        sourceId: "2",
        path: "DOCS/Team/Guides/Child - Two.md",
        title: "Child / Two",
        url: `${SITE}/wiki/spaces/DOCS/pages/2`,
        version: "2",
        updatedAt: new Date("2026-11-22T10:30:00.000Z"),
      },
    ]);
    expect(first.deletes).toEqual(["3", "4"]);
    expect(first.cursor).toEqual({ spaces, group: 0, next: "/wiki/api/v2/pages?cursor=abc" });

    const second = await c.listChanges!(settings(), since("2026-11-22T10:00:00Z"), first.cursor);
    if ("unavailable" in second) throw new Error();
    expect(second.upserts.map((r) => r.sourceId)).toEqual(["5"]);
    expect(second.cursor).toBeNull(); // page 6 is older than the cutoff
    expect(calls.map((x) => x.url.pathname + x.url.search).at(-1)).toBe(
      "/wiki/api/v2/pages?cursor=abc",
    );
  });

  it("resolves the spaces when the last full sync did not record them, and splits over 100", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({
      id: String(i + 1),
      key: `S${i + 1}`,
      name: `S${i + 1}`,
    }));
    const { fetch, calls } = mockFetch(
      on("GET", "/wiki/api/v2/spaces", () => json({ results: many })),
      on("GET", "/wiki/api/v2/pages", () => json({ results: [] })),
    );
    const c = createConfluenceConnector({ fetch });
    const first = await c.listChanges!(settings(), since("2026-11-22T10:00:00Z", null), null);
    if ("unavailable" in first) throw new Error();
    expect(calls[0]!.url.pathname).toBe("/wiki/api/v2/spaces");
    expect(calls[1]!.url.searchParams.get("space-id")!.split(",")).toHaveLength(100);
    expect(first.cursor).toMatchObject({ group: 1, next: null });
    const second = await c.listChanges!(
      settings(),
      since("2026-11-22T10:00:00Z", null),
      first.cursor,
    );
    if ("unavailable" in second) throw new Error();
    expect(calls[2]!.url.searchParams.get("space-id")!.split(",")).toHaveLength(1);
    expect(second.cursor).toBeNull();
  });

  it("records the listed spaces as the delta cursor on a full listing", async () => {
    const { fetch } = mockFetch(
      on("GET", "/wiki/api/v2/spaces", () => json({ results: spaces })),
      on("GET", "/wiki/api/v2/spaces/10/pages", () => json({ results: [] })),
    );
    const page = await createConfluenceConnector({ fetch }).list(settings(), null);
    expect(page.deltaCursor).toEqual({ spaces });
  });
});
