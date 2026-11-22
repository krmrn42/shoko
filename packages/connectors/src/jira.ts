import { adfToMarkdown } from "./adf";
import { atlassianSession, siteNotFound } from "./atlassian";
import { ConnectorError } from "./errors";
import type { HttpDeps } from "./http";
import type {
  Connector,
  ConnectorContext,
  FetchResult,
  SourceDocument,
  SourceDocumentRef,
} from "./index";
import { chunks, keyList, metadataHeader, pathSegment } from "./util";

/**
 * Jira Cloud (D4): issues from `POST /rest/api/3/search/jql` (token pagination; the old
 * `/search` is gone), descriptions and comments converted from ADF. `projectKeys` narrows
 * the JQL; without it the query is bounded by `project IS NOT EMPTY`, because the endpoint
 * rejects unbounded JQL.
 *
 * `sourceId` is the issue id (stable when an issue moves and its key changes), path
 * `PROJ/PROJ-123.md`, `version` the `updated` timestamp.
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

const name = (v: unknown) =>
  (v as { name?: string; displayName?: string } | null)?.displayName ??
  (v as { name?: string } | null)?.name ??
  null;

export function createJiraConnector(options: HttpDeps = {}): Connector {
  const session = (ctx: ConnectorContext) => atlassianSession(ctx, "Jira", options);
  const projectKeys = (ctx: ConnectorContext) => keyList(ctx.config, "projectKeys", "project");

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

    async fetch(ctx, ref) {
      for await (const r of fetchBatch(ctx, [ref])) return r.document;
      return null;
    },

    fetchMany(ctx, refs) {
      return fetchBatch(ctx, refs);
    },
  };
}
