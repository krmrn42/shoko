import { describe, expect, it } from "vitest";
import { createGithubConnector, gitBlobSha } from "../src/github";
import { ctx, json, mockFetch, on } from "./helpers";

/**
 * D14a, GitHub delta against recorded responses. Shapes follow the REST reference
 * (api version 2022-11-28): commits/{ref}, git/trees/{sha}?recursive=1 (`truncated`),
 * compare/{base}...{head} (`status`, `files[].status`, `previous_filename`, 300-file cap).
 */
const sha = (s: string) => gitBlobSha(Buffer.from(s));
const REPO = "/repos/acme/docs";
const since = (cursor: Record<string, unknown> | null) => ({
  cursor,
  lastSyncStartedAt: new Date("2026-11-22T10:00:00Z"),
});
const base = { branch: "main", commit: "c1", tree: "t1", etag: 'W/"e1"' };
const blob = (path: string, content: string, extra: Record<string, unknown> = {}) => ({
  path,
  mode: "100644",
  type: "blob",
  sha: sha(content),
  size: content.length,
  ...extra,
});
const head = (commit: string, tree: string) =>
  on("GET", `${REPO}/commits/main`, () =>
    json({ sha: commit, commit: { tree: { sha: tree } } }, 200, { etag: `W/"${commit}"` }),
  );

