# Connections by authorization: provider research

Read on 2026-11-22 for decision D25 and issues #29 to #35. Each fact has its source. "Not verified" means the provider's documentation did not say, or the page could not be fetched; those points are to be settled by each connector's end-to-end test.

## GitHub (issue #31)

| Question | Finding | Source |
|---|---|---|
| Setup URL after an install | "When users install your GitHub App, they are redirected to the setup URL." Only `installation_id` is documented as a parameter | https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url |
| After changing repositories | "Redirect on update" also redirects after repositories are added or removed | same page |
| `setup_action` (`install`, `update`, `request`) | Not in GitHub's docs. Known from community reports only | https://github.com/orgs/community/discussions/42351 |
| Account where the app is already installed | GitHub shows that installation's configure page. A saved change redirects to the Setup URL. **With no change there is no redirect and no way back.** Not documented; reported by integrators | https://github.com/multica-ai/multica/issues/6280 |
| `state` on `installations/new` | Documented (`?state=AB12t`), but reported as dropped on the configure path and unreliable on install | https://docs.github.com/en/apps/sharing-github-apps/sharing-your-github-app, discussion 42351 |
| Spoofed `installation_id` | "Bad actors can hit this URL with a spoofed `installation_id`"; verify with a user access token | setup URL page |
| What a user token lists | `GET /user/installations`, `GET /user/installations/{id}/repositories`: only what the user has explicit permission for; `per_page` at most 100; repositories carry `default_branch` | https://docs.github.com/en/rest/apps/installations?apiVersion=2022-11-28 |
| Pre-selecting the account | `installations/new/permissions?suggested_target_id=<id>` | https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/migrating-oauth-apps-to-github-apps |
| Logo | Permitted "to inform others that your project integrates with GitHub"; black or white; no modification; less prominent than one's own name | https://brand.github.com/foundations/logo |

Consequence for Shoko: the Setup URL starts a fresh, session-bound user authorization and never relies on `state` or `installation_id`; a "continue to your repositories" link covers the no-redirect case. Not verified by hand yet: what exactly GitHub shows on the configure page and whether Save is disabled without changes.

## Atlassian: Jira and Confluence (issues #32, #33)

| Question | Finding | Source |
|---|---|---|
| Flow | OAuth 2.0 authorization code (3LO). `https://auth.atlassian.com/authorize` with `audience=api.atlassian.com`, `prompt=consent`; token at `https://auth.atlassian.com/oauth/token` with the client secret. `state` "required for security". PKCE not documented | https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/ |
| Jira read scopes | Classic (recommended): `read:jira-work`, `read:jira-user` (only for `/myself`) | https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/ |
| Confluence read scopes | Granular only for the v2 API: `read:space:confluence`, `read:page:confluence`, `read:folder:confluence` | https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json |
| Refresh | `offline_access`; rotating refresh tokens; expire after 90 days of inactivity; an old one is accepted for 10 minutes; otherwise `403 invalid_grant` | 3LO page |
| Calling | `https://api.atlassian.com/ex/jira/{cloudid}/...`, `.../ex/confluence/{cloudid}/...`; cloud ids from `GET https://api.atlassian.com/oauth/token/accessible-resources` | 3LO page |
| Grants and sites | "Only one grant exists per app for a given Atlassian account"; "A single grant can cover access to multiple sites"; one site is chosen per consent; scopes from several products in one token | 3LO page |
| Distribution | Private by default; "Enable sharing" lets other sites authorize with a "not yet reviewed" warning; no Marketplace listing needed | 3LO page |
| Rate limits | From 2026-03-02 3LO apps share "a single 65,000 point hourly quota across all tenants" unless reviewed; "API token-based traffic is not affected" | https://developer.atlassian.com/cloud/jira/platform/rate-limiting/ |
| Revocation | No app-side revoke endpoint or webhook documented | 3LO page |
| Logo | Only "without any modification (aside from re-sizing)" | https://www.atlassian.com/legal/trademark |

Not verified: access-token lifetime (the docs give only `expires_in`); whether several callback URLs or localhost are allowed; the fields the distribution form requires (its page returned 404); the exact Confluence path under `/ex/confluence/{cloudid}`; what the consent shows for a site that has only one of the two products.

## Notion (issue #34)

