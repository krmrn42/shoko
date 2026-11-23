import { describe, expect, it } from "vitest";
import { createGithubConnector, gitBlobSha, parseRepo } from "../src/github";
import { decodeText, skipByPath } from "../src/ignore";
import { readTar } from "../src/tar";
import { collect, ctx, fakeSleep, json, makeTarGz, mockFetch, on } from "./helpers";

const sha = (s: string) => gitBlobSha(Buffer.from(s));
const REPO = "/repos/acme/docs";

function githubApi(
  tree: Array<{ path: string; type?: string; mode?: string; size?: number; sha?: string }>,
  extra: Parameters<typeof mockFetch> = [],
) {
  return mockFetch(
    ...extra,
    on("GET", REPO, () => json({ default_branch: "main", private: false })),
    on("GET", `${REPO}/commits/main`, () =>
      json({ sha: "c".repeat(40), commit: { tree: { sha: "t-root" } } }),
    ),
    on("GET", `${REPO}/git/trees/t-root`, () =>
      json({
        truncated: false,
        tree: tree.map((e) => ({
          mode: "100644",
          type: "blob",
          sha: sha(e.path),
          size: 10,
          ...e,
        })),
      }),
    ),
  );
}

describe("parseRepo", () => {
  it.each([
    ["acme/docs", "acme", "docs"],
    ["https://github.com/acme/docs", "acme", "docs"],
    ["github.com/acme/docs.git", "acme", "docs"],
    ["https://github.com/acme/docs/tree/main/src", "acme", "docs"],
  ])("accepts %s", (input, owner, name) => {
    expect(parseRepo(input)).toMatchObject({ owner, name });
  });

  it("takes the branch hint from a /tree/<branch> URL", () => {
    expect(parseRepo("https://github.com/acme/docs/tree/release").refHint).toBe("release");
  });

  it.each(["", "acme", "https://gitlab.com/acme/docs", "git@github.com:acme/docs.git", "a/b/c"])(
    "rejects %j with a readable message",
    (input) => {
      expect(() => parseRepo(input)).toThrow(/repository|github\.com/i);
    },
  );
});

describe("ignore rules", () => {
  it.each([
    ["node_modules/react/index.js", "ignored"],
    ["packages/app/dist/main.js", "ignored"],
    ["vendor/github.com/x/y.go", "ignored"],
    [".git/config", "ignored"],
    ["pnpm-lock.yaml", "ignored"],
    ["sub/Cargo.lock", "ignored"],
    ["public/app.min.js", "ignored"],
    ["assets/logo.png", "binary"],
    ["docs/manual.PDF", "binary"],
  ])("skips %s (%s)", (path, reason) => {
    expect(skipByPath(path)).toBe(reason);
  });

  it.each(["README.md", "src/index.ts", "bin/cli.js", "docs/build-guide.md", "Makefile"])(
    "keeps %s",
    (path) => {
      expect(skipByPath(path)).toBeNull();
    },
  );

  it("sniffs binary bytes, LFS pointers and minified bundles", () => {
    expect(decodeText("a.txt", Buffer.from([0x68, 0x00, 0x69]))).toEqual({ skip: "binary" });
    expect(decodeText("a.txt", Buffer.from([0xff, 0xfe, 0xfd]))).toEqual({ skip: "binary" });
    const lfs = "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 123\n";
    expect(decodeText("model.bin.txt", Buffer.from(lfs))).toEqual({ skip: "lfs_pointer" });
    expect(decodeText("bundle.js", Buffer.from("x".repeat(5000)))).toEqual({ skip: "minified" });
    expect(decodeText("a.md", Buffer.from("﻿# Title\n"))).toEqual({ text: "# Title\n" });
  });
});

