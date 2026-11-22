---
title: Notion
description: Index Notion pages with an internal integration secret.
---

# Notion

Shoko reads Notion through an internal integration that you create. It can read only the pages you share with it.

## Get an integration secret

1. Open the Notion developer portal. You must be a workspace owner to create an integration.
2. Create a new integration for your workspace. Read access is all Shoko needs.
3. Open its **Configuration** tab and reveal the token. Copy it and paste it into Shoko.

## Share pages with the integration

The integration cannot see a page until you share it:

1. Open the page in Notion.
2. Open the **•••** menu at the top right.
3. Choose **Add connections** and select your integration.

Do this for each top-level page or database you want indexed. Pages nested under a shared page are included. Pages you forget to share are not indexed, and Shoko will not warn you that they exist.

## What gets indexed

Shared pages and the databases among them, converted to plain text.

## What is skipped

Pages that are not shared with the integration. Files, images and embeds, which are not text.

## Permissions

Anyone you grant this library to can search every page you shared with the integration. Shoko does not look at who can open a page in Notion. See [Teams and access](/docs/teams-and-access).
