import { createHmac, timingSafeEqual } from "node:crypto";
import { providerGraphql } from "./oauth";
import type { ConnectionProvider, RevocationNotice } from "./provider";

/**
 * Linear by authorization (D25, issue #35): Shoko's OAuth application at Linear, in the
 * generic connection flow. Research with sources: kb/research/connections-oauth.md, Linear.
 *
 * - One connection is one person's authorization in one Linear workspace (Linear calls it
 *   an organization): its external account id is `<workspace id>/<user id>`. Shoko reads
 *   as that person (the default `user` actor), private teams included, so what a
 *   connection can read depends on who authorized it; another person's authorization of
 *   the same workspace is another connection, never a replacement of the first (review of
 *   PR #540, R1). Scope `read` only; Linear documents that it is always present.
 * - PKCE S256; the client authenticates with `client_id` and `client_secret` in the form
 *   body. Not HTTP Basic: Linear's revoke endpoint still accepts the legacy revocation
 *   "via the `Authorization` header", so Shoko sends no `Authorization` header there that
 *   Linear could read as the token to revoke.
 * - `prompt=consent`: Linear shows its consent page every time, with its workspace choice,
 *   so a second workspace can be chosen after the first is authorized.
 * - Tokens: access 24 hours, refresh 30 days from issue and rotating, a lost refresh answer
 *   retried with the same refresh token within 30 minutes. The worker's daily keep-alive
 *   refreshes a connection whose refresh token would expire unused (connections.ts).
 * - Each team the person can read is one row of the picker and becomes one library,
 *   `<workspace>/<team name>`, read by team id; the team key is the hint that tells two
 *   teams of one name apart.
 * - The "OAuthApp revoked" webhook, once its signature checks out, names a workspace; web
 *   then has every connection to it renew its tokens, and Linear's answer decides
 *   (`revocationWebhook`, apps/web/lib/connections/webhook.ts).
 *
 * The endpoints are constants (`LINEAR_ENDPOINTS`): configuration supplies only the client.
 */
export const LINEAR_PROVIDER_ID = "linear";

export const LINEAR_ENDPOINTS = Object.freeze({
  authorize: "https://linear.app/oauth/authorize",
  token: "https://api.linear.app/oauth/token",
  revoke: "https://api.linear.app/oauth/revoke",
  graphql: "https://api.linear.app/graphql",
});

/** Linear's "verify it's within a minute of the time your system sees it". */
export const LINEAR_WEBHOOK_MAX_AGE_MS = 60_000;
const TEAM_PAGE = 250;
/** The picker keeps at most 1000 rows (flow.ts); four pages reach that. */
const MAX_TEAM_PAGES = 4;
const LABEL = "Linear";

