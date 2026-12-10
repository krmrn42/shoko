import type { HttpDeps } from "../http";
import type { SourceType } from "../index";

/**
 * D25, issue #30: what the generic connection flow needs to know about one provider. A
 * connector that connects by authorization adds one descriptor (and a `Connector` that
 * takes the access token); web and the worker never contain provider-specific flow code.
 *
 * Everything here is fixed by Shoko: the endpoints, the client, the read-only scopes.
 * Nothing in a descriptor comes from a request.
 */
export interface ConnectionProvider {
  /** Stable id: `connections.provider`, the `<provider>` of `/api/connections/<provider>/…`. */
  readonly id: string;
  /** The provider's name as people know it ("Linear"). */
  readonly label: string;
  /** The sources its libraries have: one gallery tile each (Atlassian: Jira and Confluence). */
  readonly sourceTypes: readonly SourceType[];
  readonly client: { readonly id: string; readonly secret: string };
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  /** RFC 7009 endpoint; null when the provider has none (Atlassian). */
  readonly revokeUrl: string | null;
  /** RFC 9207: when the provider sends `iss` on the redirect, it must be this. */
  readonly issuer?: string;
  /**
   * The read-only scopes, exactly. The callback refuses a grant that holds anything else
   * or lacks one of them. Empty for providers without scopes (Notion's capabilities).
   */
  readonly scopes: readonly string[];
  /** PKCE S256 on the authorization request (false only where the provider has none). */
  readonly pkce: boolean;
  /** How the client authenticates at the token and revoke endpoints. */
  readonly clientAuth: "basic" | "body";
  /** Fixed extra parameters of the authorization request (`audience`, `prompt`, `owner`). */
  readonly authorizeParams?: Readonly<Record<string, string>>;
  /**
   * How long a refresh token that was already exchanged is still accepted (Atlassian 10
   * minutes, Linear 30): the window in which a refresh whose answer was lost is retried
   * with the same token.
   */
  readonly refreshReuseWindowMs: number;
  /**
   * A refresh token's lifetime when the token response does not state one (Linear: 30
   * days from issue); null when it is not known to expire.
   */
  readonly refreshTokenTtlMs: number | null;
  /** The external account behind a token, read with that token (never from a redirect). */
  identity(accessToken: string, http?: HttpDeps): Promise<ConnectionIdentity>;
  /** What the connection can index (teams, spaces, projects), for the picker. */
  resources(accessToken: string, http?: HttpDeps): Promise<ConnectionResource[]>;
  /** The library a picked resource becomes. */
  library(resource: ConnectionResource, identity: ConnectionIdentity): ConnectionLibrary;
  /**
   * What the provider calls the things a connection can index ("team", "space",
   * "project"), for the picker's wording. Default: "item".
   */
  readonly resourceNoun?: { readonly one: string; readonly many: string };
  /** Non-secret settings the worker hands the connector with the token (a base URL). */
  readonly connectorConfig?: Readonly<Record<string, unknown>>;
  /**
   * The provider's own notice that Shoko's application was de-authorized for an account
   * (Linear's "OAuthApp revoked" webhook), served at `/api/connections/<id>/webhook`.
   * Absent: that route answers 404, and a withdrawn authorization is found at the next
   * sync (`invalid_grant` or a 401). `read` verifies the request (signature, freshness,
   * that it is about this client) before anything in it is believed.
   */
  readonly revocationWebhook?: {
    read(input: { body: string; headers: Headers; now: number }): RevocationNotice;
  };
}

/** What a provider's webhook request says, once verified. */
export type RevocationNotice =
  /** Unsigned, wrongly signed, stale or unreadable: nothing is believed, nothing changes. */
  | { kind: "refused" }
  /** Signed, but about something else (another event, another client): acknowledged only. */
  | { kind: "ignored" }
  /** Shoko's application was de-authorized for this external account. */
  | { kind: "revoked"; externalAccountId: string };

export interface ConnectionIdentity {
  /** The account's id at the provider: `connections.external_account_id`. */
  externalAccountId: string;
  /** Workspace, site or account name: how two connections are told apart. */
  displayName: string;
  /** The person who authorized, as the provider names them. */
  externalLogin: string | null;
  /** Non-secret details (sites, cloud ids): `connections.provider_metadata`. */
  metadata: Record<string, unknown>;
}

export interface ConnectionResource {
  id: string;
  name: string;
  /**
   * What tells this resource from another of the same name, in the provider's own words:
   * its parent, its path, its key ("in Engineering", "ENG"). Optional. When two resources
   * of a listing would get the same library name, the hint is what a person reads in the
   * name's tag; without one the tag is the id or a code of it (issue #29).
   */
  hint?: string;
}

export interface ConnectionLibrary {
  name: string;
  sourceType: SourceType;
  sourceConfig: Record<string, unknown>;
}

/** What a token endpoint answered. */
export interface TokenSet {
  accessToken: string;
  /** Null when the provider issued none (the grant then cannot be refreshed). */
  refreshToken: string | null;
  /** Lifetime of the access token; null when the provider did not say. */
  expiresInMs: number | null;
  /** Lifetime of the refresh token, when the provider says. */
  refreshExpiresInMs: number | null;
  /** The granted scopes; null when the response did not list them (RFC 6749: as asked). */
  scopes: string[] | null;
}

export type OAuthFailure =
  /** The grant is gone: revoked, expired, or the refresh token was already rotated out. */
  | "invalid_grant"
  /** The provider refused the client itself (wrong secret): Shoko's fault, not the grant's. */
  | "client_refused"
  /** The code could not be exchanged (expired, wrong verifier, used). */
  | "exchange_failed"
  /** The grant holds a scope Shoko did not ask for, or lacks one it needs. */
  | "scope_mismatch"
  /** The provider refused the access token it just issued. */
  | "token_refused"
  /** The provider failed or could not be reached; worth trying again. */
  | "unavailable";

/**
 * A failure of the provider's OAuth endpoints. The message is fixed text: it never holds
 * the response body, a token, a code or a secret, so it is safe to log and to show.
 */
export class OAuthFlowError extends Error {
  constructor(
    readonly reason: OAuthFailure,
    /** Status and endpoint kind, for logs. */
    readonly detail?: string,
  ) {
    super(`OAuth ${reason}${detail ? ` (${detail})` : ""}`);
    this.name = "OAuthFlowError";
  }
}
