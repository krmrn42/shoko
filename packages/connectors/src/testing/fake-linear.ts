import { LINEAR_ENDPOINTS } from "../connections/linear";
import { FakeOAuthProvider, type FakeAccount, type FakeClient } from "./fake-oauth-provider";

/**
 * A fake Linear (issue #35): its authorization server (`FakeOAuthProvider`, at the paths
 * Linear uses: `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`) and the part of its
 * GraphQL API Shoko reads (`POST /graphql`): the viewer and its organization, teams,
 * issues by team, and the delta. Tests hand its `fetch` to the descriptor and the
 * connector, which call Linear's real URLs; it answers by path, whatever the host.
 *
 * A token it does not accept is answered as Linear answers it: HTTP 400 with a GraphQL
 * error whose code is `AUTHENTICATION_ERROR` (the descriptor and the connector also take a
 * 401). Each person of a workspace is one account of the authorization server: the first,
 * `user`, has the workspace's id as its account id; each of `members` has
 * `<workspace id>#<user id>` (approve with that `accountId`), and reads the same teams.
 */

export interface FakeLinearIssue {
  id: string;
  identifier: string;
  title: string;
  description?: string;
  updatedAt?: string;
}

export interface FakeLinearTeam {
  id: string;
  key: string;
  name: string;
  issues: FakeLinearIssue[];
}

export interface FakeLinearWorkspace {
  /** Linear's organization id: the connection's external account. */
  id: string;
  name: string;
  urlKey: string;
  user: { id: string; name: string };
  /** Other people of the workspace who can authorize Shoko too. */
  members?: Array<{ id: string; name: string }>;
  teams: FakeLinearTeam[];
}

type Variables = Record<string, unknown>;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

export const LINEAR_AUTHENTICATION_ERROR = {
  errors: [
    {
      message: "Authentication required, not authenticated",
      extensions: { type: "authentication error", code: "AUTHENTICATION_ERROR" },
    },
  ],
};

export function fakeLinear(options: {
  clients: FakeClient[];
  workspaces: FakeLinearWorkspace[];
  /** Teams per page (Linear allows 250); small to make paging visible. */
  teamPageSize?: number;
  now?: () => number;
  accessTtlMs?: number;
  reuseWindowMs?: number;
}): FakeOAuthProvider & { workspaces: FakeLinearWorkspace[] } {
  const workspaces = options.workspaces;
  const pageSize = options.teamPageSize ?? 250;
  const byAccount = (account: FakeAccount) => {
    const [workspaceId, userId] = account.id.split("#");
    const workspace = workspaces.find((w) => w.id === workspaceId)!;
    const user = userId ? workspace.members!.find((m) => m.id === userId)! : workspace.user;
    return { workspace, user };
  };

  const graphql = async (request: Request, account: FakeAccount | null) => {
    if (new URL(request.url).pathname !== "/graphql" || request.method !== "POST") return null;
    if (!account) return json(LINEAR_AUTHENTICATION_ERROR, 400);
    const { workspace, user } = byAccount(account);
    const { query, variables = {} } = (await request.json()) as {
      query: string;
      variables?: Variables;
    };
    return json({ data: answer(workspace, user, query, variables, pageSize) });
  };

  const provider = new FakeOAuthProvider({
    issuer: new URL(LINEAR_ENDPOINTS.authorize).origin,
    clients: options.clients,
    accounts: workspaces.flatMap((w) => [
      { id: w.id, name: w.name, login: w.user.name, spaces: [] },
      ...(w.members ?? []).map((m) => ({
        id: `${w.id}#${m.id}`,
        name: w.name,
        login: m.name,
        spaces: [],
      })),
    ]),
    accessTtlMs: options.accessTtlMs ?? 24 * 60 * 60_000,
    reuseWindowMs: options.reuseWindowMs ?? 30 * 60_000,
    ...(options.now ? { now: options.now } : {}),
    api: graphql,
  });
  return Object.assign(provider, { workspaces });
}

/** The team a filter names (`{ team: { id: { eq } } }`, or its `accessibleTeams` forms). */
function teamOf(filter: unknown): string | null {
  const f = filter as {
    team?: { id?: { eq?: string } };
    or?: Array<{ team?: { id?: { eq?: string } } }>;
  } | null;
  return f?.team?.id?.eq ?? f?.or?.[0]?.team?.id?.eq ?? null;
}

function issueNode(team: FakeLinearTeam, issue: FakeLinearIssue) {
  const updatedAt = issue.updatedAt ?? "2026-12-01T00:00:00.000Z";
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    url: `https://linear.app/x/issue/${issue.identifier}`,
    updatedAt,
    createdAt: updatedAt,
    description: issue.description ?? "",
    team: { id: team.id, key: team.key, name: team.name },
    state: { name: "Todo" },
    priorityLabel: "No priority",
    assignee: null,
    creator: null,
    project: null,
    cycle: null,
    labels: { nodes: [] },
    comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    archivedAt: null,
    trashed: false,
  };
}

const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };

function answer(
  workspace: FakeLinearWorkspace,
  user: { id: string; name: string },
  query: string,
  variables: Variables,
  pageSize: number,
): Record<string, unknown> {
  if (query.startsWith("query Identity")) {
    return {
      viewer: {
        id: user.id,
        name: user.name,
        organization: { id: workspace.id, name: workspace.name, urlKey: workspace.urlKey },
      },
    };
  }
  if (query.includes("query Teams")) {
    const start = typeof variables.after === "string" ? Number(variables.after) : 0;
    const nodes = workspace.teams
      .slice(start, start + pageSize)
      .map(({ id, key, name }) => ({ id, key, name }));
    const next = start + pageSize < workspace.teams.length ? String(start + pageSize) : null;
    return { teams: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } } };
  }
  if (query.includes("query Validate")) {
    const team = workspace.teams.find((t) => t.id === variables.id);
    return { team: team ? { id: team.id } : null };
  }
  const issues = (teamId: string | null, ids?: string[]) =>
    workspace.teams
      .filter((t) => teamId === null || t.id === teamId)
      .flatMap((t) => t.issues.map((i) => issueNode(t, i)))
      .filter((n) => !ids || ids.includes(n.id));
  if (query.includes("query List")) {
    const field = /\b(issues|projects|documents)\(/.exec(query)![1]!;
    if (field !== "issues") return { [field]: empty };
    const filter = variables.filter as { team?: unknown } | null;
    return {
      issues: {
        nodes: issues(teamOf(filter)),
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    };
  }
  if (query.includes("query Fetch")) {
    const field = /\b(issues|projects|documents)\(/.exec(query)![1]!;
    if (field !== "issues") return { [field]: { nodes: [] } };
    const filter = variables.filter as { id?: { in?: string[] } };
    return { issues: { nodes: issues(teamOf(filter), filter.id?.in) } };
  }
  if (query.includes("query Changes")) {
    // Every issue of every team, as Linear's delta asks issues in every team.
    const out: Record<string, unknown> = {};
    for (const [, alias, field] of query.matchAll(/\b(p\d+): (issues|projects|documents)\(/g)) {
      out[alias!] =
        field === "issues"
          ? { nodes: issues(null), pageInfo: { hasNextPage: false, endCursor: null } }
          : empty;
    }
    return out;
  }
  throw new Error(`fake Linear: unexpected query ${query.slice(0, 60)}`);
}
