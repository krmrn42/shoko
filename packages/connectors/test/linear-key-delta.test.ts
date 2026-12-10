/**
 * Issue #35: libraries added with a personal API key, which keep syncing with it until
 * Linear's connection is switched on and they are moved. Libraries read through a
 * connection: linear.test.ts, linear-delta.test.ts.
 */
import { describe, expect, it } from "vitest";
import { createLinearConnector } from "../src/linear";
import { ctx, json, mockFetch, on, type Call } from "./helpers";

/**
 * D14a, Linear delta against recorded GraphQL responses. Arguments checked against the
 * published schema (linear/linear packages/sdk/src/schema.graphql): `issues`, `projects`,
 * `documents` take `filter`, `includeArchived`, `orderBy: updatedAt` (newest first with
 * `first`); IssueFilter has `updatedAt` and `archivedAt`; Issue has `archivedAt`, `trashed`.
 */
type Body = { query: string; variables: Record<string, unknown> };
const body = (c: Call) => c.body as Body;
const page = <T>(nodes: T[], endCursor: string | null = null) => ({
  nodes,
  pageInfo: { hasNextPage: endCursor !== null, endCursor },
});
const since = { cursor: null, lastSyncStartedAt: new Date("2026-11-22T10:00:00.000Z") };
const issue = (id: string, team: string, extra: Record<string, unknown> = {}) => ({
  id,
  identifier: `${team}-${id}`,
  title: `Issue ${id}`,
  url: `https://linear.app/x/issue/${team}-${id}`,
  updatedAt: "2026-11-22T10:30:00.000Z",
  team: { key: team },
  archivedAt: null,
  trashed: null,
  ...extra,
});

describe("Linear delta", () => {
  it("asks all three kinds in one request; an empty delta is one call", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/graphql", () => json({ data: { p0: page([]), p1: page([]), p2: page([]) } })),
    );
    const c = createLinearConnector({ fetch });
    const result = await c.listChanges!(ctx({ teamKeys: ["ENG"] }), since, null);
    expect(result).toEqual({ upserts: [], deletes: [], cursor: null, complete: false });
    expect(calls).toHaveLength(1);
    const { query, variables } = body(calls[0]!);
    expect(query).toMatch(/p0: issues\(.*includeArchived: true, orderBy: updatedAt\)/s);
    expect(query).toMatch(/p1: projects\(/);
    expect(query).toMatch(/p2: documents\(/);
    expect(query).toMatch(/archivedAt trashed/);
    // 10 minutes of overlap before the last sync started.
    expect(variables.f0).toEqual({
      or: [
        { updatedAt: { gte: "2026-11-22T09:50:00.000Z" } },
        { archivedAt: { gte: "2026-11-22T09:50:00.000Z" } },
      ],
    });
    expect(variables.f1).toEqual({
      accessibleTeams: { some: { key: { in: ["ENG"] } } },
      updatedAt: { gte: "2026-11-22T09:50:00.000Z" },
    });
    expect(variables.f2).toMatchObject({ updatedAt: { gte: "2026-11-22T09:50:00.000Z" } });
  });

  it("reports archived, trashed and moved-out issues as removals, and pages each kind on", async () => {
    const { fetch, calls } = mockFetch(
      on("POST", "/graphql", (call) => {
        const { variables } = body(call);
        if (variables.a0 === "next-issues") {
          return json({ data: { p0: page([issue("5", "ENG")]) } });
        }
        if (variables.a0 === "next-docs") {
          return json({
            data: {
              p0: page([
                {
                  id: "d1",
                  title: "Spec",
                  slugId: "s1",
                  url: "du",
                  updatedAt: "2026-11-22T10:40:00.000Z",
                  archivedAt: null,
                },
              ]),
            },
          });
        }
        return json({
          data: {
            p0: page(
              [
                issue("1", "ENG"),
                issue("2", "ENG", { archivedAt: "2026-11-22T10:31:00.000Z" }),
                issue("3", "ENG", { trashed: true, archivedAt: "2026-11-22T10:32:00.000Z" }),
                issue("4", "OPS"), // moved out of the library's teams
              ],
              "next-issues",
            ),
            p1: page([
              {
                id: "p1",
                name: "Launch",
                slugId: "ab",
                url: "pu",
                updatedAt: "2026-11-22T10:00:00.000Z",
                archivedAt: "2026-11-22T10:00:00.000Z",
              },
            ]),
            p2: page([], "next-docs"),
          },
        });
      }),
    );
    const c = createLinearConnector({ fetch });
    const first = await c.listChanges!(ctx({ teamKeys: ["eng"] }), since, null);
    if ("unavailable" in first) throw new Error();
    expect(first.upserts.map((r) => r.sourceId)).toEqual(["issue:1"]);
    expect(first.upserts[0]).toMatchObject({
      path: "ENG/ENG-1.md",
      version: "2026-11-22T10:30:00.000Z",
    });
    expect(first.deletes.sort()).toEqual(["issue:2", "issue:3", "issue:4", "project:p1"]);
    expect(first.cursor).toEqual({
      pending: [
        { phase: "issues", after: "next-issues" },
        { phase: "documents", after: "next-docs" },
      ],
    });

    const second = await c.listChanges!(ctx({ teamKeys: ["eng"] }), since, first.cursor);
    if ("unavailable" in second) throw new Error();
    expect(second.upserts.map((r) => r.sourceId)).toEqual(["issue:5"]);
    expect(second.cursor).toEqual({ pending: [{ phase: "documents", after: "next-docs" }] });
    expect(body(calls[1]!).query).toMatch(/p0: issues\(/);
    expect(body(calls[1]!).query).not.toMatch(/projects\(/);

    const third = await c.listChanges!(ctx({ teamKeys: ["eng"] }), since, second.cursor);
    if ("unavailable" in third) throw new Error();
    expect(third.upserts.map((r) => r.sourceId)).toEqual(["document:d1"]);
    expect(third.cursor).toBeNull();
    expect(body(calls[2]!).query).toMatch(/p0: documents\(/);
  });

  it("keeps an id once per page, its last state winning", async () => {
    const { fetch } = mockFetch(
      on("POST", "/graphql", () =>
        json({
          data: {
            p0: page([
              issue("1", "ENG"),
              issue("1", "ENG", { archivedAt: "2026-11-22T10:31:00.000Z" }),
              issue("2", "ENG"),
              issue("2", "ENG"),
            ]),
            p1: page([]),
            p2: page([]),
          },
        }),
      ),
    );
    const result = await createLinearConnector({ fetch }).listChanges!(ctx({}), since, null);
    if ("unavailable" in result) throw new Error();
    expect(result.upserts.map((r) => r.sourceId)).toEqual(["issue:2"]);
    expect(result.deletes).toEqual(["issue:1"]);
  });
});
