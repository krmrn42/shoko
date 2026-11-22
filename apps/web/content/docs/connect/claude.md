---
title: Claude on the web and desktop
description: Add Shoko as a custom connector in Claude.
---

# Claude on the web and desktop

Shoko is a remote MCP server, so you add it to Claude as a custom connector. Claude connects from Anthropic's cloud, so the endpoint must be reachable from the public internet, which it is.

Endpoint:

```
{{mcp}}
```

## Free, Pro and Max

These steps follow Anthropic's documentation on custom connectors. A Free account can add one custom connector. Menu names can change, so check it if a label differs.

1. Go to **Customize**, then **Connectors**.
2. Click **Add**, then **Add custom connector**.
3. Enter a name, for example `Shoko`, and the endpoint above. Continue.
4. Review the detected authentication settings and continue.
5. Under authentication, choose how Claude should sign in. Shoko uses OAuth, so the default detected settings are what you want. Leave the request headers empty.
6. Click **Add**.
7. Claude opens Shoko's sign-in and consent page. Sign in and allow access.

To use it in a chat, click the plus button, open **Connectors**, and turn Shoko on for that conversation.

## Team and Enterprise

An owner adds the connector once for the organization, under **Organization settings**, **Connectors**, using the same name and endpoint. On Team plans only owners can add connectors; on Enterprise, roles with the right permission can too. Each member then finds the connector under **Customize**, **Connectors**, and connects with their own Shoko account.

Because each member signs in as themselves, Claude can only search the libraries that person may read in Shoko.

## Claude Desktop

Remote connectors are configured through your Claude account, so the steps above apply in the desktop app as well. Entries in `claude_desktop_config.json` are a separate mechanism for local servers and are not needed for Shoko.

## Check

Ask Claude to list your Shoko libraries. It should call `list_libraries`.

## Remove

Open **Customize**, **Connectors**, and remove the connector. To revoke it from Shoko's side, disconnect it under **Connect** in the dashboard, or remove the member or the access grant. See [Teams and access](/docs/teams-and-access).
