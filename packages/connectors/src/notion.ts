import { ConnectorError } from "./errors";
import { HttpClient, readJson, unexpectedStatus, type HttpDeps } from "./http";
import type { ChangesPage, Connector, ConnectorContext, SourceDocumentRef } from "./index";
import { DELTA_OVERLAP_MS, metadataHeader, pathSegment, requireCredential } from "./util";

/**
 * Notion (D4) with an internal integration secret. Every page the integration can reach
 * comes from `POST /v1/search` (database rows are pages too); content comes from
 * `GET /v1/pages/{id}/markdown` (API version 2026-03-11, `markdown_version=v2`), with a
 * header of the page's properties. Requests are spaced to stay under ~3 per second.
 *
 * Paths follow the page hierarchy: `Parent/Child/Title 1a2b3c4d5e6f.md`, the leaf carrying
 * the last 12 hex digits of the page id so two pages with the same title never collide.
 *
 * Delta (D14a): two searches, newest `last_edited_time` first, each read until a page older
 * than the last sync start minus DELTA_OVERLAP_MS (which also covers the minute-rounded
 * timestamps and the search index lagging behind edits): live pages (changes), then
 * `in_trash` pages (removals). Empty: two requests.
 */
const API = "https://api.notion.com/v1";
export const NOTION_VERSION = "2026-03-11";
const MAX_DEPTH = 12;

interface NotionCursor extends Record<string, unknown> {
  next: string;
}

/** Delta: live pages edited since the cutoff, then pages moved to the trash since then. */
interface NotionDeltaCursor extends Record<string, unknown> {
  phase: "live" | "trash";
  next: string | null;
}

type Parent =
  | { type: "page_id"; page_id: string }
  | { type: "data_source_id"; data_source_id: string; database_id?: string }
  | { type: "database_id"; database_id: string }
  | { type: "block_id"; block_id: string }
  | { type: "workspace"; workspace: true }
  | { type: string; [k: string]: unknown };

interface Page {
  object: "page";
  id: string;
  url: string;
  last_edited_time: string;
  in_trash?: boolean;
  is_archived?: boolean;
  archived?: boolean;
  parent: Parent;
  properties: Record<string, Property>;
}

type RichText = Array<{ plain_text?: string }>;
type Property = { type: string; [k: string]: unknown };

const plain = (rt: unknown) =>
  ((rt as RichText | undefined) ?? []).map((t) => t.plain_text ?? "").join("");

export function pageTitle(page: Pick<Page, "properties">): string {
  const prop = Object.values(page.properties ?? {}).find((p) => p.type === "title");
  return plain(prop?.title).trim() || "Untitled";
}

/** Database properties as short text, for the header above a row's content. */
export function propertyText(p: Property): string | null {
  const v = p[p.type] as unknown;
  switch (p.type) {
    case "title":
      return null;
    case "rich_text":
      return plain(v) || null;
    case "select":
    case "status":
      return (v as { name?: string } | null)?.name ?? null;
    case "multi_select":
      return ((v as Array<{ name: string }>) ?? []).map((o) => o.name).join(", ") || null;
    case "number":
      return v === null || v === undefined ? null : String(v);
    case "checkbox":
      return v ? "yes" : "no";
    case "date": {
      const d = v as { start?: string; end?: string | null } | null;
      return d?.start ? (d.end ? `${d.start} → ${d.end}` : d.start) : null;
    }
    case "people":
      return (
        ((v as Array<{ name?: string }>) ?? [])
          .map((u) => u.name ?? "")
          .filter(Boolean)
          .join(", ") || null
      );
    case "url":
    case "email":
    case "phone_number":
      return (v as string | null) ?? null;
    case "formula": {
      const f = v as { type?: string; [k: string]: unknown } | null;
      const out = f?.type ? f[f.type] : null;
      return out === null || out === undefined
        ? null
        : typeof out === "object"
          ? null
          : String(out);
    }
    case "created_time":
    case "last_edited_time":
      return typeof v === "string" ? v.slice(0, 10) : null;
    case "unique_id": {
      const u = v as { prefix?: string | null; number?: number } | null;
      return u?.number === undefined ? null : `${u.prefix ? `${u.prefix}-` : ""}${u.number}`;
    }
    default:
      return null;
  }
}

const compactId = (id: string) => id.replace(/-/g, "");

