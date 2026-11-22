import { adfToMarkdown } from "./adf";
import { atlassianSession, siteNotFound, type AtlassianSession } from "./atlassian";
import { ConnectorError } from "./errors";
import type { HttpDeps } from "./http";
import type {
  ChangesPage,
  Connector,
  ConnectorContext,
  FetchResult,
  SourceDocument,
  SourceDocumentRef,
} from "./index";
import { storageToMarkdown } from "./storage-html";
import { chunks, DELTA_OVERLAP_MS, keyList, metadataHeader, pathSegment } from "./util";

/**
 * Confluence Cloud (D4) through the v2 REST API. One listing page is one space: all its
 * current pages (metadata only, 250 per request) so paths can be built from the parent
 * chain, `SPACE/Ancestor/Title.md`. Bodies are fetched 50 at a time with
 * `GET /pages?id=...&body-format=atlas_doc_format` and converted from ADF; a page without
 * an ADF body falls back to the storage format.
 *
 * `sourceId` is the page id, `version` the page version number. Page titles are unique per
 * space in Confluence; if two still map to one path (folders, sanitised characters), the
 * later page id gets its id appended.
 *
 * Delta (D14a): `GET /wiki/api/v2/pages?space-id=...&status=current,archived,trashed
 * &sort=-modified-date`, newest first, read until a page older than the last sync start
 * minus DELTA_OVERLAP_MS (one request when nothing changed; the space ids come from the
 * last full sync). Timestamps are absolute (`version.createdAt`), so no time-zone trap, as
 * CQL `lastmodified` would have. Archived or trashed pages are removals. A changed page's
 * path is rebuilt from its ancestors (one request per ancestor not in the page); pages
 * whose parent was renamed or moved, and the rare title collision that the full listing
 * disambiguates with the page id, keep their old path until the daily full sync.
 */
const PAGE_LIMIT = 250;
const FETCH_BATCH = 50;

interface Space {
  id: string;
  key: string;
  name: string;
}

interface ConfluenceCursor extends Record<string, unknown> {
  spaces: Space[];
  index: number;
}

/** v2 `GET /pages` takes at most this many `space-id` values. */
const SPACE_IDS_PER_REQUEST = 100;

interface ConfluenceDeltaCursor extends Record<string, unknown> {
  spaces: Space[];
  /** Index of the group of SPACE_IDS_PER_REQUEST spaces being read. */
  group: number;
  /** The `_links.next` of the page being read, or null for the group's first page. */
  next: string | null;
}

interface PageMeta {
  id: string;
  title: string;
  status?: string;
  spaceId?: string;
  parentId?: string | null;
  parentType?: string | null;
  version?: { number: number; createdAt?: string };
  _links?: { webui?: string };
}

interface PageWithBody extends PageMeta {
  body?: {
    atlas_doc_format?: { value?: string };
    storage?: { value?: string };
  };
}

interface Paged<T> {
  results: T[];
  _links?: { next?: string; base?: string };
}

