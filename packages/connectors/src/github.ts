import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import { ConnectorError } from "./errors";
import { HttpClient, parseRetryAfter, readJson, unexpectedStatus, type HttpDeps } from "./http";
import { decodeText, IGNORED_DIRECTORIES, skipByPath } from "./ignore";
import type {
  Connector,
  ConnectorContext,
  FetchResult,
  ListPage,
  SourceDocument,
  SourceDocumentRef,
} from "./index";
import { readTar } from "./tar";
import { stringSetting } from "./util";

/**
 * GitHub repositories (D4): `github_public` reads any public repository with an optional
 * Shoko-owned token, `github` reads a private one with the customer's fine-grained token.
 *
 * Listing walks the git tree of the branch head (one recursive call, or per sub-tree when
 * GitHub truncates). `sourceId` and `path` are the repository path; `version` is the blob
 * sha, so unchanged files are skipped without downloading. Content comes from the
 * tarball, streamed and filtered in memory, when many files changed; from the blob API
 * for a handful.
 */

const API = "https://api.github.com";
/** Above this many changed files, one tarball download beats one blob request each. */
const TARBALL_THRESHOLD = 25;

export interface GithubOptions extends HttpDeps {
  /** Shoko-owned token for `github_public` (GITHUB_TOKEN). */
  publicToken?: string | null;
}

interface Repo {
  owner: string;
  name: string;
}

interface GithubCursor extends Record<string, unknown> {
  branch: string;
  commit: string;
  /** Trees still to list, when GitHub truncated the recursive listing. */
  queue: Array<{ sha: string; prefix: string }>;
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

function githubRateLimitWait(res: Response, now: number): number | null {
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
    const token = isPublic ? options.publicToken : ctx.credential?.trim();
    if (!isPublic && !token) {
      throw new ConnectorError(
        "auth",
        "The GitHub token is missing. Create a fine-grained personal access token and paste it.",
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
      // The tarball endpoint answers with a redirect to GitHub's download host.
      allowRedirect: (u) => u.hostname === "codeload.github.com",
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
            { detail: "401 with the Shoko-owned GITHUB_TOKEN" },
          )
        : new ConnectorError(
            "auth",
            "GitHub did not accept the token. It may be mistyped, expired or revoked. Create a new fine-grained token and paste it again.",
          );
    }
    if (res.status === 404) {
      return isPublic
        ? new ConnectorError(
            "not_found",
            `${what} was not found on GitHub. Check the spelling, and that ${name} is public. For a private repository, add it as a private GitHub library with a token.`,
          )
        : new ConnectorError(
            "not_found",
            `${what} was not found with this token. Check the spelling, and that the token's repository access includes ${name} with Contents: Read-only.`,
          );
    }
    if (res.status === 403 || res.status === 451) {
      return new ConnectorError(
        "forbidden",
        isPublic
          ? `GitHub refused access to ${name}.`
          : `GitHub refused access to ${name}. If it belongs to an organization, an owner may have to approve the token, or the organization may block fine-grained tokens.`,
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

  async function resolveHead(http: HttpClient, ctx: ConnectorContext) {
    const repo = repoOf(ctx);
    const base = `/repos/${repo.owner}/${repo.name}`;
    let branch = stringSetting(ctx.config, "ref") ?? repo.refHint;
    if (!branch) {
      const info = await getJson<{ default_branch: string }>(
        http,
        ctx,
        base,
        repo,
        `The repository ${slug(repo)}`,
      );
      branch = info.default_branch;
    }
    const commit = await getJson<{ sha: string; commit: { tree: { sha: string } } }>(
      http,
      ctx,
      `${base}/commits/${encodeURIComponent(branch)}`,
      repo,
      `The branch "${branch}" in ${slug(repo)}`,
    );
    return { repo, branch, commit: commit.sha, tree: commit.commit.tree.sha };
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
      const { repo } = await resolveHead(http, ctx);
      if (isPublic) {
        const info = await getJson<{ private?: boolean }>(
          http,
          ctx,
          `/repos/${repo.owner}/${repo.name}`,
          repo,
          `The repository ${slug(repo)}`,
        );
        if (info.private) {
          throw new ConnectorError(
            "config",
            `${slug(repo)} is private. Add it as a private GitHub library with a token instead.`,
          );
        }
      }
    },

    async list(ctx, cursor): Promise<ListPage> {
      const http = client(ctx);
      const repo = repoOf(ctx);
      const state = cursor as GithubCursor | null;
      if (!state) {
        const head = await resolveHead(http, ctx);
        const { docs, queue } = await listTree(http, ctx, repo, head.branch, head.tree, "");
        return {
          documents: docs,
          cursor: queue.length
            ? ({ branch: head.branch, commit: head.commit, queue } satisfies GithubCursor)
            : null,
        };
      }
      const [next, ...rest] = state.queue;
      if (!next) return { documents: [], cursor: null };
      const { docs, queue } = await listTree(http, ctx, repo, state.branch, next.sha, next.prefix);
      const remaining = [...queue, ...rest];
      return {
        documents: docs,
        cursor: remaining.length ? { ...state, queue: remaining } : null,
      };
    },

    async fetch(ctx, ref) {
      return fetchBlob(client(ctx), ctx, ref);
    },

    async *fetchMany(ctx, refs) {
      const http = client(ctx);
      if (refs.length >= TARBALL_THRESHOLD) {
        yield* fetchTarball(http, ctx, refs);
        return;
      }
      for (const ref of refs) yield { ref, document: await fetchBlob(http, ctx, ref) };
    },
  };
}
