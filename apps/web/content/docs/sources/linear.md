---
title: Linear
description: Index Linear issues, projects and documents with a personal API key.
---

# Linear

One library covers a Linear workspace, optionally limited to some teams.

## Get an API key

1. In Linear, open **Settings**, then **Account**, then **Security & access**.
2. Create a personal API key. Read access is enough. Linear lets you choose the key's permissions, and you can limit it to specific teams.
3. Copy the key and paste it into Shoko.

Workspace admins can turn off member API keys, in which case an admin has to create the key.

The key acts with your access in Linear, and it stops working if your account is removed. Use an account that will stay.

In Shoko you can enter team keys such as `ENG, OPS` to index only those teams. Leave it empty for all teams the key can see.

## What gets indexed

Issues, with their descriptions and comments; projects; and documents.

## What is skipped

Attachments and files. Anything the key cannot read.

## Permissions

Anyone you grant this library to can search all of it, including issues from teams they cannot see in Linear. See [Teams and access](/docs/teams-and-access).
