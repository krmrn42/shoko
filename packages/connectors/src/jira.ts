import { adfToMarkdown } from "./adf";
import { atlassianSession, siteNotFound } from "./atlassian";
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
import { chunks, DELTA_OVERLAP_MS, keyList, metadataHeader, pathSegment } from "./util";

/**
 * Jira Cloud (D4): issues from `POST /rest/api/3/search/jql` (token pagination; the old
 * `/search` is gone), descriptions and comments converted from ADF. `projectKeys` narrows
 * the JQL; without it the query is bounded by `project IS NOT EMPTY`, because the endpoint
 * rejects unbounded JQL.
 *
 * `sourceId` is the issue id (stable when an issue moves and its key changes), path
 * `PROJ/PROJ-123.md`, `version` the `updated` timestamp.
 *
 * Delta (D14a): `updated >= "<date>" ORDER BY updated ASC` across all projects (two calls
 * when empty: `myself` for the time zone JQL dates are read in, then the search). Issues
 * now outside `projectKeys` come back as removals. Deleted issues and lost access are not
 * visible to a search, so only the daily full sync removes them.
 */
const LIST_PAGE = 100;
const FETCH_BATCH = 50;
/** Search results embed at most 20 comments; more are paged from the comment endpoint. */
const MAX_COMMENTS = 500;

interface JiraCursor extends Record<string, unknown> {
  next: string;
}

interface Issue {
  id: string;
  key: string;
  fields: Record<string, unknown> & {
    summary?: string;
    updated?: string;
    project?: { key: string; name?: string };
  };
}

interface Comment {
  author?: { displayName?: string };
  body?: unknown;
  created?: string;
}

const FULL_FIELDS = [
  "summary",
  "description",
  "comment",
  "status",
  "issuetype",
  "priority",
  "assignee",
  "reporter",
  "labels",
  "components",
  "fixVersions",
  "parent",
  "resolution",
  "created",
  "updated",
  "project",
];

export function buildJql(projectKeys: string[], ids?: string[]): string {
  const clauses: string[] = [];
  if (projectKeys.length)
    clauses.push(`project in (${projectKeys.map((k) => `"${k}"`).join(", ")})`);
  else clauses.push("project IS NOT EMPTY");
  if (ids) clauses.push(`id in (${ids.map((id) => id.replace(/\D/g, "")).join(", ")})`);
  return `${clauses.join(" AND ")} ORDER BY created ASC`;
}

/**
 * A JQL date for `instant` in `timeZone`: "yyyy/MM/dd HH:mm". JQL compares dates in the
 * searching user's profile time zone at minute precision, so the instant is rounded down
 * to its minute, and one hour earlier is used when a daylight-saving change is near (a
 * local time repeated by "fall back" could otherwise be read as the later instant).
 * Throws RangeError for a time zone the runtime does not know.
 */
export function jqlTime(instant: Date, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const local = (d: Date) => {
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    return { text: `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`, p };
  };
  const offset = (d: Date) => {
    const { p } = local(d);
    const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!);
    return Math.round((asUtc - Math.floor(d.getTime() / 60_000) * 60_000) / 60_000);
  };
  const hour = 60 * 60_000;
  const nearChange =
    offset(new Date(instant.getTime() - hour)) !== offset(new Date(instant.getTime() + hour));
  return local(nearChange ? new Date(instant.getTime() - hour) : instant).text;
}

/** Relative JQL time ("-15m"): minutes before the server's now, rounded up. */
export function jqlMinutesAgo(instant: Date, now: number): string {
  return `-${Math.max(1, Math.ceil((now - instant.getTime()) / 60_000))}m`;
}

interface JiraDeltaCursor extends Record<string, unknown> {
  /** Fixed for the whole delta so `nextPageToken` stays valid. */
  jql: string;
  next: string | null;
}

const name = (v: unknown) =>
  (v as { name?: string; displayName?: string } | null)?.displayName ??
  (v as { name?: string } | null)?.name ??
  null;

