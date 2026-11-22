import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import { ConnectorError } from "./errors";
import { HttpClient, parseRetryAfter, readJson, unexpectedStatus, type HttpDeps } from "./http";
import { decodeText, IGNORED_DIRECTORIES, skipByPath } from "./ignore";
import type {
  ChangesPage,
  Connector,
  ConnectorContext,
  DeltaUnavailable,
  FetchResult,
  ListPage,
  SourceDocument,
  SourceDocumentRef,
} from "./index";
import { readTar } from "./tar";
import { stringSetting } from "./util";

/**
 * GitHub repositories (D4, D24): `github_public` reads any public repository, with a token
 * of Shoko's own GitHub App installation when the worker has one (rate limit only), else
 * unauthenticated; `github` reads a repository through the customer's installation of the
 * Shoko GitHub App, with an installation token the worker mints for that one repository
 * (`ctx.credential`, see github-app.ts). No customer token is ever pasted or stored.
 *
 * Listing walks the git tree of the branch head (one recursive call, or per sub-tree when
 * GitHub truncates). `sourceId` and `path` are the repository path; `version` is the blob
 * sha, so unchanged files are skipped without downloading. Content comes from the
 * tarball, streamed and filtered in memory, when many files changed; from the blob API
 * for a handful.
 *
 * Delta (D14a): the stored commit against the branch head, one request (a conditional one
 * with the stored ETag, which GitHub does not count against the rate limit when it answers
 * 304). When the head moved, the old and new recursive trees are diffed by blob sha: exact
 * for any number of files, renames (delete + add), removals, force pushes, and the same
 * ignore, symlink and submodule rules as the full listing. When a tree is truncated
 * (over 100,000 entries) or the old tree is gone, the compare API is used instead, but only
 * when the head is strictly ahead (compare lists a merge-base diff, which misses changes on
 * the old side of a rewritten history) and it returned fewer than 300 files (its cap, with
 * no truncation flag). Otherwise the delta is unavailable and the daily full sync catches up.
 */

const API = "https://api.github.com";
/** Above this many changed files, one tarball download beats one blob request each. */
const TARBALL_THRESHOLD = 25;
/** The compare API lists at most this many files, without saying it truncated. */
const COMPARE_FILE_CAP = 300;

export interface GithubOptions extends HttpDeps {
  /**
   * Token for `github_public` when the context carries none (live tests). The worker passes
   * Shoko's own installation token as `ctx.credential` instead.
   */
  publicToken?: string | null;
  /** Fetch through one tarball from this many changed files (default 25). */
  tarballThreshold?: number;
}

interface Repo {
  owner: string;
  name: string;
}

interface GithubCursor extends Record<string, unknown> {
  branch: string;
  commit: string;
  /** Root tree of `commit` (absent in cursors saved before deltas existed). */
  tree?: string;
  etag?: string | null;
  /** Trees still to list, when GitHub truncated the recursive listing. */
  queue: Array<{ sha: string; prefix: string }>;
}

/** Where a delta starts: the snapshot the last successful sync read. */
interface GithubDelta extends Record<string, unknown> {
  branch: string;
  commit: string;
  tree: string | null;
  /** ETag of the `commits/{branch}` response for `commit`. */
  etag: string | null;
}

interface CompareFile {
  filename: string;
  status: string;
  sha?: string | null;
  previous_filename?: string;
}

/** `GET /repos/{owner}/{repo}`, the fields Shoko reads. */
interface RepoInfo {
  default_branch: string;
  private?: boolean;
  /** "public", "private" or "internal" (GitHub Enterprise). */
  visibility?: string;
}

/** Public, by both fields GitHub reports (either one marking it otherwise counts). */
function isPublicRepo(info: RepoInfo): boolean {
  return info.private !== true && (info.visibility === undefined || info.visibility === "public");
}

interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** Accepts `owner/name`, `github.com/owner/name`, or any github.com URL of the repository. */
export function parseRepo(input: unknown): Repo & { refHint?: string } {
  const raw = typeof input === "string" ? input.trim() : "";
  const help = "Enter it as owner/name, for example vercel/next.js, or paste its github.com URL.";
  if (!raw) throw new ConnectorError("config", `The repository is missing. ${help}`);
  let parts: string[];
  if (/^(https?:\/\/)?(www\.)?github\.com\//i.test(raw)) {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    parts = url.pathname.split("/").filter(Boolean);
  } else if (/^[a-z]+:\/\//i.test(raw) || raw.includes("@")) {
    throw new ConnectorError("config", `Only github.com repositories are supported. ${help}`);
  } else {
    parts = raw.split("/").filter(Boolean);
    if (parts.length !== 2)
      throw new ConnectorError("config", `"${raw}" is not a repository. ${help}`);
  }
  const owner = parts[0] ?? "";
  const name = (parts[1] ?? "").replace(/\.git$/, "");
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") {
    throw new ConnectorError("config", `"${raw.slice(0, 100)}" is not a repository. ${help}`);
  }
  const refHint = parts[2] === "tree" && parts.length === 4 ? parts[3] : undefined;
  return refHint ? { owner, name, refHint } : { owner, name };
}

export function githubRateLimitWait(res: Response, now: number): number | null {
  if (res.status !== 403 && res.status !== 429) return null;
  const retryAfter = parseRetryAfter(res.headers.get("retry-after"), now);
  if (retryAfter !== null) return retryAfter;
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    if (Number.isFinite(reset)) return Math.max(1000, reset * 1000 - now + 1000);
  }
  return null;
}

