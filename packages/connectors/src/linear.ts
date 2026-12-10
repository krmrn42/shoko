import { LINEAR_ENDPOINTS } from "./connections/linear";
import { ConnectorError } from "./errors";
import { HttpClient, readJson, unexpectedStatus, type HttpDeps } from "./http";
import type {
  ChangesPage,
  Connector,
  ConnectorContext,
  FetchResult,
  SourceDocument,
  SourceDocumentRef,
} from "./index";
import { DELTA_OVERLAP_MS, chunks, metadataHeader, pathSegment, stringSetting } from "./util";

/**
 * Linear over GraphQL with the access token of the library's connection (D25, issue #35;
 * `Authorization: Bearer`). One library is one team: `teamId` in its settings narrows all
 * three listings. Lists issues, then projects, then documents (light fields only, 250 per
 * page), and fetches changed ones in batches of 50 with `id: { in: [...] }`. An issue's
 * first 50 comments come with the batch; more are paged from `issue.comments` up to
 * MAX_COMMENTS.
 *
 * Delta (D14a): one request asks issues, projects and documents updated since the last
 * sync (minus DELTA_OVERLAP_MS), newest first, archived included; archived or trashed
 * items, and issues moved to another team, come back as removals. Permanently
 * deleted items and lost access are left to the daily full sync.
 *
 * Paths: `ENG/ENG-123.md`, `projects/<name>-<slugId>.md`, `docs/<title>-<slugId>.md`.
 * `sourceId` is `issue:<uuid>` / `project:<uuid>` / `document:<uuid>`; `version` is
 * `updatedAt`.
 */
const ENDPOINT = LINEAR_ENDPOINTS.graphql;
const LIST_PAGE = 250;
const FETCH_BATCH = 50;
/** Comments fetched with an issue batch, then per page from the issue (Linear allows 250). */
const FIRST_COMMENTS = 50;
const COMMENT_PAGE = 100;
/** Same bound as Jira: later comments on a very long thread are not indexed. */
const MAX_COMMENTS = 500;
const COMMENT_FIELDS = "body createdAt user { name displayName }";

type Phase = "issues" | "projects" | "documents";
const PHASES: Phase[] = ["issues", "projects", "documents"];

interface LinearCursor extends Record<string, unknown> {
  phase: Phase;
  after: string | null;
}

/** Delta paging: the phases still to read, each with its page cursor. */
interface LinearDeltaCursor extends Record<string, unknown> {
  pending: Array<{ phase: Phase; after: string | null }>;
}

interface Connection<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

type GraphQLError = { message?: string; extensions?: { code?: string; type?: string } };

