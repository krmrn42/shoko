---
title: Jira
description: Index Jira Cloud issues and comments with an Atlassian API token.
---

# Jira

Shoko supports Jira Cloud. You give it your site address, your account email and an API token. The same kind of token also works for [Confluence](/docs/sources/confluence).

## Get an API token

1. Sign in at `id.atlassian.com` and open **Security**, then **API tokens**: `https://id.atlassian.com/manage-profile/security/api-tokens`.
2. Choose **Create API token**, name it for Shoko, and pick an expiration of 1 to 365 days. When it expires, Shoko can no longer sync until you replace it.
3. Choose **Create**, then **Copy to clipboard**. Atlassian shows it once.
4. In Shoko, **Add library**, then the **Jira** tile. Enter your site (for example `https://your-team.atlassian.net`), the email of the account that created the token, and the token.

Use the plain token, not a token with scopes. Shoko calls your site address directly, which scoped tokens do not support.

The token has the same access as the account that created it, so it stops working if that account is removed. A dedicated account that can read the projects you want is a good choice.

In Shoko you can list project keys such as `ENG, OPS` to index only those projects. Leave it empty for every project the account can see.

## What gets indexed

Issues, with their description, up to 500 comments, and a header with type, status, resolution, priority, assignee, reporter, parent, labels, components, fix versions and dates. Each issue is indexed as `PROJ/PROJ-123.md`.

## What is skipped

Attachments and images. Comments after the first 500 on an issue. Anything the account cannot read.

## How syncing works

Once a day Shoko reads every issue in the selected projects. Hourly and every-5-minutes libraries also ask Jira in between for issues updated since the last sync, in the time zone of the account's Jira profile. That picks up new and edited issues, new comments, and issues moved between projects or out of the selected ones. Jira does not report deleted issues, so a deleted issue, or one the account can no longer see, stays searchable until the next daily full sync, within a day. See [Sync and limits](/docs/sync-and-limits).

## Permissions

Anyone you grant this library to can search every issue Shoko indexed, including issues in projects they cannot open in Jira. See [Teams and access](/docs/teams-and-access).
