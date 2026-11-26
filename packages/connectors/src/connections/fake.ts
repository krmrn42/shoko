import { ConnectorError } from "../errors";
import { HttpClient, unexpectedStatus, type HttpDeps } from "../http";
import type { Connector, ConnectorContext, SourceDocumentRef } from "../index";
import { providerGet } from "./oauth";
import type { ConnectionProvider } from "./provider";

/**
 * The fake provider (issue #30): the reference descriptor and connector of the generic
 * connection flow, served by `FakeOAuthProvider` (@shoko/connectors/testing) in tests and
 * in the local stack. It exists only where `FAKE_OAUTH_URL` is configured, which
 * production refuses. A real connector's descriptor has the same shape with the vendor's
 * endpoints; its fake is the same server with the vendor's API routes added.
 *
 * API (all with `Authorization: Bearer <access token>`):
 * - `GET /api/me`: `{ account: { id, name }, user: { login } }`
 * - `GET /api/spaces`: `{ spaces: [{ id, name, parent? }] }`
 * - `GET /api/spaces/<id>/documents?cursor=<n>`: `{ documents: [{ id, path, title, version, bytes }], next }`
 * - `GET /api/documents/<id>`: `{ id, path, title, version, content }`
 */
export const FAKE_PROVIDER_ID = "fake";

export function fakeProvider(settings: {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}): ConnectionProvider {
  const base = settings.baseUrl.replace(/\/+$/, "");
  const label = "Fake provider";
  return {
    id: FAKE_PROVIDER_ID,
    label,
    sourceTypes: ["fake"],
    client: { id: settings.clientId, secret: settings.clientSecret },
    authorizeUrl: `${base}/oauth/authorize`,
    tokenUrl: `${base}/oauth/token`,
    revokeUrl: `${base}/oauth/revoke`,
    issuer: base,
    scopes: ["read"],
    pkce: true,
    clientAuth: "basic",
    refreshReuseWindowMs: 10 * 60_000,
    refreshTokenTtlMs: 30 * 24 * 60 * 60_000,
    resourceNoun: { one: "space", many: "spaces" },
    connectorConfig: { baseUrl: base },
    async identity(accessToken, http) {
      const me = await providerGet<{
        account?: { id?: unknown; name?: unknown };
        user?: { login?: unknown };
      }>(label, `${base}/api/me`, accessToken, http);
      const id = me.account?.id;
      if (typeof id !== "string" || !id) throw new Error("fake provider: no account id");
      return {
        externalAccountId: id,
        displayName: typeof me.account?.name === "string" ? me.account.name : id,
        externalLogin: typeof me.user?.login === "string" ? me.user.login : null,
        metadata: {},
      };
    },
    async resources(accessToken, http) {
      const body = await providerGet<{
        spaces?: Array<{ id?: unknown; name?: unknown; parent?: unknown }>;
      }>(label, `${base}/api/spaces`, accessToken, http);
      return (body.spaces ?? []).flatMap((space) =>
        typeof space.id === "string" && typeof space.name === "string"
          ? [
              {
                id: space.id,
                name: space.name,
                // The folder a space is in is what tells two spaces of one name apart.
                ...(typeof space.parent === "string" ? { hint: `in ${space.parent}` } : {}),
              },
            ]
          : [],
      );
    },
    library(resource, identity) {
      return {
        name: `${identity.displayName}/${resource.name}`,
        sourceType: "fake",
        sourceConfig: { spaceId: resource.id, space: resource.name },
      };
    },
  };
}

interface FakeDocument {
  id: string;
  path: string;
  title: string;
  version: string;
  bytes: number;
  content?: string;
}

/** Reads one space of the fake provider with the connection's access token. */
export function createFakeConnector(http: HttpDeps = {}): Connector {
  const get = async (ctx: ConnectorContext, path: string): Promise<Response> => {
    const base = ctx.config.baseUrl;
    if (typeof base !== "string" || !ctx.credential) {
      throw new ConnectorError(
        "config",
        "This library has no connection to read through. Reconnect it from Add library.",
      );
    }
    const res = await new HttpClient({
      ...http,
      service: "Fake provider",
      headers: { accept: "application/json", authorization: `Bearer ${ctx.credential}` },
      maxRetries: 2,
      maxWaitMs: 10_000,
      timeoutMs: 15_000,
    }).request(`${base}${path}`, { signal: ctx.signal });
    if (res.status === 401) {
      await res.body?.cancel();
      throw new ConnectorError("auth", "Fake provider did not accept the connection's token.", {
        detail: `status 401 on ${path}`,
      });
    }
    return res;
  };
  const spacePath = (ctx: ConnectorContext) =>
    `/api/spaces/${encodeURIComponent(String(ctx.config.spaceId ?? ""))}/documents`;
  const ref = (d: FakeDocument): SourceDocumentRef => ({
    sourceId: d.id,
    path: d.path,
    title: d.title,
    version: d.version,
    bytes: d.bytes,
  });

  return {
    type: "fake",
    async validate(ctx) {
      await this.list(ctx, null);
    },
    async list(ctx, cursor) {
      const offset = typeof cursor?.offset === "number" ? cursor.offset : 0;
      const path = `${spacePath(ctx)}?cursor=${offset}`;
      const res = await get(ctx, path);
      if (res.status === 404) {
        await res.body?.cancel();
        throw new ConnectorError(
          "not_found",
          "This space no longer exists at the fake provider, or the connection cannot see it.",
          { detail: `status 404 on ${spacePath(ctx)}` },
        );
      }
      if (!res.ok) throw unexpectedStatus("Fake provider", res, spacePath(ctx));
      const body = (await res.json()) as { documents: FakeDocument[]; next: number | null };
      return {
        documents: body.documents.map(ref),
        cursor: body.next === null ? null : { offset: body.next },
      };
    },
    /**
     * The delta of a source with no change feed: the listing again. Unchanged documents
     * are reported again, which costs nothing (the engine compares versions and fetches
     * only what changed); removals are left to the daily full sync (`complete: false`).
     */
    async listChanges(ctx, _since, cursor) {
      const page = await this.list(ctx, cursor);
      return { upserts: page.documents, deletes: [], cursor: page.cursor, complete: false };
    },
    async fetch(ctx, document) {
      const path = `/api/documents/${encodeURIComponent(document.sourceId)}`;
      const res = await get(ctx, path);
      if (res.status === 404) {
        await res.body?.cancel();
        return null;
      }
      if (!res.ok) throw unexpectedStatus("Fake provider", res, "/api/documents");
      const body = (await res.json()) as FakeDocument;
      return { ...ref(body), content: body.content ?? "" };
    },
  };
}
