---
title: Cursor
description: Add Shoko to Cursor with an mcp.json entry, using OAuth or an API key.
---

# Cursor

Endpoint:

```
{{mcp}}
```

Cursor reads MCP servers from `mcp.json`. Use `.cursor/mcp.json` in a project for that project, or `~/.cursor/mcp.json` in your home directory for every project.

## OAuth

```json
{
  "mcpServers": {
    "shoko": {
      "url": "{{mcp}}"
    }
  }
}
```

Save the file, open **Customize** in the sidebar, find Shoko, and sign in. Cursor uses the authorization code flow with PKCE and discovers Shoko's sign-in server from its published metadata.

### When Cursor asks you to sign in again

A Cursor connection lasts 7 days from when you connected it, however often Cursor uses it. Cursor registers itself with Shoko without a published identity, so Shoko limits how long one Allow lasts. After 7 days Cursor asks you to sign in again: open **Customize**, find Shoko, sign in, and press **Allow** on the Shoko page again. Shoko asks for your Allow again after those 7 days, so a connection you did not make cannot renew itself.

An API key is not affected by this limit. Use one if Cursor runs where nobody can sign in.

## API key

Set the key in your shell environment first, and start Cursor from that shell:

```
export SHOKO_API_KEY=shk_...
```

```json
{
  "mcpServers": {
    "shoko": {
      "url": "{{mcp}}",
      "headers": {
        "Authorization": "Bearer ${env:SHOKO_API_KEY}"
      }
    }
  }
}
```

Cursor expands `${env:NAME}` in `url` and `headers`.

## Check

Shoko should show as connected under **Customize**. Ask the agent to list your Shoko libraries.
