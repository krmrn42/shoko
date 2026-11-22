---
title: VS Code
description: Add Shoko to VS Code with an mcp.json entry or the command line.
---

# VS Code

Endpoint:

```
{{mcp}}
```

## Command line

```
code --add-mcp '{"name":"shoko","type":"http","url":"{{mcp}}"}'
```

This adds Shoko to your user profile configuration. Sign in when VS Code asks.

## Configuration file

Create `.vscode/mcp.json` in a workspace, or open your user configuration from the Command Palette with **MCP: Open User Configuration**. **MCP: Add Server** starts a guided setup instead.

OAuth:

```json
{
  "servers": {
    "shoko": {
      "type": "http",
      "url": "{{mcp}}"
    }
  }
}
```

API key, prompted once and stored by VS Code:

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "shoko-key",
      "description": "Shoko API key",
      "password": true
    }
  ],
  "servers": {
    "shoko": {
      "type": "http",
      "url": "{{mcp}}",
      "headers": {
        "Authorization": "Bearer ${input:shoko-key}"
      }
    }
  }
}
```

Note the top-level key is `servers` in VS Code, not `mcpServers`.

## Check

Start the server from the configuration file or the Command Palette, then ask the agent to list your Shoko libraries.