export function createJiraConnector(options: HttpDeps = {}): Connector {
  const session = (ctx: ConnectorContext) => atlassianSession(ctx, "Jira", options);
  const projectKeys = (ctx: ConnectorContext) => keyList(ctx.config, "projectKeys", "project");
  const now = options.now ?? Date.now;

  function toRef(site: string, issue: Issue): SourceDocumentRef {
    const project = issue.fields.project?.key ?? issue.key.split("-")[0]!;
    const updated = issue.fields.updated;
    return {
      sourceId: issue.id,
      path: `${pathSegment(project)}/${pathSegment(issue.key)}.md`,
      title: `${issue.key} ${issue.fields.summary ?? ""}`.trim(),
      url: `${site}/browse/${issue.key}`,
      ...(updated ? { version: updated, updatedAt: new Date(updated) } : {}),
    };
  }

  async function render(
    ctx: ConnectorContext,
    s: ReturnType<typeof session>,
    ref: SourceDocumentRef,
    issue: Issue,
  ): Promise<SourceDocument> {
    const f = issue.fields;
    const fresh = toRef(s.site, issue);
    const page = f.comment as { comments?: Comment[]; total?: number } | undefined;
    let comments = page?.comments ?? [];
    if ((page?.total ?? 0) > comments.length) {
      comments = [];
      for (let startAt = 0; startAt < MAX_COMMENTS;) {
        const more = await s.get<{ comments: Comment[]; total: number }>(
          `/rest/api/3/issue/${issue.id}/comment?startAt=${startAt}&maxResults=100&orderBy=created`,
          ctx,
        );
        if (!more?.comments.length) break;
        comments.push(...more.comments);
        startAt += more.comments.length;
        if (startAt >= more.total) break;
      }
    }
    const header = metadataHeader(fresh.title!, [
      ["Type", name(f.issuetype)],
      ["Status", name(f.status)],
      ["Resolution", name(f.resolution)],
      ["Priority", name(f.priority)],
      ["Assignee", name(f.assignee)],
      ["Reporter", name(f.reporter)],
      ["Parent", (f.parent as { key?: string } | undefined)?.key],
      ["Labels", (f.labels as string[] | undefined) ?? []],
      ["Components", ((f.components as Array<{ name: string }>) ?? []).map((c) => c.name)],
      ["Fix versions", ((f.fixVersions as Array<{ name: string }>) ?? []).map((c) => c.name)],
      ["Created", (f.created as string | undefined)?.slice(0, 10)],
      ["Updated", f.updated?.slice(0, 10)],
      ["URL", fresh.url],
    ]);
    const parts = [header, adfToMarkdown(f.description)];
    if (comments.length) {
      parts.push(
        "## Comments",
        ...comments.map(
          (c) =>
            `**${c.author?.displayName ?? "Someone"}** (${c.created?.slice(0, 10) ?? ""}):\n\n${adfToMarkdown(c.body)}`,
        ),
      );
    }
    return { ...ref, ...fresh, content: parts.filter(Boolean).join("\n\n") };
  }

  async function search(
    ctx: ConnectorContext,
    s: ReturnType<typeof session>,
    body: Record<string, unknown>,
  ) {
    const result = await s.post<{ issues: Issue[]; nextPageToken?: string; isLast?: boolean }>(
      "/rest/api/3/search/jql",
      body,
      ctx,
    );
    if (!result) throw siteNotFound(s.site, "Jira");
    return result;
  }

  async function* fetchBatch(
    ctx: ConnectorContext,
    refs: SourceDocumentRef[],
  ): AsyncGenerator<FetchResult> {
    const s = session(ctx);
    for (const batch of chunks(refs, FETCH_BATCH)) {
      const result = await search(ctx, s, {
        jql: buildJql(
          [],
          batch.map((r) => r.sourceId),
        ),
        fields: FULL_FIELDS,
        maxResults: FETCH_BATCH,
      });
      const byId = new Map(result.issues.map((i) => [i.id, i]));
      for (const ref of batch) {
        const issue = byId.get(ref.sourceId);
        yield { ref, document: issue ? await render(ctx, s, ref, issue) : null };
      }
    }
  }

  return {
    type: "jira",

    async validate(ctx) {
      const s = session(ctx);
      const me = await s.get<{ accountId: string }>("/rest/api/3/myself", ctx);
      if (!me) throw siteNotFound(s.site, "Jira");
      const missing: string[] = [];
      for (const key of projectKeys(ctx)) {
        const project = await s.get<{ key: string }>(
          `/rest/api/3/project/${encodeURIComponent(key)}`,
          ctx,
        );
        if (!project) missing.push(key);
      }
      if (missing.length) {
        throw new ConnectorError(
          "not_found",
          `Jira has no project ${missing.join(", ")} that this account can see. Project keys are the prefix of issue keys, like ENG in ENG-123.`,
        );
      }
    },

    async list(ctx, cursor) {
      const s = session(ctx);
      const body: Record<string, unknown> = {
        jql: buildJql(projectKeys(ctx)),
        fields: ["summary", "updated", "project"],
        maxResults: LIST_PAGE,
      };
      if (cursor) body.nextPageToken = (cursor as JiraCursor).next;
      const result = await search(ctx, s, body);
      return {
        documents: result.issues.map((i) => toRef(s.site, i)),
        cursor:
          result.nextPageToken && result.isLast !== true
            ? ({ next: result.nextPageToken } satisfies JiraCursor)
            : null,
      };
    },

    async listChanges(ctx, since, cursor): Promise<ChangesPage> {
      const s = session(ctx);
      const keys = projectKeys(ctx);
      let state = cursor as JiraDeltaCursor | null;
      if (!state) {
        // JQL dates are read in the searching user's time zone (their Jira profile, else the
        // site's), so ask for it every time rather than trust a stored one.
        const me = await s.get<{ timeZone?: string }>("/rest/api/3/myself", ctx);
        if (!me) throw siteNotFound(s.site, "Jira");
        const from = new Date(since.lastSyncStartedAt.getTime() - DELTA_OVERLAP_MS);
        let when: string;
        try {
          when = me.timeZone ? `"${jqlTime(from, me.timeZone)}"` : jqlMinutesAgo(from, now());
        } catch {
          when = jqlMinutesAgo(from, now()); // a zone this runtime does not know
        }
        // All projects, so an issue moved out of the library's projects can be removed.
        // The date clause bounds the query, as the search endpoint requires.
        state = { jql: `updated >= ${when} ORDER BY updated ASC`, next: null };
      }
      const body: Record<string, unknown> = {
        jql: state.jql,
        fields: ["summary", "updated", "project"],
        maxResults: LIST_PAGE,
      };
      if (state.next) body.nextPageToken = state.next;
      const result = await search(ctx, s, body);
      const upserts: SourceDocumentRef[] = [];
      const deletes: string[] = [];
      for (const issue of result.issues) {
        const project = (issue.fields.project?.key ?? issue.key.split("-")[0] ?? "").toUpperCase();
        if (keys.length && !keys.includes(project)) deletes.push(issue.id);
        else upserts.push(toRef(s.site, issue));
      }
      return {
        upserts,
        deletes,
        cursor:
          result.nextPageToken && result.isLast !== true
            ? ({ jql: state.jql, next: result.nextPageToken } satisfies JiraDeltaCursor)
            : null,
        // Jira has no feed of deleted issues for API tokens; only the full sync sees them.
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
