---
title: Troubleshooting
description: Fixes for sign-in loops, empty library lists, failed syncs and missing results.
---

# Troubleshooting

## The agent gets a 401 or keeps asking me to sign in

- Interactive client: remove the server from the client and add it again, then sign in once. Make sure you complete the consent screen in the browser.
- API key: check that the variable is set in the process that starts the client, that the header is exactly `Authorization: Bearer shk_...`, and that the key was not revoked.
- Using a header and OAuth together: when a client has an `Authorization` header configured it may not fall back to OAuth. Use one or the other.

## `list_libraries` returns nothing

You have not been granted a library. Owners and admins see every library in their organization. Members and agent identities need to be in a group that has a grant. Ask an admin, or see [Teams and access](/docs/teams-and-access). If you just added a library, it also needs to exist in the organization you signed in to.

## A tool says the library is not accessible

Shoko gives the same error for a library that does not exist and one you may not read. Run `list_libraries` and use an id from it.

## A library is stuck or failed to sync

Open the library in the dashboard and read the last error. The usual causes:

- The token expired or was revoked. Create a new one and replace it.
- The token does not cover the content: a fine-grained GitHub token without the repository selected, or a Notion integration that pages were never shared with.
- Atlassian: the site address is wrong, or the email is not the account that created the token.
- The organization requires approval for the token and it is still pending.

## Search does not find something I know is there

- It may be newer than the last sync. Check `last_synced_at`.
- It may have been skipped: binaries, lockfiles, vendored files and files over 1 MB of text are not indexed. See the source page.
- Try `grep` for exact strings, or `glob` to see whether the path is there.
- On the free plan, content beyond the size limit is not indexed.

## ChatGPT or Claude does not show the option to add a server

Adding custom MCP servers depends on your plan and on workspace permissions. Ask your workspace admin.

## Still stuck

Email [{{support}}](mailto:{{support}}) with the client you use, what you expected, and what happened. Do not include keys or tokens.
