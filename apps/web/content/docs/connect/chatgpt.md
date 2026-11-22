---
title: ChatGPT
description: Add Shoko to ChatGPT as a custom MCP server.
---

# ChatGPT

ChatGPT supports custom MCP servers over streaming HTTP, with OAuth. Whether you can add one depends on your plan and on your workspace's permissions and security settings. OpenAI's documentation does not list plan requirements, so check with your workspace admin if the option is missing.

Endpoint:

```
{{mcp}}
```

## Steps

These follow OpenAI's developer mode guide. The interface changes often, so check it if a label differs.

1. In ChatGPT on the web, open the plugins page.
2. Choose the plus button, then **Add custom MCP server**.
3. Enter a name, for example `Shoko`, and optionally a description.
4. Under **Connection**, enter the endpoint above as the server URL.
5. For authentication, choose OAuth. ChatGPT registers itself with Shoko, so you should not need a client ID. If it asks for one, email {{support}}.
6. Read the risk warning and continue.
7. Create it, then find it among your plugins and install it before using it in a conversation.
8. Sign in to Shoko and allow access when asked.

## Check

Start a conversation with the server enabled and ask it to list your Shoko libraries.

## Notes

- This is a custom server, not a listing in a ChatGPT directory.
- Shoko's tools are all read-only. Shoko cannot change your sources or your ChatGPT account.