describe("readTar", () => {
  it("streams entries, honours pax long names and the global header", async () => {
    const long = `root/${"deep/".repeat(30)}file.md`;
    const tgz = makeTarGz(
      [
        { path: "root/", type: "dir" },
        { path: "root/a.md", data: "alpha" },
        { path: "root/b.bin", data: Buffer.alloc(3000, 1) },
        { path: long, data: "long name" },
      ],
      "f".repeat(40),
    );
    const { gunzipSync } = await import("node:zlib");
    const raw = gunzipSync(tgz);
    // Feed it in awkward chunk sizes.
    async function* chunks() {
      for (let i = 0; i < raw.length; i += 777) yield raw.subarray(i, i + 777);
    }
    let comment = "";
    const entries = await collect(
      readTar(chunks(), {
        want: (p) => p.endsWith(".md"),
        onGlobalHeader: (h) => (comment = h.comment ?? ""),
      }),
    );
    expect(comment).toBe("f".repeat(40));
    const files = entries.filter((e) => e.type === "file");
    expect(files.map((e) => e.path)).toEqual(["root/a.md", "root/b.bin", long]);
    expect(Buffer.from(files[0]!.data!).toString()).toBe("alpha");
    expect(files[1]!.data).toBeUndefined();
    expect(Buffer.from(files[2]!.data!).toString()).toBe("long name");
  });
});

