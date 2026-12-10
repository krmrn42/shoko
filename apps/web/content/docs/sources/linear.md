---
title: Linear
description: Connect a Linear workspace and choose the teams whose issues, projects and documents agents can search.
---

# Linear

Connect Linear once and add a library for each team you want agents to search. Shoko asks Linear for read access only, and never for a key you have to paste.

## Connect a workspace

You need to be an owner or admin in Shoko.

1. In Shoko, open **Add library** and choose the **Linear** tile.
2. Linear asks you to allow Shoko to read your workspace. If you belong to more than one workspace, choose the one to connect there. Allow it.
3. Back in Shoko you see every team you can read in that workspace. Tick the teams to add, or type in **Filter by name** and press **Select all shown**. A team marked **Added** is already a library.
4. Choose **How often to sync** and press **Add libraries**.

Each team becomes one library, named after the workspace and the team, for example `Acme/Engineering`. Two teams with the same name are told apart by their team key: `Acme/Web [WEB2]`. You can rename a library afterwards; Shoko keeps reading the same team.

To add another team later, open **Add library**, find the workspace under **Connections**, and press **Add libraries**. You are not asked to allow Shoko again.

To connect a second workspace, choose the **Linear** tile again and pick the other workspace on Linear's page. Each workspace is its own connection, listed separately under **Connections**.

Shoko reads as the person who connected the workspace: a private team is listed, and readable, only if that person is in it. If that person loses access in Linear, the connection stops (see below) and someone else reconnects it.

## What gets indexed

- Issues of the team, with their description, up to 500 comments, and a header with team, status, priority, assignee, creator, project, cycle, labels and dates. Path: `ENG/ENG-123.md`.
- Projects the team takes part in, with their description and content. Path: `projects/<name>-<id>.md`.
- Documents of the team and of those projects. Path: `docs/<title>-<id>.md`.

A project shared by several teams is in each of their libraries.

## What is skipped

Archived issues, projects and documents. Comments after the first 500 on an issue. Attachments and files. Anything the person who connected the workspace cannot read.

## How syncing works

Once a day Shoko reads every issue, project and document of the team. Hourly and every-5-minutes libraries also ask Linear in between for what was updated since the last sync. That picks up new and edited items, archived and deleted issues (deleted issues sit in Linear's trash, which counts as archived), and issues moved to another team. Archived projects and documents are usually picked up too. Items deleted for good, projects and documents no longer shared with the team, and anything that can no longer be read leave search at the next daily full sync, within a day. See [Sync and limits](/docs/sync-and-limits).

## When a connection stops

Its row under **Connections** on **Add library** says **Needs reconnecting**, and each of its libraries shows:

> Linear no longer accepts Shoko's authorization for this connection (it was withdrawn there or it expired), so Shoko stopped syncing this library and reads nothing from it. What was indexed stays searchable. To sync it again, press Reconnect and authorize the same Linear account.

This happens when someone removes Shoko from the workspace or from their authorized applications in Linear, when the person who connected it loses access, or when the authorization expired. Press **Reconnect** on that row and allow Shoko again in the same workspace; its libraries sync again. If you pick another workspace on Linear's page, Shoko changes nothing and says so: connect that one as a new connection instead.

## Remove a connection

Press **Remove** on its row under **Connections**. You choose whether its libraries are kept (searchable, no longer syncing) or deleted. Shoko deletes the tokens it holds and asks Linear to withdraw the authorization. To be sure it is gone, check the applications your Linear account has authorized.

## Messages while connecting

- "The authorization was cancelled. Nothing was connected.": you cancelled on Linear's page. Choose the **Linear** tile again.
- "The provider granted a different access than the read-only access Shoko asks for, so nothing was connected and the authorization was withdrawn. Start again.": Shoko keeps read access only. Choose the tile again and allow what Linear shows.
- "This Shoko server is not set up for that source, so it cannot be connected.": Linear is not available on this server yet.

## A library added with an API key

A library added with a pasted Linear API key, before Linear was connected by authorization, has stopped syncing and says:

> This library was added with a pasted Linear API key, which Shoko no longer uses: Linear is now connected by authorization, so Shoko stopped syncing this library and deleted the key. What was indexed stays searchable. To sync it again, connect Linear from Add library, tick the team, then delete this library. The key itself still works at Linear until you revoke it there.

Revoke the key in Linear's API settings too.

## Permissions

Anyone you grant a library to can search all of it, including issues from teams they cannot see in Linear. See [Teams and access](/docs/teams-and-access).
