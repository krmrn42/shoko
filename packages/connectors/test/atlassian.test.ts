import { describe, expect, it } from "vitest";
import { createConfluenceConnector } from "../src/confluence";
import { buildJql, createJiraConnector } from "../src/jira";
import { collect, ctx, json, mockFetch, on } from "./helpers";

const SITE = "https://acme.atlassian.net";
const settings = (extra: Record<string, unknown> = {}) =>
  ctx({ siteUrl: `${SITE}/jira/your-work`, email: "ada@acme.test", ...extra }, "atl-token");
const adf = (text: string) => ({
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

describe("Jira connector", () => {
  it("builds bounded JQL", () => {
    expect(buildJql(["ENG", "OPS"])).toBe('project in ("ENG", "OPS") ORDER BY created ASC');
    expect(buildJql([])).toBe("project IS NOT EMPTY ORDER BY created ASC");
    expect(buildJql([], ["10001", "10002); DROP"])).toBe(
      "project IS NOT EMPTY AND id in (10001, 10002) ORDER BY created ASC",
    );
  });

  it("lists with nextPageToken pagination, paths PROJ/PROJ-1.md and the issue id as sourceId", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/rest/api/3/search/jql", (call) => {
        const b = call.body as { nextPageToken?: string; jql: string };
        expect(b.jql).toBe('project in ("ENG") ORDER BY created ASC');
        return b.nextPageToken
          ? json({
              issues: [
                {
                  id: "2",
                  key: "ENG-2",
                  fields: {
                    summary: "B",
                    updated: "2026-11-02T00:00:00.000+0000",
                    project: { key: "ENG" },
                  },
                },
              ],
              isLast: true,
            })
          : json({
              issues: [
                {
                  id: "1",
                  key: "ENG-1",
                  fields: {
                    summary: "A",
                    updated: "2026-11-01T00:00:00.000+0000",
                    project: { key: "ENG" },
                  },
                },
              ],
              nextPageToken: "t1",
              isLast: false,
            });
      }),
    );
    const c = createJiraConnector({ fetch });
    const first = await c.list(settings({ projectKeys: ["eng"] }), null);
    expect(first.documents[0]).toMatchObject({
      sourceId: "1",
      path: "ENG/ENG-1.md",
      title: "ENG-1 A",
      url: `${SITE}/browse/ENG-1`,
      version: "2026-11-01T00:00:00.000+0000",
    });
    const second = await c.list(settings({ projectKeys: ["eng"] }), first.cursor);
    expect(second.documents[0]!.path).toBe("ENG/ENG-2.md");
    expect(second.cursor).toBeNull();
    expect(calls[0]!.url.origin).toBe(SITE);
    expect(calls[0]!.headers.authorization).toBe(
      `Basic ${Buffer.from("ada@acme.test:atl-token").toString("base64")}`,
    );
  });

  it("fetches issues in a batch, converts ADF and pages comments beyond the embedded 20", async () => {
    const { fetch } = mockFetch(
      on("POST", "/rest/api/3/search/jql", (call) => {
        expect((call.body as { jql: string }).jql).toContain("id in (1, 3)");
        return json({
          issues: [
            {
              id: "1",
              key: "ENG-1",
              fields: {
                summary: "Login fails",
                updated: "2026-11-01T00:00:00.000+0000",
                project: { key: "ENG" },
                status: { name: "In Progress" },
                issuetype: { name: "Bug" },
                assignee: { displayName: "Ada" },
                labels: ["auth"],
                description: adf("Steps here"),
                comment: { comments: [{ body: adf("c1") }], total: 21 },
              },
            },
          ],
        });
      }),
      on("GET", /\/rest\/api\/3\/issue\/1\/comment\?startAt=0/, () =>
        json({
          total: 2,
          comments: [
            {
              author: { displayName: "Bob" },
              created: "2026-11-02T00:00:00.000+0000",
              body: adf("first comment"),
            },
            {
              author: { displayName: "Eve" },
              created: "2026-11-03T00:00:00.000+0000",
              body: adf("second comment"),
            },
          ],
        }),
      ),
    );
    const c = createJiraConnector({ fetch });
    const results = await collect(
      c.fetchMany!(settings(), [
        { sourceId: "1", path: "ENG/ENG-1.md" },
        { sourceId: "3", path: "ENG/ENG-3.md" },
      ]),
    );
    const doc = results[0]!.document!;
    expect(doc.content).toContain("# ENG-1 Login fails");
    expect(doc.content).toContain("- Type: Bug\n- Status: In Progress");
    expect(doc.content).toContain("Steps here");
    expect(doc.content).toContain("**Bob** (2026-11-02):\n\nfirst comment");
    expect(doc.content).toContain("second comment");
    expect(results[1]!.document).toBeNull();
  });

  it("explains bad credentials, missing projects, unknown sites and malformed site URLs", async () => {
    const bad = mockFetch(on("GET", "/rest/api/3/myself", () => json({}, 401)));
    await expect(
      createJiraConnector({ fetch: bad.fetch }).validate(settings()),
    ).rejects.toMatchObject({
      kind: "auth",
      message: expect.stringMatching(/email and API token/),
    });
    const missing = mockFetch(
      on("GET", "/rest/api/3/myself", () => json({ accountId: "a" })),
      on("GET", "/rest/api/3/project/ENG", () => json({ key: "ENG" })),
      on("GET", "/rest/api/3/project/NOPE", () => json({}, 404)),
    );
    await expect(
      createJiraConnector({ fetch: missing.fetch }).validate(settings({ projectKeys: "ENG,NOPE" })),
    ).rejects.toThrow(/no project NOPE/);
    const noSite = mockFetch(on("GET", "/rest/api/3/myself", () => json({}, 404)));
    await expect(createJiraConnector({ fetch: noSite.fetch }).validate(settings())).rejects.toThrow(
      /no Jira at acme\.atlassian\.net/,
    );
    await expect(
      createJiraConnector().validate(
        ctx({ siteUrl: "https://intranet.local", email: "a@b.c" }, "t"),
      ),
    ).rejects.toMatchObject({ kind: "config" });
    await expect(
      createJiraConnector().validate(ctx({ siteUrl: SITE, email: "not-an-email" }, "t")),
    ).rejects.toThrow(/email/);
  });

  it("refuses a redirect away from the site", async () => {
    const { fetch } = mockFetch(
      on(
        "GET",
        "/rest/api/3/myself",
        () => new Response(null, { status: 302, headers: { location: "https://10.0.0.1/admin" } }),
      ),
    );
    await expect(createJiraConnector({ fetch }).validate(settings())).rejects.toMatchObject({
      kind: "config",
    });
  });
});