| Question | Finding | Source |
|---|---|---|
| Flow | Public connection, OAuth 2.0 authorization code; `https://api.notion.com/v1/oauth/authorize` (`owner=user`), token at `/v1/oauth/token` with HTTP Basic. PKCE not mentioned | https://developers.notion.com/docs/authorization |
| Read-only | Capabilities set on the connection, not scopes: Read content, No user information. Changing them forces re-authorization | https://developers.notion.com/reference/capabilities |
| What is shared | Chosen in Notion's page picker during consent; child pages included | authorization page |
| Tokens | Response includes `refresh_token`; refreshing returns a new pair. No lifetimes documented | https://developers.notion.com/reference/refresh-a-token |
| Identity | One authorization = one workspace and one bot; key by `bot_id`, keep `workspace_id` | authorization page |
| Revocation | `POST /v1/oauth/revoke`; no deauthorization webhook | https://developers.notion.com/reference/revoke-token, https://developers.notion.com/reference/webhooks |
| Rate limit | About 3 requests a second per connection | https://developers.notion.com/reference/request-limits |
| Distribution | "Installable in: Any workspace"; review only for a Marketplace listing | https://developers.notion.com/guides/connections-and-tokens/public-integrations/overview |

Not verified: token lifetimes and reuse rules; the error for a revoked token; required company fields; logo terms (the media kit page returned 404).

## Linear (issue #35)

| Question | Finding | Source |
|---|---|---|
| Flow | OAuth 2.0 authorization code with PKCE; `https://linear.app/oauth/authorize`, `https://api.linear.app/oauth/token`, `https://api.linear.app/oauth/revoke` | https://linear.app/developers/oauth-2-0-authentication |
| Scope | `read` | same page |
| Tokens | All apps use refresh tokens since 2026-04-01; access 24 hours; refresh 30 days from issue, rotating; a lost response can be retried with the same refresh token for 30 minutes | same page |
| Actor | Default (user); `actor=app` is for agents and service accounts | https://linear.app/developers/oauth-actor-authorization |
| Revocation webhook | "OAuthApp revoked" with `oauthClientId` and `organizationId` | https://linear.app/developers/webhooks |
| Rate limits | 5,000 requests and 2,000,000 complexity points an hour per user | https://linear.app/developers/rate-limiting |
| Distribution | `distribution: public`; 1 to 32 redirect URIs; no review documented; paid workspaces may require admin approval | https://linear.app/developers/oauth-app-manifests, https://linear.app/docs/third-party-application-approvals |
| Logo | "Do not alter these files in any way"; "Monochrome usage is preferred"; integrations lists not addressed | https://linear.app/brand |

| Client authentication | Basic or `client_id`/`client_secret` in the form body; Shoko sends the body | https://linear.app/developers/oauth-2-0-authentication (read 2026-12-10) |
| Revocation | `POST https://api.linear.app/oauth/revoke`, form `token` with an optional `token_type_hint`; an `Authorization` header is still read the legacy way, so none is sent | same page (read 2026-12-10) |
| Scope in the token answer | A string (`"read"`); applications created before 2023-12-01 get an array | same page (read 2026-12-10) |
| Consent | `prompt=consent` shows the consent page every time, where a member of several workspaces chooses one | same page (read 2026-12-10) |
| Repeat authorization | "Updating an authorization-code app installation replaces its current access and refresh credentials"; nothing on whether a second authorization by the same user and workspace ends the first grant | same page (read 2026-12-10) |
| Webhook signature | `Linear-Signature`: hex HMAC-SHA256 of the raw body under the webhook's signing secret; `webhookTimestamp` (milliseconds) in the body, to be within a minute; 200 expected within 5 seconds, 3 retries | https://linear.app/developers/webhooks (read 2026-12-10) |

Not verified (issue #35, 2026-12-10, nothing real was connected): whether a non-admin member may authorize; whether revoking one token ends the whole authorization; whether a second authorization by the same person and workspace (for a second Shoko organization) revokes the first grant (the shared-grant question of #47); the HTTP status Linear gives a GraphQL request with a revoked token (Shoko treats 401 and `extensions.code` `AUTHENTICATION_ERROR` alike); the exact `type` and `action` of the revocation webhook's payload (Shoko reads `OAuthApp` and `revoked`); the prefix of refresh tokens (the log sanitizer redacts every `lin_<kind>_…`).