describe("GitHub connector", () => {
  it("lists the tree with ignore rules, blob shas as versions and github.com URLs", async () => {
    const { fetch } = githubApi([
      { path: "README.md" },
      { path: "docs", type: "tree", mode: "040000" },
      { path: "docs/guide.md" },
      { path: "node_modules/x/index.js" },
      { path: "yarn.lock" },
      { path: "logo.png" },
      { path: "link.md", mode: "120000" },
      { path: "submodule", type: "commit", mode: "160000" },
      { path: "big.txt", size: 5_000_000 },
    ]);
    const c = createGithubConnector("github_public", { fetch });
    const page = await c.list(ctx({ repo: "acme/docs" }, null), null);
    expect(page.cursor).toBeNull();
    expect(page.documents.map((d) => d.path)).toEqual(["README.md", "docs/guide.md", "big.txt"]);
    const guide = page.documents[1]!;
    expect(guide).toMatchObject({
      sourceId: "docs/guide.md",
      title: "guide.md",
      version: sha("docs/guide.md"),
      url: "https://github.com/acme/docs/blob/main/docs/guide.md",
    });
    // Over-cap files are listed with their size; the sync engine skips them by `bytes`.
    expect(page.documents[2]!.bytes).toBe(5_000_000);
  });

  it("walks sub-trees one per page when GitHub truncates the recursive tree", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", `${REPO}/commits/main`, () =>
        json({ sha: "c1", commit: { tree: { sha: "root" } } }),
      ),
      on("GET", /\/git\/trees\/root\?recursive=1$/, () => json({ truncated: true, tree: [] })),
      on("GET", /\/git\/trees\/root$/, () =>
        json({
          tree: [
            { path: "README.md", mode: "100644", type: "blob", sha: "r1", size: 5 },
            { path: "src", mode: "040000", type: "tree", sha: "src" },
            { path: "node_modules", mode: "040000", type: "tree", sha: "nm" },
          ],
        }),
      ),
      on("GET", /\/git\/trees\/src\?recursive=1$/, () =>
        json({
          truncated: false,
          tree: [{ path: "a/b.ts", mode: "100644", type: "blob", sha: "b1", size: 5 }],
        }),
      ),
    );
    const c = createGithubConnector("github", { fetch });
    const first = await c.list(ctx({ repo: "acme/docs", ref: "main" }), null);
    expect(first.documents.map((d) => d.path)).toEqual(["README.md"]);
    expect(first.cursor).toMatchObject({ queue: [{ sha: "src", prefix: "src/" }] });
    const second = await c.list(ctx({ repo: "acme/docs", ref: "main" }), first.cursor);
    expect(second.documents.map((d) => d.path)).toEqual(["src/a/b.ts"]);
    expect(second.cursor).toBeNull();
    expect(calls.some((c) => c.url.pathname.endsWith("/trees/nm"))).toBe(false);
    expect(calls[0]!.headers.authorization).toBe("Bearer secret-token");
  });

  it("fetches many files from one streamed tarball, skipping binaries and LFS pointers", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 30; i++) files[`docs/page-${i}.md`] = `# Page ${i}\n`;
    const tgz = makeTarGz([
      ...Object.entries(files).map(([p, data]) => ({ path: `acme-docs-c1/${p}`, data })),
      {
        path: "acme-docs-c1/docs/lfs.md",
        data: "version https://git-lfs.github.com/spec/v1\noid sha256:x\nsize 9\n",
      },
      { path: "acme-docs-c1/docs/unwanted.md", data: "not requested" },
    ]);
    const { fetch, calls } = mockFetch(
      on("GET", REPO, () => json({ default_branch: "main" })),
      on("GET", `${REPO}/commits/main`, () => json({ sha: "c1", commit: { tree: { sha: "t" } } })),
      on(
        "GET",
        `${REPO}/tarball/c1`,
        () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://codeload.github.com/acme/docs/legacy.tar.gz/c1" },
          }),
      ),
      on("GET", "/acme/docs/legacy.tar.gz/c1", (call) => {
        expect(call.url.hostname).toBe("codeload.github.com");
        return new Response(tgz);
      }),
    );
    const c = createGithubConnector("github_public", { fetch });
    const refs = [...Object.keys(files), "docs/lfs.md", "docs/deleted.md"].map((p) => ({
      sourceId: p,
      path: p,
      version: "stale",
    }));
    const results = await collect(c.fetchMany!(ctx({ repo: "acme/docs" }, null), refs));
    expect(results).toHaveLength(32);
    const byPath = new Map(results.map((r) => [r.ref.path, r.document]));
    expect(byPath.get("docs/page-3.md")).toMatchObject({
      content: "# Page 3\n",
      version: sha("# Page 3\n"),
    });
    expect(byPath.get("docs/lfs.md")).toBeNull();
    expect(byPath.get("docs/deleted.md")).toBeNull();
    expect(calls.filter((c) => c.url.pathname.includes("/git/blobs/"))).toHaveLength(0);
  });

  it("fetches a few files through the blob API", async () => {
    const { fetch, calls } = mockFetch(
      on("GET", `${REPO}/git/blobs/s1`, (call) => {
        expect(call.headers.accept).toBe("application/vnd.github.raw+json");
        return new Response("hello");
      }),
      on("GET", `${REPO}/git/blobs/gone`, () => json({ message: "Not Found" }, 404)),
    );
    const c = createGithubConnector("github", { fetch });
    const results = await collect(
      c.fetchMany!(ctx({ repo: "acme/docs" }), [
        { sourceId: "a.md", path: "a.md", version: "s1" },
        { sourceId: "b.md", path: "b.md", version: "gone" },
      ]),
    );
    expect(results.map((r) => r.document?.content ?? null)).toEqual(["hello", null]);
    expect(calls).toHaveLength(2);
  });

  it("explains a missing public repository, a refused installation token and an unknown branch", async () => {
    const notFound = mockFetch(on("GET", /.*/, () => json({ message: "Not Found" }, 404)));
    await expect(
      createGithubConnector("github_public", { fetch: notFound.fetch }).validate(
        ctx({ repo: "acme/nope" }, null),
      ),
    ).rejects.toThrow(/not found on GitHub.*public/);

    const badToken = mockFetch(on("GET", /.*/, () => json({ message: "Bad credentials" }, 401)));
    await expect(
      createGithubConnector("github", { fetch: badToken.fetch }).validate(
        ctx({ repo: "acme/docs" }),
      ),
    ).rejects.toMatchObject({
      // D24: an installation token minted moments ago; retry at the next sync.
      kind: "unavailable",
      message: expect.stringMatching(/did not accept the Shoko GitHub App's access/),
    });

    const noBranch = mockFetch(
      on("GET", REPO, () => json({ default_branch: "main" })),
      on("GET", `${REPO}/commits/nope`, () => json({ message: "No commit found" }, 404)),
    );
    await expect(
      createGithubConnector("github", { fetch: noBranch.fetch }).validate(
        ctx({ repo: "acme/docs", ref: "nope" }),
      ),
    ).rejects.toThrow(/branch "nope"/);

    await expect(
      createGithubConnector("github", { fetch: noBranch.fetch }).validate(
        ctx({ repo: "acme/docs" }, null),
      ),
    ).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/Shoko GitHub App/) });
  });

  it("follows GitHub's 301 for a renamed or transferred repository, and no other host", async () => {
    // GitHub answers the old name with 301 to /repositories/<id>/… on the API host
    // (seen in production for sindresorhus/ansi-regex, now chalk/ansi-regex).
    const moved = (path: string) => () =>
      new Response(null, {
        status: 301,
        headers: { location: `https://api.github.com/repositories/42${path}` },
      });
    const { fetch, calls } = mockFetch(
      on("GET", "/repos/acme/old-name", moved("")),
      on("GET", "/repos/acme/old-name/commits/main", moved("/commits/main")),
      on("GET", "/repos/acme/old-name/git/trees/t-root", moved("/git/trees/t-root")),
      on("GET", "/repositories/42", () => json({ default_branch: "main", private: false })),
      on("GET", "/repositories/42/commits/main", () =>
        json({ sha: "c".repeat(40), commit: { tree: { sha: "t-root" } } }),
      ),
      on("GET", "/repositories/42/git/trees/t-root", () =>
        json({
          truncated: false,
          tree: [{ path: "README.md", mode: "100644", type: "blob", sha: sha("r"), size: 10 }],
        }),
      ),
    );
    const c = createGithubConnector("github_public", { fetch });
    await c.validate(ctx({ repo: "acme/old-name" }, null));
    const page = await c.list(ctx({ repo: "acme/old-name" }, null), null);
    expect(page.documents.map((d) => d.path)).toEqual(["README.md"]);
    expect(calls.every((call) => call.url.hostname === "api.github.com")).toBe(true);

    const elsewhere = mockFetch(
      on(
        "GET",
        REPO,
        () => new Response(null, { status: 301, headers: { location: "https://evil.example/x" } }),
      ),
    );
    await expect(
      createGithubConnector("github_public", { fetch: elsewhere.fetch }).validate(
        ctx({ repo: "acme/docs" }, null),
      ),
    ).rejects.toThrow(/redirected the request to evil\.example/);
  });

  it("refuses a private repository as a public library", async () => {
    const { fetch } = mockFetch(
      on("GET", REPO, () => json({ default_branch: "main", private: true })),
      on("GET", `${REPO}/commits/main`, () => json({ sha: "c1", commit: { tree: { sha: "t" } } })),
    );
    await expect(
      createGithubConnector("github_public", { fetch }).validate(ctx({ repo: "acme/docs" }, null)),
    ).rejects.toThrow(/is private/);
  });

  describe("a public library whose repository stopped being public (security review I-9)", () => {
    // With Shoko's own installation token the API can still read a repository its owner can see,
    // so a public library re-checks visibility on every run, with the token sent.
    const madePrivate = (info: Record<string, unknown>) =>
      mockFetch(
        on("GET", REPO, () => json({ default_branch: "main", ...info })),
        on("GET", `${REPO}/commits/main`, () =>
          json({ sha: "c".repeat(40), commit: { tree: { sha: "t-root" } } }),
        ),
        on("GET", `${REPO}/git/trees/t-root`, () =>
          json({
            truncated: false,
            tree: [{ path: "secret.md", mode: "100644", type: "blob", sha: "s", size: 5 }],
          }),
        ),
      );

    it.each([
      { private: true, visibility: "private" },
      { private: false, visibility: "internal" },
      { private: true },
    ])("lists nothing for %j, with a message for the owner", async (info) => {
      const { fetch, calls } = madePrivate(info);
      const c = createGithubConnector("github_public", { fetch, publicToken: "shoko-token" });
      await expect(c.list(ctx({ repo: "acme/docs" }, null), null)).rejects.toMatchObject({
        kind: "forbidden",
        message: expect.stringMatching(/acme\/docs is no longer public on GitHub/),
      });
      expect(calls.map((call) => call.url.pathname)).toEqual([REPO]);
      expect(calls[0]!.headers.authorization).toBe("Bearer shoko-token");
    });

    it("follows GitHub's 301 for a renamed repository and still sees that it is private", async () => {
      const { fetch, calls } = mockFetch(
        on(
          "GET",
          "/repos/acme/old-name",
          () =>
            new Response(null, {
              status: 301,
              headers: { location: "https://api.github.com/repositories/42" },
            }),
        ),
        on("GET", "/repositories/42", () =>
          json({ default_branch: "main", private: true, visibility: "private" }),
        ),
      );
      const c = createGithubConnector("github_public", { fetch, publicToken: "shoko-token" });
      await expect(c.list(ctx({ repo: "acme/old-name" }, null), null)).rejects.toMatchObject({
        kind: "forbidden",
        message: expect.stringMatching(/acme\/old-name is no longer public/),
      });
      expect(calls.map((call) => call.url.pathname)).toEqual([
        "/repos/acme/old-name",
        "/repositories/42",
      ]);
    });

    it("stops a delta the same way, before asking for changes", async () => {
      const { fetch, calls } = madePrivate({ private: true, visibility: "private" });
      const c = createGithubConnector("github_public", { fetch, publicToken: "shoko-token" });
      await expect(
        c.listChanges!(
          ctx({ repo: "acme/docs" }, null),
          {
            cursor: { branch: "main", commit: "c1", tree: "t1", etag: null },
            lastSyncStartedAt: new Date(),
          },
          null,
        ),
      ).rejects.toMatchObject({ kind: "forbidden" });
      expect(calls.map((call) => call.url.pathname)).toEqual([REPO]);
    });

    it("keeps listing a repository that is still public, with one repository request", async () => {
      const { fetch, calls } = madePrivate({ private: false, visibility: "public" });
      const page = await createGithubConnector("github_public", { fetch }).list(
        ctx({ repo: "acme/docs" }, null),
        null,
      );
      expect(page.documents.map((d) => d.path)).toEqual(["secret.md"]);
      expect(calls.filter((call) => call.url.pathname === REPO)).toHaveLength(1);
    });

    it("does not check a private library, which reads with the customer's own token", async () => {
      const { fetch, calls } = madePrivate({ private: true, visibility: "private" });
      const page = await createGithubConnector("github", { fetch }).list(
        ctx({ repo: "acme/docs", ref: "main" }),
        null,
      );
      expect(page.documents).toHaveLength(1);
      expect(calls.map((call) => call.url.pathname)).not.toContain(REPO);
    });
  });

  it("waits for the primary rate limit reset when it is close, and reports it when far", async () => {
    const now = 1_000_000;
    let n = 0;
    const s = fakeSleep();
    const close = mockFetch(
      on("GET", REPO, () => {
        n++;
        return n === 1
          ? json({ message: "API rate limit exceeded" }, 403, {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": String(now / 1000 + 20),
            })
          : json({ default_branch: "main" });
      }),
      on("GET", `${REPO}/commits/main`, () => json({ sha: "c1", commit: { tree: { sha: "t" } } })),
      on("GET", `${REPO}/git/trees/t`, () => json({ truncated: false, tree: [] })),
    );
    await createGithubConnector("github_public", {
      fetch: close.fetch,
      sleep: s.sleep,
      now: () => now,
    }).list(ctx({ repo: "acme/docs" }, null), null);
    expect(s.waits).toEqual([21_000]);

    const far = mockFetch(
      on("GET", REPO, () =>
        json({ message: "API rate limit exceeded" }, 403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(now / 1000 + 3000),
        }),
      ),
    );
    await expect(
      createGithubConnector("github_public", {
        fetch: far.fetch,
        sleep: s.sleep,
        now: () => now,
      }).list(ctx({ repo: "acme/docs" }, null), null),
    ).rejects.toMatchObject({ kind: "rate_limited", message: expect.stringMatching(/rate limit/) });
  });
});