describe("Confluence connector", () => {
  const spaces = { results: [{ id: "100", key: "DOCS", name: "Docs" }], _links: {} };
  const pagesPage1 = {
    results: [
      {
        id: "1",
        title: "Home",
        parentId: null,
        version: { number: 3, createdAt: "2026-11-01T00:00:00Z" },
        _links: { webui: "/spaces/DOCS/pages/1/Home" },
      },
      { id: "2", title: "Guides", parentId: "1", parentType: "page", version: { number: 1 } },
      { id: "3", title: "Install", parentId: "2", parentType: "page", version: { number: 7 } },
    ],
    _links: { next: "/wiki/api/v2/spaces/100/pages?cursor=abc" },
  };
  const pagesPage2 = {
    results: [
      { id: "4", title: "Runbook", parentId: "900", parentType: "folder", version: { number: 2 } },
      { id: "5", title: "Install?", parentId: "2", parentType: "page", version: { number: 1 } },
    ],
    _links: {},
  };

  it("lists a space per page with ancestor paths, folders and unique names", async () => {
    const { fetch } = mockFetch(
      on("GET", "/wiki/api/v2/spaces", (call) => {
        expect(call.url.searchParams.get("keys")).toBe("DOCS");
        return json(spaces);
      }),
      on("GET", /\/wiki\/api\/v2\/spaces\/100\/pages\?cursor=abc/, () => json(pagesPage2)),
      on("GET", /\/wiki\/api\/v2\/spaces\/100\/pages\?/, () => json(pagesPage1)),
      on("GET", "/wiki/api/v2/folders/900", () => json({ id: "900", title: "Ops", parentId: "1" })),
    );
    const c = createConfluenceConnector({ fetch });
    const { documents, cursor } = await c.list(settings({ spaceKeys: ["docs"] }), null);
    expect(cursor).toBeNull();
    expect(documents.map((d) => d.path)).toEqual([
      "DOCS/Home.md",
      "DOCS/Home/Guides.md",
      "DOCS/Home/Guides/Install.md",
      "DOCS/Home/Ops/Runbook.md",
      "DOCS/Home/Guides/Install 5.md",
    ]);
    expect(documents[0]).toMatchObject({
      sourceId: "1",
      version: "3",
      url: `${SITE}/wiki/spaces/DOCS/pages/1/Home`,
    });
  });

  it("fetches bodies as ADF, falls back to storage, and drops missing pages", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", /\/wiki\/api\/v2\/pages\?.*body-format=atlas_doc_format/, () =>
        json({
          results: [
            {
              id: "1",
              title: "Home",
              status: "current",
              version: { number: 3 },
              body: { atlas_doc_format: { value: JSON.stringify(adf("Welcome")) } },
            },
            { id: "2", title: "Legacy", status: "current", version: { number: 1 }, body: {} },
          ],
        }),
      ),
      on("GET", /\/wiki\/api\/v2\/pages\?.*body-format=storage/, () =>
        json({
          results: [
            {
              id: "2",
              title: "Legacy",
              status: "current",
              version: { number: 1 },
              body: { storage: { value: "<p>Old <b>page</b></p>" } },
            },
          ],
        }),
      ),
    );
    const c = createConfluenceConnector({ fetch });
    const results = await collect(
      c.fetchMany!(settings(), [
        { sourceId: "1", path: "DOCS/Home.md", url: "u1" },
        { sourceId: "2", path: "DOCS/Legacy.md" },
        { sourceId: "9", path: "DOCS/Gone.md" },
      ]),
    );
    expect(results[0]!.document!.content).toBe("# Home\n\n- Version: 3\n- URL: u1\n\nWelcome");
    expect(results[1]!.document!.content).toContain("Old **page**");
    expect(results[2]!.document).toBeNull();
    expect(calls[0]!.url.searchParams.get("id")).toBe("1,2,9");
  });

  it("explains unknown space keys", async () => {
    const { fetch } = mockFetch(on("GET", "/wiki/api/v2/spaces", () => json(spaces)));
    await expect(
      createConfluenceConnector({ fetch }).validate(settings({ spaceKeys: "DOCS, ENG" })),
    ).rejects.toThrow(/no space ENG/);
  });
});