describe("GitHub delta", () => {
  it("records the listed commit, tree and ETag as the delta cursor", async () => {
    const { fetch } = mockFetch(
      on("GET", `${REPO}/commits/main`, () =>
        json({ sha: "c1", commit: { tree: { sha: "t1" } } }, 200, { etag: 'W/"e1"' }),
      ),
      on("GET", /\/git\/trees\/t1\?recursive=1$/, () =>
        json({ truncated: false, tree: [blob("a.md", "a")] }),
      ),
    );
    const page = await createGithubConnector("github", { fetch }).list(
      ctx({ repo: "acme/docs", ref: "main" }),
      null,
    );
    expect(page.deltaCursor).toEqual(base);
  });

  it("costs one conditional request when nothing was pushed (two for a public library)", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", REPO, () => json({ default_branch: "main", private: false, visibility: "public" })),
      on("GET", `${REPO}/commits/main`, (call) =>
        call.headers["if-none-match"] === 'W/"e1"'
          ? new Response(null, { status: 304 })
          : json({ sha: "c1", commit: { tree: { sha: "t1" } } }),
      ),
    );
    const c = createGithubConnector("github", { fetch });
    // No ref configured: the branch comes from the cursor, so no default-branch lookup.
    const page = await c.listChanges!(ctx({ repo: "acme/docs" }), since(base), null);
    expect(page).toEqual({
      upserts: [],
      deletes: [],
      cursor: null,
      deltaCursor: base,
      complete: true,
    });
    expect(calls).toHaveLength(1);

    // Without an ETag, an unchanged head is still one request.
    const page2 = await c.listChanges!(
      ctx({ repo: "acme/docs" }),
      since({ ...base, etag: null }),
      null,
    );
    expect(page2).toMatchObject({ upserts: [], deletes: [] });
    expect(calls).toHaveLength(2);

    // A public library first checks the repository is still public (security review I-9).
    const pub = createGithubConnector("github_public", { fetch });
    expect(await pub.listChanges!(ctx({ repo: "acme/docs" }, null), since(base), null)).toEqual(
      page,
    );
    expect(calls.slice(2).map((call) => call.url.pathname)).toEqual([REPO, `${REPO}/commits/main`]);
  });

  it("diffs the old and new trees: changes, additions, removals, renames, and the listing's rules", async () => {
    const { fetch, calls } = mockFetch(
      head("c2", "t2"),
      on("GET", /\/git\/trees\/t1\?recursive=1$/, () =>
        json({
          truncated: false,
          tree: [
            blob("README.md", "old readme"),
            blob("same.md", "same"),
            blob("gone.md", "gone"),
            blob("old-name.md", "moved"),
            blob("link.md", "target", { mode: "120000" }),
          ],
        }),
      ),
      on("GET", /\/git\/trees\/t2\?recursive=1$/, () =>
        json({
          truncated: false,
          tree: [
            blob("README.md", "new readme"),
            blob("same.md", "same"),
            blob("docs/new-name.md", "moved"),
            blob("added.md", "added"),
            blob("node_modules/x/index.js", "x"),
            blob("logo.png", "png"),
            blob("link.md", "target2", { mode: "120000" }),
            { path: "sub", mode: "160000", type: "commit", sha: "s" },
          ],
        }),
      ),
    );
    const page = await createGithubConnector("github", { fetch }).listChanges!(
      ctx({ repo: "acme/docs", ref: "main" }),
      since(base),
      null,
    );
    if ("unavailable" in page) throw new Error(page.unavailable);
    expect(page.upserts.map((r) => r.path).sort()).toEqual([
      "README.md",
      "added.md",
      "docs/new-name.md",
    ]);
    expect(page.upserts.find((r) => r.path === "README.md")).toMatchObject({
      sourceId: "README.md",
      version: sha("new readme"),
      bytes: 10,
      url: "https://github.com/acme/docs/blob/main/README.md",
    });
    expect(page.deletes.sort()).toEqual(["gone.md", "old-name.md"]);
    expect(page).toMatchObject({
      complete: true,
      cursor: null,
      deltaCursor: { branch: "main", commit: "c2", tree: "t2", etag: 'W/"c2"' },
    });
    expect(calls.map((c) => c.url.pathname)).toEqual([
      `${REPO}/commits/main`,
      `${REPO}/git/trees/t2`,
      `${REPO}/git/trees/t1`,
    ]);
  });

  it("uses the compare API when the old tree is gone and the head is strictly ahead", async () => {
    const { fetch, calls } = mockFetch(
      head("c2", "t2"),
      on("GET", /\/git\/trees\/t1\?recursive=1$/, () => json({ message: "Not Found" }, 404)),
      on("GET", /\/git\/trees\/t2\?recursive=1$/, () =>
        json({
          truncated: false,
          tree: [blob("a.md", "a2"), blob("b2.md", "b"), blob("l.md", "x", { mode: "120000" })],
        }),
      ),
      on("GET", /\/compare\/c1\.\.\.c2/, () =>
        json({
          status: "ahead",
          files: [
            { filename: "a.md", status: "modified", sha: sha("a2") },
            { filename: "b2.md", status: "renamed", previous_filename: "b.md", sha: sha("b") },
            { filename: "c.md", status: "removed", sha: null },
            { filename: "l.md", status: "added", sha: sha("x") },
          ],
        }),
      ),
    );
    const page = await createGithubConnector("github", { fetch }).listChanges!(
      ctx({ repo: "acme/docs", ref: "main" }),
      since(base),
      null,
    );
    if ("unavailable" in page) throw new Error(page.unavailable);
    expect(page.upserts.map((r) => [r.path, r.version, r.bytes])).toEqual([
      ["a.md", sha("a2"), 2],
      ["b2.md", sha("b"), 1],
    ]);
    // The symlink is not indexable: removed in case an earlier version was.
    expect(page.deletes.sort()).toEqual(["b.md", "c.md", "l.md"]);
    expect(calls.at(-1)!.url.search).toBe("?per_page=1");
  });

  it("uses compare alone when the trees are too big to list whole", async () => {
    const { fetch } = mockFetch(
      head("c2", "t2"),
      on("GET", /\/git\/trees\/t2\?recursive=1$/, () => json({ truncated: true, tree: [] })),
      on("GET", /\/compare\/c1\.\.\.c2/, () =>
        json({
          status: "ahead",
          files: [
            { filename: "src/a.ts", status: "added", sha: "s1" },
            { filename: "node_modules/x.js", status: "added", sha: "s2" },
          ],
        }),
      ),
    );
    const page = await createGithubConnector("github", { fetch }).listChanges!(
      ctx({ repo: "acme/docs", ref: "main" }),
      since(base),
      null,
    );
    if ("unavailable" in page) throw new Error(page.unavailable);
    expect(page.upserts.map((r) => [r.path, r.version])).toEqual([["src/a.ts", "s1"]]);
    expect(page.deletes).toEqual(["node_modules/x.js"]);
  });

  const capped = Array.from({ length: 300 }, (_, i) => ({
    filename: `f${i}.md`,
    status: "added",
    sha: "x",
  }));
  it.each([
    ["history was rewritten", { status: "diverged", files: [] }, 200],
    ["compare hit its 300-file cap", { status: "ahead", files: capped }, 200],
    ["the base commit is gone", { message: "No common ancestor" }, 404],
  ])("is unavailable when %s and the trees cannot be diffed", async (_why, body, status) => {
    const { fetch } = mockFetch(
      head("c2", "t2"),
      on("GET", /\/git\/trees\/t2\?recursive=1$/, () => json({ truncated: true, tree: [] })),
      on("GET", /\/compare\//, () => json(body, status)),
    );
    const page = await createGithubConnector("github", { fetch }).listChanges!(
      ctx({ repo: "acme/docs", ref: "main" }),
      since(base),
      null,
    );
    expect(page).toMatchObject({ unavailable: expect.stringMatching(/cannot diff c1..c2/) });
  });

  it("is unavailable without a base commit or when the remembered default branch is gone", async () => {
    const c = createGithubConnector("github", {
      fetch: mockFetch(on("GET", `${REPO}/commits/main`, () => json({ message: "x" }, 404))).fetch,
    });
    expect(await c.listChanges!(ctx({ repo: "acme/docs" }), since(null), null)).toMatchObject({
      unavailable: expect.any(String),
    });
    expect(await c.listChanges!(ctx({ repo: "acme/docs" }), since(base), null)).toMatchObject({
      unavailable: "branch main not found",
    });
    // A branch the customer configured is an error they must fix.
    await expect(
      c.listChanges!(ctx({ repo: "acme/docs", ref: "main" }), since(base), null),
    ).rejects.toMatchObject({ kind: "not_found" });
  });
});
