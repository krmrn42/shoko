---
title: Sync and limits
description: How often libraries sync, how deletions are handled, and the limits that apply.
---

# Sync and limits

Shoko keeps a copy of the text from your sources and searches that copy. The copy lags the source by up to the sync interval.

## Frequency

Each library syncs on a schedule you choose:

| Frequency       | Price per GB per month |
| --------------- | ---------------------- |
| Daily           | ${{rateDaily}}         |
| Hourly          | ${{rateHourly}}        |
| Every 5 minutes | ${{rateLive}}          |

The free plan syncs daily. Each library shows when it last synced, and `list_libraries` returns the same time to your agent.

A sync reads the source, compares it with what is stored, and updates what changed. Documents deleted at the source are removed from the index on a later sync. Large libraries sync in slices, so the first sync can take a while.

## Limits

| Limit                    | Value                                   |
| ------------------------ | --------------------------------------- |
| Free plan size           | {{freeMb}} MB of extracted text         |
| Free plan libraries      | {{freeLibraries}}                       |
| Free plan sync frequency | Daily                                   |
| Largest file indexed     | 1 MB of text                            |
| Searches                 | Not metered. Fair-use rate limits apply |

When the free plan is full, new content is not indexed. Content already indexed stays.

## What is skipped

Binary files, lockfiles, vendored and minified files, and files over 1 MB of text are skipped. Each source page lists what else it skips. A library's page shows the skipped files.

## Freshness for agents

If an answer looks out of date, check `last_synced_at` from `list_libraries`. Shoko is a search index, not a live view. It does not show the current state of a ticket that changed a minute ago unless the library syncs that often.

## Disconnecting

Disconnecting a source or deleting a library deletes its index and its stored token. See [Security](/security).