/** Git's blob id: sha1 of `blob <size>\0<content>`. */
export function gitBlobSha(data: Uint8Array): string {
  return createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function createGithubConnector(
  type: "github" | "github_public",
  options: GithubOptions = {},
): Connector {
  const isPublic = type === "github_public";

  function client(ctx: ConnectorContext) {
    const token = isPublic
      ? ctx.credential?.trim() || options.publicToken || null
      : ctx.credential?.trim();
    if (!isPublic && !token) {
      throw new ConnectorError(
        "auth",
        "This library has no access through the Shoko GitHub App. Add the repository again through the app.",
      );
    }
    return new HttpClient({
      ...options,
      service: "GitHub",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "Shoko (stillshoko.com)",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      rateLimitWait: githubRateLimitWait,
      // The tarball endpoint answers with a redirect to GitHub's download host, and a renamed
      // or transferred repository answers 301 to `/repositories/<id>/…` on the API host, which
      // GitHub asks clients to follow. Nothing else: the token never leaves GitHub's hosts.
      allowRedirect: (u) => u.hostname === "codeload.github.com" || u.hostname === "api.github.com",
    });
  }

  function repoOf(ctx: ConnectorContext) {
    // `url` is accepted for libraries created before the field was named `repo`.
    return parseRepo(ctx.config.repo ?? ctx.config.url);
  }

  function slug(repo: Repo) {
    return `${repo.owner}/${repo.name}`;
  }

  async function errorFor(res: Response, repo: Repo, what: string): Promise<ConnectorError> {
    const body = await readJson<{ message?: string }>(res);
    const name = slug(repo);
    if (res.status === 401) {
      return isPublic
        ? new ConnectorError(
            "unavailable",
            "Shoko's own GitHub access is not working right now. Shoko will try again on the next sync.",
            { detail: "401 with Shoko's own installation token" },
          )
        : new ConnectorError(
            "unavailable",
            "GitHub did not accept the Shoko GitHub App's access for this repository. Shoko will try again on the next sync.",
            { detail: "401 with an installation token" },
          );
    }
    if (res.status === 404) {
      return isPublic
        ? new ConnectorError(
            "not_found",
            `${what} was not found on GitHub. Check the spelling, and that ${name} is public. For a private repository, add it through the Shoko GitHub App.`,
          )
        : new ConnectorError(
            "not_found",
            `${what} was not found through the Shoko GitHub App. Check that the branch exists and that the app's installation still includes ${name}.`,
          );
    }
    if (res.status === 403 || res.status === 451) {
      return new ConnectorError(
        "forbidden",
        isPublic
          ? `GitHub refused access to ${name}.`
          : `GitHub refused access to ${name} through the Shoko GitHub App. An owner of the account may have to approve the app's permissions.`,
        { detail: `${res.status} ${body?.message ?? ""}`.trim() },
      );
    }
    if (res.status === 409 && /empty/i.test(body?.message ?? "")) {
      return new ConnectorError("not_found", `${name} is empty. Push a commit, then sync again.`);
    }
    return unexpectedStatus("GitHub", res, `/repos/${name}`);
  }

  async function getJson<T>(
    http: HttpClient,
    ctx: ConnectorContext,
    path: string,
    repo: Repo,
    what: string,
  ): Promise<T> {
    const res = await http.request(`${API}${path}`, { signal: ctx.signal });
    if (!res.ok) throw await errorFor(res, repo, what);
    return (await res.json()) as T;
  }

  function repoInfo(http: HttpClient, ctx: ConnectorContext, repo: Repo) {
    return getJson<RepoInfo>(
      http,
      ctx,
      `/repos/${repo.owner}/${repo.name}`,
      repo,
      `The repository ${slug(repo)}`,
    );
  }

  /**
   * Second security review I-9: a public library re-checks, at the start of every listing
   * and every delta, that the repository is still public. Without it, a repository made
   * private later would keep syncing whenever Shoko's own token can read it (D24: the own
   * installation covers only public repositories, so this is the second wall).
   * Nothing is listed or fetched when it is not.
   */
  async function assertStillPublic(http: HttpClient, ctx: ConnectorContext, repo: Repo) {
    const info = await repoInfo(http, ctx, repo);
    if (!isPublicRepo(info)) {
      throw new ConnectorError(
        "forbidden",
        `${slug(repo)} is no longer public on GitHub, so Shoko stopped syncing it and added nothing from it. What was indexed while it was public stays searchable until you delete the library. To keep syncing it, delete this library and add the repository through the Shoko GitHub App.`,
        { detail: `visibility ${info.visibility ?? (info.private ? "private" : "unknown")}` },
      );
    }
    return info;
  }

  async function resolveHead(http: HttpClient, ctx: ConnectorContext, known?: RepoInfo) {
    const repo = repoOf(ctx);
    let branch = stringSetting(ctx.config, "ref") ?? repo.refHint;
    if (!branch) branch = (known ?? (await repoInfo(http, ctx, repo))).default_branch;
    const head = await headCommit(http, ctx, repo, branch, null);
    if (head === "not_modified") throw new Error("unreachable: no ETag was sent");
    return { repo, branch, ...head };
  }

  /** The branch head; "not_modified" when it still matches `etag`. */
  async function headCommit(
    http: HttpClient,
    ctx: ConnectorContext,
    repo: Repo,
    branch: string,
    etag: string | null,
  ): Promise<"not_modified" | { commit: string; tree: string; etag: string | null }> {
    const res = await http.request(
      `${API}/repos/${repo.owner}/${repo.name}/commits/${encodeURIComponent(branch)}`,
      { signal: ctx.signal, ...(etag ? { headers: { "if-none-match": etag } } : {}) },
    );
    if (res.status === 304) {
      await res.body?.cancel();
      return "not_modified";
    }
    if (!res.ok) throw await errorFor(res, repo, `The branch "${branch}" in ${slug(repo)}`);
    const body = (await res.json()) as { sha: string; commit: { tree: { sha: string } } };
    return { commit: body.sha, tree: body.commit.tree.sha, etag: res.headers.get("etag") };
  }

  /** A whole recursive tree, or null when GitHub truncated it or it no longer exists. */
  async function recursiveTree(
    http: HttpClient,
    ctx: ConnectorContext,
    repo: Repo,
    sha: string,
  ): Promise<TreeEntry[] | null> {
    const res = await http.request(
      `${API}/repos/${repo.owner}/${repo.name}/git/trees/${sha}?recursive=1`,
      { signal: ctx.signal },
    );
    if (res.status === 404 || res.status === 422) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) throw await errorFor(res, repo, `The repository ${slug(repo)}`);
    const body = (await res.json()) as { tree: TreeEntry[]; truncated: boolean };
    return body.truncated ? null : body.tree;
  }

  /** Indexable files of a tree by path, with the same rules as the full listing. */
  function refsOf(repo: Repo, branch: string, tree: TreeEntry[]) {
    const out = new Map<string, SourceDocumentRef>();
    for (const e of tree) {
      const ref = toRef(repo, branch, e);
      if (ref) out.set(ref.path, ref);
    }
    return out;
  }

  /**
   * Changes between two commits from the compare API, or null when it cannot be trusted:
   * the base is gone, history was rewritten (not strictly ahead), or the file list may be
   * cut at its cap. `head` gives exact file modes and sizes when its tree is known.
   */
  async function compareChanges(
    http: HttpClient,
    ctx: ConnectorContext,
    repo: Repo,
    branch: string,
    from: string,
    to: string,
    head: Map<string, SourceDocumentRef> | null,
  ): Promise<{ upserts: SourceDocumentRef[]; deletes: string[] } | null> {
    const res = await http.request(
      `${API}/repos/${repo.owner}/${repo.name}/compare/${from}...${to}?per_page=1`,
      { signal: ctx.signal },
    );
    if (res.status === 404 || res.status === 422) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) throw await errorFor(res, repo, `The repository ${slug(repo)}`);
    const body = (await res.json()) as { status: string; files?: CompareFile[] };
    const files = body.files ?? [];
    if (body.status !== "ahead" && body.status !== "identical") return null;
    if (files.length >= COMPARE_FILE_CAP) return null;
    const upserts: SourceDocumentRef[] = [];
    const deletes: string[] = [];
    for (const f of files) {
      if (f.status === "unchanged") continue;
      if (f.status === "removed") {
        deletes.push(f.filename);
        continue;
      }
      if (f.status === "renamed" && f.previous_filename) deletes.push(f.previous_filename);
      const ref = head
        ? head.get(f.filename)
        : f.sha
          ? toRef(repo, branch, { path: f.filename, mode: "100644", type: "blob", sha: f.sha })
          : null;
      // Not an indexable file at the head (symlink, submodule, ignored path): make sure an
      // earlier version is gone, as the full listing would leave it out.
      if (ref) upserts.push(ref);
      else deletes.push(f.filename);
    }
    return { upserts, deletes };
  }

  function toRef(repo: Repo, branch: string, e: TreeEntry): SourceDocumentRef | null {
    if (e.type !== "blob" || e.mode === "120000" || e.mode === "160000") return null;
    if (skipByPath(e.path)) return null;
    const name = e.path.split("/").at(-1)!;
    return {
      sourceId: e.path,
      path: e.path,
      title: name,
      url: `https://github.com/${repo.owner}/${repo.name}/blob/${encodePath(branch)}/${encodePath(e.path)}`,
      version: e.sha,
      ...(e.size === undefined ? {} : { bytes: e.size }),
    };
  }

  async function listTree(
    http: HttpClient,
    ctx: ConnectorContext,
    repo: Repo,
    branch: string,
    sha: string,
    prefix: string,
  ) {
    const base = `/repos/${repo.owner}/${repo.name}/git/trees/${sha}`;
    const what = `The branch "${branch}" in ${slug(repo)}`;
    const full = await getJson<{ tree: TreeEntry[]; truncated: boolean }>(
      http,
      ctx,
      `${base}?recursive=1`,
      repo,
      what,
    );
    const docs: SourceDocumentRef[] = [];
    const queue: GithubCursor["queue"] = [];
    let entries = full.tree;
    if (full.truncated) {
      // Too big for one response (GitHub caps recursive trees). List this level only and
      // queue each sub-tree, skipping ignored directories without listing them.
      const level = await getJson<{ tree: TreeEntry[] }>(http, ctx, base, repo, what);
      entries = level.tree.filter((e) => e.type !== "tree");
      for (const e of level.tree) {
        if (e.type === "tree" && !IGNORED_DIRECTORIES.has(e.path)) {
          queue.push({ sha: e.sha, prefix: `${prefix}${e.path}/` });
        }
      }
    }
    for (const e of entries) {
      const ref = toRef(repo, branch, { ...e, path: `${prefix}${e.path}` });
      if (ref) docs.push(ref);
    }
    return { docs, queue };
  }

  async function fetchBlob(
    http: HttpClient,
    ctx: ConnectorContext,
    ref: SourceDocumentRef,
  ): Promise<SourceDocument | null> {
    const repo = repoOf(ctx);
    const path = ref.version
      ? `/repos/${repo.owner}/${repo.name}/git/blobs/${ref.version}`
      : `/repos/${repo.owner}/${repo.name}/contents/${encodePath(ref.path)}${
          stringSetting(ctx.config, "ref")
            ? `?ref=${encodeURIComponent(stringSetting(ctx.config, "ref")!)}`
            : ""
        }`;
    const res = await http.request(`${API}${path}`, {
      signal: ctx.signal,
      headers: { accept: "application/vnd.github.raw+json" },
    });
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) throw await errorFor(res, repo, `The file ${ref.path}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const decoded = decodeText(ref.path, bytes);
    if ("skip" in decoded) return null;
    return { ...ref, version: gitBlobSha(bytes), bytes: bytes.length, content: decoded.text };
  }

  async function* fetchTarball(
    http: HttpClient,
    ctx: ConnectorContext,
    refs: SourceDocumentRef[],
  ): AsyncGenerator<FetchResult> {
    const { repo, commit } = await resolveHead(http, ctx);
    const wanted = new Map(refs.map((r) => [r.path, r]));
    const res = await http.request(`${API}/repos/${repo.owner}/${repo.name}/tarball/${commit}`, {
      signal: ctx.signal,
      timeoutMs: 15 * 60_000,
    });
    if (!res.ok || !res.body) throw await errorFor(res, repo, `The repository ${slug(repo)}`);
    const gunzip = createGunzip();
    const source = Readable.fromWeb(res.body as unknown as NodeWebStream<Uint8Array>);
    source.on("error", (e) => gunzip.destroy(e));
    const stream = source.pipe(gunzip);
    const stripRoot = (p: string) => p.slice(p.indexOf("/") + 1);
    try {
      for await (const entry of readTar(stream, {
        want: (p) => wanted.has(stripRoot(p)),
      })) {
        if (!entry.data) continue;
        const path = stripRoot(entry.path);
        const ref = wanted.get(path);
        if (!ref) continue;
        wanted.delete(path);
        const decoded = decodeText(path, entry.data);
        yield {
          ref,
          document:
            "skip" in decoded
              ? null
              : {
                  ...ref,
                  version: gitBlobSha(entry.data),
                  bytes: entry.data.length,
                  content: decoded.text,
                },
        };
        if (wanted.size === 0) break;
      }
    } finally {
      source.destroy();
      gunzip.destroy();
    }
    // Listed but not in the archive: deleted since the listing.
    for (const ref of wanted.values()) yield { ref, document: null };
  }

  return {
    type,

    async validate(ctx) {
      const http = client(ctx);
      const repo = repoOf(ctx);
      const info = isPublic ? await repoInfo(http, ctx, repo) : undefined;
      if (info && !isPublicRepo(info)) {
        throw new ConnectorError(
          "config",
          `${slug(repo)} is private. Add it through the Shoko GitHub App instead.`,
        );
      }
      await resolveHead(http, ctx, info);
    },

    async list(ctx, cursor): Promise<ListPage> {
      const http = client(ctx);
      const repo = repoOf(ctx);
      const state = cursor as GithubCursor | null;
      const deltaCursor = (c: Pick<GithubCursor, "branch" | "commit" | "tree" | "etag">) =>
        ({
          branch: c.branch,
          commit: c.commit,
          tree: c.tree ?? null,
          etag: c.etag ?? null,
        }) satisfies GithubDelta;
      if (!state) {
        const info = isPublic ? await assertStillPublic(http, ctx, repo) : undefined;
        const head = await resolveHead(http, ctx, info);
        const { docs, queue } = await listTree(http, ctx, repo, head.branch, head.tree, "");
        const at = { branch: head.branch, commit: head.commit, tree: head.tree, etag: head.etag };
        return {
          documents: docs,
          cursor: queue.length ? ({ ...at, queue } satisfies GithubCursor) : null,
          deltaCursor: deltaCursor(at),
        };
      }
      const [next, ...rest] = state.queue;
      if (!next) return { documents: [], cursor: null, deltaCursor: deltaCursor(state) };
      const { docs, queue } = await listTree(http, ctx, repo, state.branch, next.sha, next.prefix);
      const remaining = [...queue, ...rest];
      return {
        documents: docs,
        cursor: remaining.length ? { ...state, queue: remaining } : null,
        deltaCursor: deltaCursor(state),
      };
    },

    async listChanges(ctx, since): Promise<ChangesPage | DeltaUnavailable> {
      const http = client(ctx);
      const repo = repoOf(ctx);
      if (isPublic) await assertStillPublic(http, ctx, repo);
      const base = since.cursor as Partial<GithubDelta> | null;
      if (!base?.commit || !base.branch) return { unavailable: "no base commit recorded" };
      const configured = stringSetting(ctx.config, "ref") ?? repo.refHint;
      const branch = configured ?? base.branch;
      let head: Awaited<ReturnType<typeof headCommit>>;
      try {
        head = await headCommit(http, ctx, repo, branch, base.etag ?? null);
      } catch (error) {
        // The default branch was renamed or deleted: the full sync resolves the new one.
        if (!configured && error instanceof ConnectorError && error.kind === "not_found") {
          return { unavailable: `branch ${branch} not found` };
        }
        throw error;
      }
      const at: GithubDelta =
        head === "not_modified"
          ? { branch, commit: base.commit, tree: base.tree ?? null, etag: base.etag ?? null }
          : { branch, commit: head.commit, tree: head.tree, etag: head.etag };
      const done = (upserts: SourceDocumentRef[], deletes: string[]): ChangesPage => ({
        upserts,
        deletes,
        cursor: null,
        deltaCursor: at,
        complete: true,
      });
      if (at.commit === base.commit) return done([], []);

      const after = at.tree ? await recursiveTree(http, ctx, repo, at.tree) : null;
      const before = after && base.tree ? await recursiveTree(http, ctx, repo, base.tree) : null;
      const headRefs = after ? refsOf(repo, branch, after) : null;
      if (headRefs && before) {
        const old = refsOf(repo, branch, before);
        const upserts = [...headRefs.values()].filter(
          (r) => old.get(r.path)?.version !== r.version,
        );
        const deletes = [...old.keys()].filter((p) => !headRefs.has(p));
        return done(upserts, deletes);
      }
      const compared = await compareChanges(
        http,
        ctx,
        repo,
        branch,
        base.commit,
        at.commit,
        headRefs,
      );
      if (!compared) {
        return { unavailable: `cannot diff ${base.commit.slice(0, 7)}..${at.commit.slice(0, 7)}` };
      }
      return done(compared.upserts, compared.deletes);
    },

    async fetch(ctx, ref) {
      return fetchBlob(client(ctx), ctx, ref);
    },

    async *fetchMany(ctx, refs) {
      const http = client(ctx);
      if (refs.length >= (options.tarballThreshold ?? TARBALL_THRESHOLD)) {
        yield* fetchTarball(http, ctx, refs);
        return;
      }
      for (const ref of refs) yield { ref, document: await fetchBlob(http, ctx, ref) };
    },
  };
}