export function createNotionConnector(
  options: HttpDeps & { minIntervalMs?: number } = {},
): Connector {
  // One client per connector instance, so the request spacing covers the whole slice.
  let http: HttpClient | undefined;
  let httpToken: string | undefined;
  /** Per instance (one sync slice): titles and parents of pages and databases seen. */
  const nodes = new Map<string, { title: string; parent: Parent | null } | null>();
  const pages = new Map<string, Page>();

  function client(ctx: ConnectorContext) {
    const token = requireCredential(ctx.credential, "Notion integration secret");
    if (!http || httpToken !== token) {
      httpToken = token;
      http = new HttpClient({
        ...options,
        service: "Notion",
        minIntervalMs: options.minIntervalMs ?? 350,
        headers: {
          authorization: `Bearer ${token}`,
          "notion-version": NOTION_VERSION,
          "user-agent": "Shoko (stillshoko.com)",
        },
      });
    }
    return http;
  }

  async function call<T>(
    ctx: ConnectorContext,
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; data: T | undefined }> {
    const res = await client(ctx).request(`${API}${path}`, { ...init, signal: ctx.signal });
    const data = await readJson<T & { code?: string; message?: string }>(res);
    if (res.ok) return { status: res.status, data };
    if (res.status === 401) {
      throw new ConnectorError(
        "auth",
        "Notion did not accept the integration secret. It may be mistyped or the integration was deleted. Copy the secret again from the integration's settings.",
      );
    }
    if (res.status === 404 || res.status === 403) return { status: res.status, data: undefined };
    throw unexpectedStatus("Notion", res, path.split("?")[0]!);
  }

  async function lookup(
    ctx: ConnectorContext,
    kind: "page" | "data_source" | "database" | "block",
    id: string,
  ) {
    const key = `${kind}:${id}`;
    if (nodes.has(key)) return nodes.get(key)!;
    let entry: { title: string; parent: Parent | null } | null = null;
    if (kind === "page") {
      const cached = pages.get(id);
      const page = cached ?? (await call<Page>(ctx, `/pages/${id}`)).data;
      if (page) entry = { title: pageTitle(page), parent: page.parent };
    } else if (kind === "data_source") {
      const ds = (
        await call<{ title?: RichText; name?: string; parent?: Parent }>(ctx, `/data_sources/${id}`)
      ).data;
      if (ds)
        entry = { title: plain(ds.title) || ds.name || "Database", parent: ds.parent ?? null };
    } else if (kind === "database") {
      const db = (await call<{ title?: RichText; parent?: Parent }>(ctx, `/databases/${id}`)).data;
      if (db) entry = { title: plain(db.title) || "Database", parent: db.parent ?? null };
    } else {
      const block = (await call<{ parent?: Parent }>(ctx, `/blocks/${id}`)).data;
      // A block is not a path segment; it only leads to its page.
      if (block) entry = { title: "", parent: block.parent ?? null };
    }
    nodes.set(key, entry);
    return entry;
  }

  function parentRef(
    parent: Parent | null,
  ): { kind: "page" | "data_source" | "database" | "block"; id: string } | null {
    if (!parent) return null;
    if (parent.type === "page_id") return { kind: "page", id: parent.page_id as string };
    if (parent.type === "data_source_id")
      return { kind: "data_source", id: parent.data_source_id as string };
    if (parent.type === "database_id")
      return { kind: "database", id: parent.database_id as string };
    if (parent.type === "block_id") return { kind: "block", id: parent.block_id as string };
    return null;
  }

  async function pathFor(ctx: ConnectorContext, page: Page): Promise<string> {
    const segments: string[] = [];
    let parent = parentRef(page.parent);
    // Ancestors the integration cannot read end the path there.
    for (let depth = 0; parent && depth < MAX_DEPTH; depth++) {
      const node = await lookup(ctx, parent.kind, parent.id);
      if (!node) break;
      if (node.title) segments.unshift(pathSegment(node.title));
      parent = parentRef(node.parent);
    }
    const leaf = `${pathSegment(pageTitle(page))} ${compactId(page.id).slice(-12)}`;
    return [...segments, leaf].join("/") + ".md";
  }

  return {
    type: "notion",

    async validate(ctx) {
      const me = await call<{ id: string }>(ctx, "/users/me");
      if (!me.data) {
        throw new ConnectorError("auth", "Notion did not accept the integration secret.");
      }
      const found = await call<{ results: unknown[] }>(ctx, "/search", {
        method: "POST",
        body: { filter: { property: "object", value: "page" }, page_size: 1 },
      });
      if (!found.data?.results.length) {
        throw new ConnectorError(
          "forbidden",
          "The integration works, but no pages are shared with it yet. In Notion, open each top-level page you want searchable, choose ••• → Connections, and add the integration. Pages inside it are included.",
        );
      }
    },

    async list(ctx, cursor) {
      const body: Record<string, unknown> = {
        filter: { property: "object", value: "page" },
        // Ascending: a page edited during the sync moves to the end and is seen again,
        // never skipped.
        sort: { timestamp: "last_edited_time", direction: "ascending" },
        page_size: 100,
      };
      if (cursor) body.start_cursor = (cursor as NotionCursor).next;
      const { data } = await call<{
        results: Page[];
        has_more: boolean;
        next_cursor: string | null;
      }>(ctx, "/search", { method: "POST", body });
      if (!data)
        throw new ConnectorError("unavailable", "Notion search failed. Shoko will try again.");
      const live = data.results.filter(
        (p) => p.object === "page" && !p.in_trash && !p.is_archived && !p.archived,
      );
      for (const p of live) {
        pages.set(p.id, p);
        nodes.set(`page:${p.id}`, { title: pageTitle(p), parent: p.parent });
      }
      const documents: SourceDocumentRef[] = [];
      for (const p of live) {
        documents.push({
          sourceId: p.id,
          path: await pathFor(ctx, p),
          title: pageTitle(p),
          url: p.url,
          version: p.last_edited_time,
          updatedAt: new Date(p.last_edited_time),
        });
      }
      return {
        documents,
        cursor:
          data.has_more && data.next_cursor
            ? ({ next: data.next_cursor } satisfies NotionCursor)
            : null,
      };
    },

    async listChanges(ctx, since, cursor): Promise<ChangesPage> {
      const state: NotionDeltaCursor = (cursor as NotionDeltaCursor | null) ?? {
        phase: "live",
        next: null,
      };
      const cutoff = since.lastSyncStartedAt.getTime() - DELTA_OVERLAP_MS;
      const body: Record<string, unknown> = {
        filter: {
          property: "object",
          value: "page",
          ...(state.phase === "trash" ? { in_trash: true } : {}),
        },
        sort: { timestamp: "last_edited_time", direction: "descending" },
        page_size: 100,
      };
      if (state.next) body.start_cursor = state.next;
      const { data } = await call<{
        results: Page[];
        has_more: boolean;
        next_cursor: string | null;
      }>(ctx, "/search", { method: "POST", body });
      if (!data)
        throw new ConnectorError("unavailable", "Notion search failed. Shoko will try again.");

      const upserts: SourceDocumentRef[] = [];
      const deletes: string[] = [];
      let reachedCutoff = false;
      for (const p of data.results) {
        if (p.object !== "page") continue;
        // Newest first: the rest is older than the last sync (minus the overlap).
        if (Date.parse(p.last_edited_time) < cutoff) {
          reachedCutoff = true;
          break;
        }
        if (state.phase === "trash" || p.in_trash || p.is_archived || p.archived) {
          deletes.push(p.id);
          continue;
        }
        pages.set(p.id, p);
        nodes.set(`page:${p.id}`, { title: pageTitle(p), parent: p.parent });
        upserts.push({
          sourceId: p.id,
          path: await pathFor(ctx, p),
          title: pageTitle(p),
          url: p.url,
          version: p.last_edited_time,
          updatedAt: new Date(p.last_edited_time),
        });
      }
      let next: NotionDeltaCursor | null = null;
      if (!reachedCutoff && data.has_more && data.next_cursor) {
        next = { phase: state.phase, next: data.next_cursor };
      } else if (state.phase === "live") {
        next = { phase: "trash", next: null };
      }
      return {
        upserts,
        deletes,
        cursor: next,
        // Trash is listed; pages unshared from the integration, deleted permanently, or
        // whose edit did not move `last_edited_time` are left to the daily full sync.
        complete: false,
      };
    },

    async fetch(ctx, ref) {
      const md = await call<{ markdown: string; truncated?: boolean }>(
        ctx,
        `/pages/${ref.sourceId}/markdown?markdown_version=v2`,
      );
      if (!md.data) return null;
      const page =
        pages.get(ref.sourceId) ?? (await call<Page>(ctx, `/pages/${ref.sourceId}`)).data;
      const fields: Array<[string, string | null]> = Object.entries(page?.properties ?? {})
        .map(([name, p]) => [name, propertyText(p)] as [string, string | null])
        .filter(([, v]) => v !== null);
      const header = metadataHeader(ref.title ?? "Untitled", [
        ...fields,
        ["Last edited", page?.last_edited_time?.slice(0, 10) ?? null],
        ["URL", ref.url ?? null],
      ]);
      const note = md.data.truncated
        ? "\n\n_(This page is very long; Notion returned only its first part.)_"
        : "";
      return { ...ref, content: `${header}\n\n${md.data.markdown.trim()}${note}`.trim() };
    },
  };
}