export function createLinearConnector(options: HttpDeps = {}): Connector {
  function client(ctx: ConnectorContext) {
    const token = ctx.credential?.trim();
    if (!token) {
      throw new ConnectorError(
        "config",
        "This library has no Linear connection to read through. Connect Linear from Add library.",
        { detail: "no access token" },
      );
    }
    return new HttpClient({
      ...options,
      service: "Linear",
      headers: { authorization: `Bearer ${token}`, "user-agent": "Shoko (stillshoko.com)" },
    });
  }

  async function gql<T>(ctx: ConnectorContext, query: string, variables: Record<string, unknown>) {
    const http = client(ctx);
    const res = await http.request(ENDPOINT, {
      method: "POST",
      body: { query, variables },
      signal: ctx.signal,
    });
    const body = await readJson<{ data?: T; errors?: GraphQLError[] }>(res);
    const codes = (body?.errors ?? []).map((e) => e.extensions?.code ?? e.extensions?.type ?? "");
    // Linear's refusal of the token: a 401, or its AUTHENTICATION_ERROR code. The worker
    // then asks Linear about the token itself before marking anything (accessRefused).
    if (res.status === 401 || codes.some((c) => /AUTHENTICATION/i.test(c))) {
      await res.body?.cancel().catch(() => undefined);
      throw new ConnectorError("auth", "Linear did not accept the connection's access.", {
        detail: `status ${res.status}`,
      });
    }
    if (res.status === 403 || codes.some((c) => /FORBIDDEN/i.test(c))) {
      throw new ConnectorError(
        "forbidden",
        "Linear refused to show this team to the person who connected the workspace. They may have left the team, or a workspace admin may have restricted third-party applications. Shoko will try again on the next sync.",
      );
    }
    if (!res.ok && !body?.data) throw unexpectedStatus("Linear", res, "/graphql");
    if (!body?.data) {
      throw new ConnectorError(
        "unavailable",
        "Linear returned an error. Shoko will try again on the next sync.",
        {
          detail: body?.errors
            ?.map((e) => e.message)
            .join("; ")
            .slice(0, 300),
        },
      );
    }
    return body.data;
  }

  /** The library's team, by Linear's id (set when the team was picked). */
  function teamId(ctx: ConnectorContext): string {
    const id = stringSetting(ctx.config, "teamId");
    if (!id) {
      throw new ConnectorError(
        "config",
        "This Linear library names no team. Add the team again from Add library, Linear.",
        { detail: "no teamId" },
      );
    }
    return id;
  }

  /** The listing's filter: the library's team, or (`team` null) the listed ids only. */
  function filterFor(phase: Phase, team: string | null, ids?: string[]) {
    const filter: Record<string, unknown> = {};
    if (ids) filter.id = { in: ids };
    if (team === null) return filter;
    const one = { id: { eq: team } };
    if (phase === "issues") filter.team = one;
    else if (phase === "projects") filter.accessibleTeams = { some: one };
    else filter.or = [{ team: one }, { project: { accessibleTeams: { some: one } } }];
    return filter;
  }

  /**
   * Delta filter: updated at or after `after`. Issues also match on `archivedAt` (archive
   * and trash set it; whether they move `updatedAt` is not documented), and are asked for in
   * every team so an issue moved out of the library's teams can be removed.
   */
  function changesFilter(phase: Phase, team: string, after: string) {
    if (phase === "issues") {
      return { or: [{ updatedAt: { gte: after } }, { archivedAt: { gte: after } }] };
    }
    return { ...filterFor(phase, team), updatedAt: { gte: after } };
  }

  const LIST_FIELDS: Record<Phase, string> = {
    issues: "id identifier title url updatedAt team { id key }",
    projects: "id name slugId url updatedAt",
    documents: "id title slugId url updatedAt",
  };

  const FULL_FIELDS: Record<Phase, string> = {
    issues: `id identifier title url updatedAt createdAt description priorityLabel
      team { key name } state { name } assignee { name displayName } creator { name displayName }
      project { name } cycle { name number } labels(first: 20) { nodes { name } }
      comments(first: ${FIRST_COMMENTS}) { nodes { ${COMMENT_FIELDS} } pageInfo { hasNextPage endCursor } }`,
    projects: `id name slugId url updatedAt description content status { name }
      lead { name displayName } targetDate`,
    documents:
      "id title slugId url updatedAt content project { name } creator { name displayName }",
  };

  type Node = Record<string, unknown> & { id: string; updatedAt: string; url?: string };
  type Comment = { body: string; createdAt: string; user: unknown };

  function toRef(phase: Phase, n: Node): SourceDocumentRef {
    const base = { url: n.url, version: n.updatedAt, updatedAt: new Date(n.updatedAt) };
    if (phase === "issues") {
      const team = (n.team as { key: string } | null)?.key ?? "LINEAR";
      return {
        ...base,
        sourceId: `issue:${n.id}`,
        path: `${pathSegment(team)}/${pathSegment(n.identifier as string)}.md`,
        title: `${n.identifier} ${n.title as string}`,
      };
    }
    if (phase === "projects") {
      return {
        ...base,
        sourceId: `project:${n.id}`,
        path: `projects/${pathSegment(n.name as string)}-${n.slugId as string}.md`,
        title: n.name as string,
      };
    }
    return {
      ...base,
      sourceId: `document:${n.id}`,
      path: `docs/${pathSegment(n.title as string)}-${n.slugId as string}.md`,
      title: n.title as string,
    };
  }

  const who = (u: unknown) => {
    const user = u as { displayName?: string; name?: string } | null;
    return user ? (user.displayName ?? user.name ?? null) : null;
  };

  function render(phase: Phase, ref: SourceDocumentRef, n: Node): SourceDocument {
    const fresh = toRef(phase, n);
    let content: string;
    if (phase === "issues") {
      const labels = ((n.labels as Connection<{ name: string }> | null)?.nodes ?? []).map(
        (l) => l.name,
      );
      const cycle = n.cycle as { name?: string; number?: number } | null;
      const header = metadataHeader(fresh.title!, [
        ["Team", (n.team as { name?: string } | null)?.name],
        ["Status", (n.state as { name?: string } | null)?.name],
        ["Priority", n.priorityLabel as string],
        ["Assignee", who(n.assignee)],
        ["Creator", who(n.creator)],
        ["Project", (n.project as { name?: string } | null)?.name],
        ["Cycle", cycle ? (cycle.name ?? `Cycle ${cycle.number}`) : null],
        ["Labels", labels],
        ["Created", (n.createdAt as string)?.slice(0, 10)],
        ["Updated", n.updatedAt.slice(0, 10)],
        ["URL", n.url],
      ]);
      const comments = (n.comments as Connection<Comment> | null)?.nodes ?? [];
      const parts = [header, (n.description as string | null)?.trim() ?? ""];
      if (comments.length) {
        parts.push(
          "## Comments",
          ...[...comments]
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .map(
              (c) =>
                `**${who(c.user) ?? "Someone"}** (${c.createdAt.slice(0, 10)}):\n\n${c.body.trim()}`,
            ),
        );
      }
      content = parts.filter(Boolean).join("\n\n");
    } else if (phase === "projects") {
      const header = metadataHeader(fresh.title!, [
        ["Status", (n.status as { name?: string } | null)?.name],
        ["Lead", who(n.lead)],
        ["Target date", n.targetDate as string | null],
        ["Updated", n.updatedAt.slice(0, 10)],
        ["URL", n.url],
      ]);
      content = [header, (n.description as string)?.trim(), (n.content as string | null)?.trim()]
        .filter(Boolean)
        .join("\n\n");
    } else {
      const header = metadataHeader(fresh.title!, [
        ["Project", (n.project as { name?: string } | null)?.name],
        ["Creator", who(n.creator)],
        ["Updated", n.updatedAt.slice(0, 10)],
        ["URL", n.url],
      ]);
      content = [header, (n.content as string | null)?.trim()].filter(Boolean).join("\n\n");
    }
    return { ...ref, ...fresh, content };
  }

  const phaseOf = (ref: SourceDocumentRef): Phase =>
    ref.sourceId.startsWith("issue:")
      ? "issues"
      : ref.sourceId.startsWith("project:")
        ? "projects"
        : "documents";
  const idOf = (ref: SourceDocumentRef) => ref.sourceId.slice(ref.sourceId.indexOf(":") + 1);

  /** Pages the rest of an issue's comments into its node, up to MAX_COMMENTS in all. */
  async function moreComments(ctx: ConnectorContext, n: Node) {
    const conn = n.comments as Connection<Comment> | null;
    if (!conn?.pageInfo?.hasNextPage) return;
    const nodes = [...conn.nodes];
    let after = conn.pageInfo.endCursor;
    while (after && nodes.length < MAX_COMMENTS) {
      const data = await gql<{ issue: { comments: Connection<Comment> } | null }>(
        ctx,
        `query Comments($id: String!, $after: String, $first: Int!) {
          issue(id: $id) { comments(first: $first, after: $after) { nodes { ${COMMENT_FIELDS} } pageInfo { hasNextPage endCursor } } }
        }`,
        { id: n.id, after, first: Math.min(COMMENT_PAGE, MAX_COMMENTS - nodes.length) },
      );
      const page = data.issue?.comments;
      if (!page?.nodes.length) break;
      nodes.push(...page.nodes);
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    }
    n.comments = { ...conn, nodes: nodes.slice(0, MAX_COMMENTS) };
  }

  async function* fetchBatch(
    ctx: ConnectorContext,
    refs: SourceDocumentRef[],
  ): AsyncGenerator<FetchResult> {
    // By id only: every ref came from a listing of the library's team.
    for (const phase of PHASES) {
      const group = refs.filter((r) => phaseOf(r) === phase);
      for (const batch of chunks(group, FETCH_BATCH)) {
        const ids = batch.map(idOf);
        const data = await gql<Record<Phase, { nodes: Node[] }>>(
          ctx,
          `query Fetch($filter: ${FILTER_TYPE[phase]}, $first: Int!) {
            ${phase}(first: $first, filter: $filter, includeArchived: false) { nodes { ${FULL_FIELDS[phase]} } }
          }`,
          { filter: filterFor(phase, null, ids), first: FETCH_BATCH },
        );
        const byId = new Map(data[phase].nodes.map((n) => [n.id, n]));
        for (const ref of batch) {
          const n = byId.get(idOf(ref));
          if (n && phase === "issues") await moreComments(ctx, n);
          yield { ref, document: n ? render(phase, ref, n) : null };
        }
      }
    }
  }

  return {
    type: "linear",

    async validate(ctx) {
      const data = await gql<{ team: { id: string } | null }>(
        ctx,
        `query Validate($id: String!) { team(id: $id) { id } }`,
        { id: teamId(ctx) },
      );
      if (!data.team) {
        throw new ConnectorError(
          "not_found",
          "Linear has no such team that the person who connected the workspace can read.",
        );
      }
    },

    async list(ctx, cursor) {
      const state: LinearCursor = (cursor as LinearCursor | null) ?? {
        phase: "issues",
        after: null,
      };
      const team = teamId(ctx);
      const data = await gql<Record<Phase, Connection<Node>>>(
        ctx,
        `query List($filter: ${FILTER_TYPE[state.phase]}, $after: String, $first: Int!) {
          ${state.phase}(first: $first, after: $after, filter: $filter, includeArchived: false, orderBy: createdAt) {
            nodes { ${LIST_FIELDS[state.phase]} }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { filter: filterFor(state.phase, team), after: state.after, first: LIST_PAGE },
      );
      const conn = data[state.phase];
      const documents = conn.nodes.map((n) => toRef(state.phase, n));
      let next: LinearCursor | null;
      if (conn.pageInfo.hasNextPage && conn.pageInfo.endCursor) {
        next = { phase: state.phase, after: conn.pageInfo.endCursor };
      } else {
        const following = PHASES[PHASES.indexOf(state.phase) + 1];
        next = following ? { phase: following, after: null } : null;
      }
      return { documents, cursor: next };
    },

    async listChanges(ctx, since, cursor): Promise<ChangesPage> {
      const team = teamId(ctx);
      const after = new Date(since.lastSyncStartedAt.getTime() - DELTA_OVERLAP_MS).toISOString();
      const state = (cursor as LinearDeltaCursor | null) ?? {
        pending: PHASES.map((phase) => ({ phase, after: null })),
      };
      // The first page asks all three phases in one request, so an empty delta is one call;
      // a phase with more pages continues alone.
      const ask = cursor === null ? state.pending : state.pending.slice(0, 1);
      const parts = ask.map(
        ({ phase }, i) =>
          `p${i}: ${phase}(first: $first, after: $a${i}, filter: $f${i}, includeArchived: true, orderBy: updatedAt) {
            nodes { ${LIST_FIELDS[phase]} archivedAt${phase === "issues" ? " trashed" : ""} }
            pageInfo { hasNextPage endCursor }
          }`,
      );
      const vars = ask
        .map(({ phase }, i) => `$f${i}: ${FILTER_TYPE[phase]}, $a${i}: String`)
        .join(", ");
      const variables: Record<string, unknown> = { first: LIST_PAGE };
      ask.forEach(({ phase, after: page }, i) => {
        variables[`f${i}`] = changesFilter(phase, team, after);
        variables[`a${i}`] = page;
      });
      const data = await gql<Record<string, Connection<Node>>>(
        ctx,
        `query Changes($first: Int!, ${vars}) { ${parts.join("\n")} }`,
        variables,
      );
      const upserts = new Map<string, SourceDocumentRef>();
      const deletes = new Set<string>();
      const more: LinearDeltaCursor["pending"] = [];
      ask.forEach(({ phase }, i) => {
        const conn = data[`p${i}`];
        if (!conn) return;
        for (const n of conn.nodes) {
          const ref = toRef(phase, n);
          // Archived or trashed (Linear's delete), or an issue moved to another team: gone
          // from the library.
          const outOfScope = phase === "issues" && (n.team as { id?: string } | null)?.id !== team;
          if (n.archivedAt || n.trashed || outOfScope) {
            deletes.add(ref.sourceId);
            upserts.delete(ref.sourceId);
          } else if (!deletes.has(ref.sourceId)) {
            upserts.set(ref.sourceId, ref);
          }
        }
        if (conn.pageInfo.hasNextPage && conn.pageInfo.endCursor) {
          more.push({ phase, after: conn.pageInfo.endCursor });
        }
      });
      const pending = [...more, ...state.pending.slice(ask.length)];
      return {
        upserts: [...upserts.values()],
        deletes: [...deletes],
        cursor: pending.length ? ({ pending } satisfies LinearDeltaCursor) : null,
        // Archive and trash are reported (issues by `archivedAt`, projects and documents
        // when archiving moves `updatedAt`); permanent deletion and lost access are not.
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

const FILTER_TYPE: Record<Phase, string> = {
  issues: "IssueFilter",
  projects: "ProjectFilter",
  documents: "DocumentFilter",
};