export function createConfluenceConnector(options: HttpDeps = {}): Connector {
  const session = (ctx: ConnectorContext) => atlassianSession(ctx, "Confluence", options);
  const spaceKeys = (ctx: ConnectorContext) => keyList(ctx.config, "spaceKeys", "space");
  /** Space key by space id, filled while listing (the fetch header shows it). */
  const spaceKeyById = new Map<string, string>();

  async function all<T>(s: AtlassianSession, ctx: ConnectorContext, first: string): Promise<T[]> {
    const out: T[] = [];
    let path: string | undefined = first;
    while (path) {
      const page: Paged<T> | null = await s.get<Paged<T>>(path, ctx);
      if (!page) throw siteNotFound(s.site, "Confluence");
      out.push(...page.results);
      // `_links.next` is relative to the site, e.g. /wiki/api/v2/spaces?cursor=...
      const next: string | undefined = page._links?.next;
      path = next ? (next.startsWith("/wiki/") ? next : `/wiki${next}`) : undefined;
    }
    return out;
  }

  async function resolveSpaces(s: AtlassianSession, ctx: ConnectorContext): Promise<Space[]> {
    const keys = spaceKeys(ctx);
    const query = keys.length ? `keys=${keys.map(encodeURIComponent).join(",")}` : "status=current";
    const spaces = await all<Space>(s, ctx, `/wiki/api/v2/spaces?${query}&limit=250`);
    const found = new Set(spaces.map((sp) => sp.key.toUpperCase()));
    const missing = keys.filter((k) => !found.has(k));
    if (missing.length) {
      throw new ConnectorError(
        "not_found",
        `Confluence has no space ${missing.join(", ")} that this account can see. The space key is in the address of the space, after /spaces/.`,
      );
    }
    return spaces
      .map((sp) => ({ id: sp.id, key: sp.key, name: sp.name }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  async function folderTitle(
    s: AtlassianSession,
    ctx: ConnectorContext,
    id: string,
    cache: Map<string, { title: string; parentId: string | null } | null>,
  ) {
    if (!cache.has(id)) {
      const folder = await s.get<{ title: string; parentId?: string | null; parentType?: string }>(
        `/wiki/api/v2/folders/${id}`,
        ctx,
      );
      cache.set(id, folder ? { title: folder.title, parentId: folder.parentId ?? null } : null);
    }
    return cache.get(id)!;
  }

  /** Path segments of a page's ancestors (pages and folders). */
  function ancestry(
    s: AtlassianSession,
    ctx: ConnectorContext,
    pageById: (id: string) => Promise<PageMeta | undefined>,
    folders: Map<string, { title: string; parentId: string | null } | null>,
  ) {
    return async (page: PageMeta): Promise<string[]> => {
      const out: string[] = [];
      let parentId = page.parentId ?? null;
      let parentType = page.parentType ?? "page";
      for (let depth = 0; parentId && depth < 30; depth++) {
        if (parentType === "folder") {
          const folder = await folderTitle(s, ctx, parentId, folders);
          if (!folder) break;
          out.unshift(pathSegment(folder.title));
          const parentPage = folder.parentId ? await pageById(folder.parentId) : undefined;
          parentId = folder.parentId;
          parentType = parentPage ? "page" : "folder";
          continue;
        }
        const parent = await pageById(parentId);
        if (!parent) break;
        out.unshift(pathSegment(parent.title));
        parentId = parent.parentId ?? null;
        parentType = parent.parentType ?? "page";
      }
      return out;
    };
  }

  function toRef(s: AtlassianSession, page: PageMeta, path: string): SourceDocumentRef {
    return {
      sourceId: page.id,
      path,
      title: page.title,
      url: page._links?.webui
        ? `${s.site}/wiki${page._links.webui}`
        : `${s.site}/wiki/pages/viewpage.action?pageId=${page.id}`,
      ...(page.version
        ? {
            version: String(page.version.number),
            ...(page.version.createdAt ? { updatedAt: new Date(page.version.createdAt) } : {}),
          }
        : {}),
    };
  }

  async function listSpace(s: AtlassianSession, ctx: ConnectorContext, space: Space) {
    const pages = await all<PageMeta>(
      s,
      ctx,
      `/wiki/api/v2/spaces/${space.id}/pages?status=current&sort=id&limit=${PAGE_LIMIT}`,
    );
    spaceKeyById.set(space.id, space.key);
    const byId = new Map(pages.map((p) => [p.id, p]));
    const folders = new Map<string, { title: string; parentId: string | null } | null>();
    const ancestorsOf = ancestry(s, ctx, async (id) => byId.get(id), folders);

    const refs: SourceDocumentRef[] = [];
    const used = new Set<string>();
    for (const page of [...pages].sort(
      (a, b) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id),
    )) {
      const dir = [pathSegment(space.key), ...(await ancestorsOf(page))].join("/");
      let path = `${dir}/${pathSegment(page.title)}.md`;
      if (used.has(path.toLowerCase())) path = `${dir}/${pathSegment(page.title)} ${page.id}.md`;
      used.add(path.toLowerCase());
      refs.push(toRef(s, page, path));
    }
    return refs;
  }

  function render(ref: SourceDocumentRef, page: PageWithBody): SourceDocument | null {
    let body = "";
    const adf = page.body?.atlas_doc_format?.value;
    if (adf) body = adfToMarkdown(adf);
    if (!body && page.body?.storage?.value) body = storageToMarkdown(page.body.storage.value);
    const header = metadataHeader(page.title, [
      ["Space", page.spaceId ? spaceKeyById.get(page.spaceId) : null],
      ["Version", page.version?.number ?? null],
      ["Updated", page.version?.createdAt?.slice(0, 10)],
      ["URL", ref.url],
    ]);
    return {
      ...ref,
      title: page.title,
      ...(page.version ? { version: String(page.version.number) } : {}),
      content: [header, body].filter(Boolean).join("\n\n"),
    };
  }

  async function* fetchBatch(
    ctx: ConnectorContext,
    refs: SourceDocumentRef[],
  ): AsyncGenerator<FetchResult> {
    const s = session(ctx);
    for (const batch of chunks(refs, FETCH_BATCH)) {
      const ids = batch.map((r) => encodeURIComponent(r.sourceId)).join(",");
      const get = async (format: string) =>
        (
          await s.get<Paged<PageWithBody>>(
            `/wiki/api/v2/pages?id=${ids}&body-format=${format}&limit=${FETCH_BATCH}`,
            ctx,
          )
        )?.results ?? [];
      const pages = new Map((await get("atlas_doc_format")).map((p) => [p.id, p]));
      const noAdf = batch.filter((r) => {
        const p = pages.get(r.sourceId);
        return p && !p.body?.atlas_doc_format?.value;
      });
      if (noAdf.length) {
        for (const p of await get("storage")) {
          const existing = pages.get(p.id);
          if (existing && !existing.body?.atlas_doc_format?.value) pages.set(p.id, p);
        }
      }
      for (const ref of batch) {
        const page = pages.get(ref.sourceId);
        yield { ref, document: page && page.status !== "trashed" ? render(ref, page) : null };
      }
    }
  }

  return {
    type: "confluence",

    async validate(ctx) {
      const s = session(ctx);
      const spaces = await resolveSpaces(s, ctx);
      if (spaces.length === 0) {
        throw new ConnectorError("not_found", "This account cannot see any Confluence spaces.");
      }
    },

    async list(ctx, cursor) {
      const s = session(ctx);
      const state: ConfluenceCursor = (cursor as ConfluenceCursor | null) ?? {
        spaces: await resolveSpaces(s, ctx),
        index: 0,
      };
      const deltaCursor = { spaces: state.spaces };
      const space = state.spaces[state.index];
      if (!space) return { documents: [], cursor: null, deltaCursor };
      const documents = await listSpace(s, ctx, space);
      const next =
        state.index + 1 < state.spaces.length ? { ...state, index: state.index + 1 } : null;
      return { documents, cursor: next, deltaCursor };
    },

    async listChanges(ctx, since, cursor): Promise<ChangesPage> {
      const s = session(ctx);
      const stored = (since.cursor as { spaces?: Space[] } | null)?.spaces;
      const state: ConfluenceDeltaCursor = (cursor as ConfluenceDeltaCursor | null) ?? {
        spaces: stored?.length ? stored : await resolveSpaces(s, ctx),
        group: 0,
        next: null,
      };
      for (const sp of state.spaces) spaceKeyById.set(sp.id, sp.key);
      const groups = chunks(state.spaces, SPACE_IDS_PER_REQUEST);
      const group = groups[state.group] ?? [];
      const cutoff = since.lastSyncStartedAt.getTime() - DELTA_OVERLAP_MS;
      const path =
        state.next ??
        `/wiki/api/v2/pages?space-id=${group.map((g) => g.id).join(",")}&status=current,archived,trashed&sort=-modified-date&limit=${PAGE_LIMIT}`;
      const page = await s.get<Paged<PageMeta>>(path, ctx);
      if (!page) throw siteNotFound(s.site, "Confluence");

      const cache = new Map<string, PageMeta | null>(page.results.map((p) => [p.id, p]));
      const pageById = async (id: string) => {
        if (!cache.has(id)) {
          cache.set(id, await s.get<PageMeta>(`/wiki/api/v2/pages/${encodeURIComponent(id)}`, ctx));
        }
        const p = cache.get(id);
        return p && p.status !== "trashed" && p.status !== "deleted" ? p : undefined;
      };
      const ancestorsOf = ancestry(s, ctx, pageById, new Map());
      const upserts: SourceDocumentRef[] = [];
      const deletes: string[] = [];
      let reachedCutoff = false;
      for (const p of page.results) {
        const modified = Date.parse(p.version?.createdAt ?? "");
        // Newest first: everything after the first page older than the cutoff is older.
        if (Number.isFinite(modified) && modified < cutoff) {
          reachedCutoff = true;
          break;
        }
        if (p.status && p.status !== "current") {
          deletes.push(p.id);
          continue;
        }
        const key = (p.spaceId && spaceKeyById.get(p.spaceId)) || group[0]?.key || "";
        const dir = [pathSegment(key), ...(await ancestorsOf(p))].join("/");
        upserts.push(toRef(s, p, `${dir}/${pathSegment(p.title)}.md`));
      }
      const nextLink = page._links?.next;
      let next: ConfluenceDeltaCursor | null = null;
      if (!reachedCutoff && nextLink) {
        next = {
          ...state,
          next: nextLink.startsWith("/wiki/") ? nextLink : `/wiki${nextLink}`,
        };
      } else if (state.group + 1 < groups.length) {
        next = { ...state, group: state.group + 1, next: null };
      }
      return {
        upserts,
        deletes,
        cursor: next,
        deltaCursor: { spaces: state.spaces },
        // Trash and archive show up only when they count as a modification; permanent
        // deletion, moves to an unselected space and lost access never do.
        complete: false,
      };
    },

    async fetch(ctx, ref) {
      for await (const r of fetchBatch(ctx, [ref])) return r.document;
      return null;
    },

    fetchMany(ctx, refs) {
      return fetchBatch(ctx, refs);
    },
  };
}