export function linearProvider(settings: {
  clientId: string;
  clientSecret: string;
  webhookSecret?: string | null;
}): ConnectionProvider {
  const { webhookSecret } = settings;
  const query = <T>(
    accessToken: string,
    text: string,
    variables: Record<string, unknown>,
    http?: Parameters<ConnectionProvider["identity"]>[1],
  ) => providerGraphql<T>(LABEL, LINEAR_ENDPOINTS.graphql, accessToken, text, variables, http);

  return {
    id: LINEAR_PROVIDER_ID,
    label: LABEL,
    sourceTypes: ["linear"],
    client: { id: settings.clientId, secret: settings.clientSecret },
    authorizeUrl: LINEAR_ENDPOINTS.authorize,
    tokenUrl: LINEAR_ENDPOINTS.token,
    revokeUrl: LINEAR_ENDPOINTS.revoke,
    scopes: ["read"],
    pkce: true,
    clientAuth: "body",
    authorizeParams: { prompt: "consent" },
    refreshReuseWindowMs: 30 * 60_000,
    refreshTokenTtlMs: 30 * 24 * 60 * 60_000,
    resourceNoun: { one: "team", many: "teams" },

    async identity(accessToken, http) {
      const data = await query<{
        viewer?: {
          id?: unknown;
          name?: unknown;
          organization?: { id?: unknown; name?: unknown; urlKey?: unknown };
        } | null;
      }>(
        accessToken,
        "query Identity { viewer { id name organization { id name urlKey } } }",
        {},
        http,
      );
      const organization = data.viewer?.organization;
      const id = organization?.id;
      const userId = data.viewer?.id;
      if (typeof id !== "string" || !id) throw new Error("Linear: no organization id");
      if (typeof userId !== "string" || !userId) throw new Error("Linear: no user id");
      const urlKey = typeof organization?.urlKey === "string" ? organization.urlKey : null;
      return {
        // The workspace and the person: what the grant can read depends on both.
        externalAccountId: `${id}/${userId}`,
        displayName: typeof organization?.name === "string" ? organization.name : (urlKey ?? id),
        externalLogin: typeof data.viewer?.name === "string" ? data.viewer.name : null,
        metadata: { workspaceId: id, userId, ...(urlKey ? { urlKey } : {}) },
      };
    },

    async resources(accessToken, http) {
      const teams: Array<{ id: string; name: string; hint?: string }> = [];
      let after: string | null = null;
      for (let page = 0; page < MAX_TEAM_PAGES; page++) {
        const data: {
          teams?: {
            nodes?: Array<{ id?: unknown; name?: unknown; key?: unknown }>;
            pageInfo?: { hasNextPage?: unknown; endCursor?: unknown };
          };
        } = await query(
          accessToken,
          `query Teams($first: Int!, $after: String) {
            teams(first: $first, after: $after, orderBy: createdAt) {
              nodes { id name key }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: TEAM_PAGE, after },
          http,
        );
        for (const team of data.teams?.nodes ?? []) {
          if (typeof team.id !== "string" || typeof team.name !== "string") continue;
          teams.push({
            id: team.id,
            name: team.name,
            ...(typeof team.key === "string" ? { hint: team.key } : {}),
          });
        }
        const info = data.teams?.pageInfo;
        if (info?.hasNextPage !== true || typeof info.endCursor !== "string") break;
        after = info.endCursor;
      }
      return teams;
    },

    library(resource, identity) {
      return {
        name: `${identity.displayName}/${resource.name}`,
        sourceType: "linear",
        // Read by the team's id, which never changes; its name and key are for people.
        sourceConfig: {
          teamId: resource.id,
          team: resource.name,
          ...(resource.hint ? { teamKey: resource.hint } : {}),
        },
      };
    },

    ...(webhookSecret
      ? {
          revocationWebhook: {
            read: (input) => readLinearWebhook(webhookSecret, settings.clientId, input),
          },
        }
      : {}),
  };
}

/**
 * Linear's webhook request, verified as its documentation says
 * (https://linear.app/developers/webhooks, read 2026-12-10): `Linear-Signature` is the
 * hex HMAC-SHA256 of the raw body under the signing secret, compared in constant time; the
 * body's `webhookTimestamp` (milliseconds) must be within a minute of now to be acted on.
 * An unsigned or wrongly signed request is refused (401). A signed one is always
 * acknowledged (200), so Linear never counts a delivery Shoko verified as failed (review of
 * PR #540, R4): a late one is ignored, and an `OAuthApp` `revoked` event for this client
 * names the Linear organization the application was de-authorized from.
 */
export function readLinearWebhook(
  secret: string,
  clientId: string,
  input: { body: string; headers: Headers; now: number },
): RevocationNotice {
  const header = input.headers.get("linear-signature") ?? "";
  if (!/^[0-9a-f]{64}$/i.test(header)) return { kind: "refused" };
  const expected = createHmac("sha256", secret).update(input.body).digest();
  const given = Buffer.from(header, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { kind: "refused" };
  }
  let payload: {
    type?: unknown;
    action?: unknown;
    oauthClientId?: unknown;
    organizationId?: unknown;
    webhookTimestamp?: unknown;
  };
  try {
    payload = JSON.parse(input.body) as typeof payload;
  } catch {
    return { kind: "ignored" };
  }
  const at = payload?.webhookTimestamp;
  // Too old (a retry, a replay) or untimed: nothing is done with it.
  if (typeof at !== "number" || Math.abs(input.now - at) > LINEAR_WEBHOOK_MAX_AGE_MS) {
    return { kind: "ignored" };
  }
  if (
    payload === null ||
    typeof payload !== "object" ||
    payload.type !== "OAuthApp" ||
    payload.action !== "revoked" ||
    payload.oauthClientId !== clientId ||
    typeof payload.organizationId !== "string" ||
    !payload.organizationId
  ) {
    return { kind: "ignored" };
  }
  return { kind: "revoked", externalAccountId: payload.organizationId };
}
