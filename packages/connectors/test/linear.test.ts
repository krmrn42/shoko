import { describe, expect, it } from "vitest";
import { createLinearConnector } from "../src/linear";
import { collect, ctx, fakeSleep, json, mockFetch, on, type Call } from "./helpers";

type Body = { query: string; variables: Record<string, unknown> };
const body = (c: Call) => c.body as Body;
const page = <T>(nodes: T[], endCursor: string | null = null) => ({
  nodes,
  pageInfo: { hasNextPage: endCursor !== null, endCursor },
});

describe("Linear connector", () => {
  it("lists issues, then projects, then documents, paging with endCursor and filtering by team", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/graphql", (call) => {
        const { query, variables } = body(call);
        if (query.includes("issues(")) {
          return json({
            data: {
              issues: variables.after
                ? page([
                    {
                      id: "i2",
                      identifier: "ENG-2",
                      title: "Second",
                      url: "u2",
                      updatedAt: "2026-11-02T00:00:00.000Z",
                      team: { key: "ENG" },
                    },
                  ])
                : page(
                    [
                      {
                        id: "i1",
                        identifier: "ENG-1",
                        title: "First",
                        url: "u1",
                        updatedAt: "2026-11-01T00:00:00.000Z",
                        team: { key: "ENG" },
                      },
                    ],
                    "c1",
                  ),
            },
          });
        }
        if (query.includes("projects(")) {
          return json({
            data: {
              projects: page([
                {
                  id: "p1",
                  name: "Q4 / Launch",
                  slugId: "ab12",
                  url: "pu",
                  updatedAt: "2026-11-03T00:00:00.000Z",
                },
              ]),
            },
          });
        }
        return json({
          data: {
            documents: page([
              {
                id: "d1",
                title: "Runbook",
                slugId: "cd34",
                url: "du",
                updatedAt: "2026-11-04T00:00:00.000Z",
              },
            ]),
          },
        });
      }),
    );
    const c = createLinearConnector({ fetch });
    const settings = ctx({ teamId: "team-eng", team: "Engineering", teamKey: "ENG" }, "tok-1");
    let cursor: Record<string, unknown> | null = null;
    const paths: string[] = [];
    let pages = 0;
    do {
      const result = await c.list(settings, cursor);
      paths.push(...result.documents.map((d) => d.path));
      cursor = result.cursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(4);
    expect(paths).toEqual([
      "ENG/ENG-1.md",
      "ENG/ENG-2.md",
      "projects/Q4 - Launch-ab12.md",
      "docs/Runbook-cd34.md",
    ]);
    // The connection's access token, as Bearer; the team by its id, which never changes.
    expect(calls.map((c) => c.headers.authorization)).toEqual(Array(4).fill("Bearer tok-1"));
    expect(calls[0]!.url.href).toBe("https://api.linear.app/graphql");
    expect(body(calls[0]!).variables.filter).toEqual({ team: { id: { eq: "team-eng" } } });
    expect(body(calls[2]!).variables.filter).toEqual({
      accessibleTeams: { some: { id: { eq: "team-eng" } } },
    });
    expect(body(calls[3]!).variables.filter).toEqual({
      or: [
        { team: { id: { eq: "team-eng" } } },
        { project: { accessibleTeams: { some: { id: { eq: "team-eng" } } } } },
      ],
    });
  });

  it("fetches changed issues in one batch and renders a metadata header, body and comments", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/graphql", (call) => {
        expect(body(call).variables.filter).toEqual({ id: { in: ["i1", "i9"] } });
        return json({
          data: {
            issues: {
              nodes: [
                {
                  id: "i1",
                  identifier: "ENG-1",
                  title: "Login fails",
                  url: "https://linear.app/acme/issue/ENG-1",
                  updatedAt: "2026-11-05T10:00:00.000Z",
                  createdAt: "2026-11-01T10:00:00.000Z",
                  description: "Steps to reproduce:\n\n1. Log in",
                  priorityLabel: "High",
                  team: { key: "ENG", name: "Engineering" },
                  state: { name: "In Progress" },
                  assignee: { displayName: "ada" },
                  creator: null,
                  project: { name: "Auth" },
                  cycle: null,
                  labels: { nodes: [{ name: "bug" }, { name: "p1" }] },
                  comments: {
                    nodes: [
                      {
                        body: "Second",
                        createdAt: "2026-11-03T00:00:00.000Z",
                        user: { displayName: "bob" },
                      },
                      { body: "First", createdAt: "2026-11-02T00:00:00.000Z", user: null },
                    ],
                  },
                },
              ],
            },
          },
        });
      }),
    );
    const c = createLinearConnector({ fetch });
    const results = await collect(
      c.fetchMany!(ctx({ teamId: "team-eng" }, "tok-1"), [
        { sourceId: "issue:i1", path: "ENG/ENG-1.md" },
        { sourceId: "issue:i9", path: "ENG/ENG-9.md" },
      ]),
    );
    expect(calls).toHaveLength(1);
    expect(results[1]!.document).toBeNull();
    const doc = results[0]!.document!;
    expect(doc.version).toBe("2026-11-05T10:00:00.000Z");
    expect(doc.content).toContain("# ENG-1 Login fails");
    expect(doc.content).toContain("- Status: In Progress");
    expect(doc.content).toContain("- Labels: bug, p1");
    expect(doc.content).toContain("Steps to reproduce:");
    expect(doc.content.indexOf("**Someone** (2026-11-02)")).toBeLessThan(
      doc.content.indexOf("**bob**"),
    );
  });

  /** A recorded Linear that holds `total` comments on issue i1 and pages them by cursor. */
  function commentsServer(total: number) {
    const all = Array.from({ length: total }, (_, i) => ({
      body: `comment ${i + 1}`,
      createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      user: { displayName: "ada" },
    }));
    const slice = (after: string | null, first: number) => {
      const start = after ? Number(after) : 0;
      const end = Math.min(start + first, all.length);
      return page(all.slice(start, end), end < all.length ? String(end) : null);
    };
    return mockFetch(
      on("POST", "/graphql", (call) => {
        const { query, variables } = body(call);
        if (query.includes("issues(")) {
          return json({
            data: {
              issues: {
                nodes: [
                  {
                    id: "i1",
                    identifier: "ENG-1",
                    title: "Busy issue",
                    url: "u1",
                    updatedAt: "2026-11-05T10:00:00.000Z",
                    team: { key: "ENG", name: "Engineering" },
                    labels: { nodes: [] },
                    comments: slice(null, 50),
                  },
                ],
              },
            },
          });
        }
        expect(variables.id).toBe("i1");
        return json({
          data: {
            issue: {
              comments: slice(variables.after as string, variables.first as number),
            },
          },
        });
      }),
    );
  }

  it("pages an issue's comments past the first 50", async () => {
    const { fetch, calls } = commentsServer(120);
    const [result] = await collect(
      createLinearConnector({ fetch }).fetchMany!(ctx({ teamId: "team-eng" }, "tok-1"), [
        { sourceId: "issue:i1", path: "ENG/ENG-1.md" },
      ]),
    );
    const content = result!.document!.content;
    expect(calls).toHaveLength(2);
    expect(body(calls[1]!).variables).toMatchObject({ id: "i1", after: "50" });
    expect(content.match(/\*\*ada\*\*/g)).toHaveLength(120);
    expect(content).toContain("comment 51\n");
    expect(content.endsWith("comment 120")).toBe(true);
  });

  it("stops at 500 comments on an issue", async () => {
    const { fetch, calls } = commentsServer(800);
    const [result] = await collect(
      createLinearConnector({ fetch }).fetchMany!(ctx({ teamId: "team-eng" }, "tok-1"), [
        { sourceId: "issue:i1", path: "ENG/ENG-1.md" },
      ]),
    );
    const content = result!.document!.content;
    expect(content.match(/\*\*ada\*\*/g)).toHaveLength(500);
    expect(content.endsWith("comment 500")).toBe(true);
    // 50 with the issue, then pages of at most 100 that never ask past the bound.
    expect(calls.slice(1).map((c) => body(c).variables.first)).toEqual([100, 100, 100, 100, 50]);
  });

  it("reports a refused token as auth (only that), a missing team, and waits out a rate limit", async () => {
    const bad = mockFetch(
      on("POST", "/graphql", () =>
        json(
          {
            errors: [
              { message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } },
            ],
          },
          400,
        ),
      ),
    );
    // Linear's AUTHENTICATION_ERROR (it answers 400) and a 401 are the token refused; the
    // worker then asks Linear about the token before marking anything.
    await expect(
      createLinearConnector({ fetch: bad.fetch }).validate(ctx({ teamId: "t" }, "tok-bad")),
    ).rejects.toMatchObject({ kind: "auth" });
    const unauthorized = mockFetch(on("POST", "/graphql", () => json({}, 401)));
    await expect(
      createLinearConnector({ fetch: unauthorized.fetch }).list(ctx({ teamId: "t" }, "x"), null),
    ).rejects.toMatchObject({ kind: "auth" });
    // A permission is not a refused token.
    const forbidden = mockFetch(
      on("POST", "/graphql", () => json({ errors: [{ extensions: { code: "FORBIDDEN" } }] }, 403)),
    );
    await expect(
      createLinearConnector({ fetch: forbidden.fetch }).list(ctx({ teamId: "t" }, "x"), null),
    ).rejects.toMatchObject({ kind: "forbidden" });

    const s = fakeSleep();
    let n = 0;
    const teams = mockFetch(
      on("POST", "/graphql", () =>
        ++n === 1
          ? json({ errors: [{ extensions: { code: "RATELIMITED" } }] }, 429, { "retry-after": "3" })
          : json({ data: { team: null } }),
      ),
    );
    await expect(
      createLinearConnector({ fetch: teams.fetch, sleep: s.sleep }).validate(
        ctx({ teamId: "team-gone" }, "tok-1"),
      ),
    ).rejects.toMatchObject({ kind: "not_found" });
    expect(s.waits).toEqual([3000]);
    expect(body(teams.calls[1]!).variables).toEqual({ id: "team-gone" });
    const found = mockFetch(on("POST", "/graphql", () => json({ data: { team: { id: "t" } } })));
    await createLinearConnector({ fetch: found.fetch }).validate(ctx({ teamId: "t" }, "tok-1"));

    // A connection's library without its token: refused before any request, never "auth".
    await expect(
      createLinearConnector().validate(ctx({ teamId: "t" }, null)),
    ).rejects.toMatchObject({
      kind: "config",
      message: expect.stringMatching(/Connect Linear from Add library/),
    });
    // Without a team id it is a library added with a key (linear-key.test.ts): the key goes
    // bare, as Linear reads personal API keys.
    const keyed = mockFetch(
      on("POST", "/graphql", () => json({ data: { issues: { nodes: [], pageInfo: {} } } })),
    );
    await createLinearConnector({ fetch: keyed.fetch }).list(ctx({}, "lin_api_x"), null);
    expect(keyed.calls[0]!.headers.authorization).toBe("lin_api_x");
  });
});
