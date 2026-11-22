---
title: Sync and limits
description: How often libraries sync, what is skipped, what happens at the free limit, and how deletion works.
---

# Sync and limits

Shoko keeps a copy of the text from your sources and searches that copy. The copy lags the source by up to the sync interval.

## Frequency

Each library syncs on a schedule you choose:

| Frequency       | Syncs           | Price per GB per month |
| --------------- | --------------- | ---------------------- |
| Daily           | Once a day      | ${{rateDaily}}         |
| Hourly          | Every hour      | ${{rateHourly}}        |
| Every 5 minutes | Every 5 minutes | ${{rateLive}}          |

The free plan syncs daily. Hourly and every 5 minutes need a paid plan; without one, a library syncs daily whatever its setting says. Owners and admins can also start a sync from the library's page with **Sync now**.

The first sync starts as soon as you add a library. The library is searchable while it runs, and agents see a note that results may be incomplete until it finishes. Large libraries sync in slices, so the first sync can take a while.

A sync reads the source, compares it with what is stored, and updates what changed. Documents deleted at the source are removed when a sync finishes reading the whole source.

Each library shows when it last synced, and `list_libraries` returns the same time to your agent as `last_synced_at`.

## When a sync fails

The library shows the error and keeps what it had indexed; agents can still search it. A temporary error at the source, such as an outage or a rate limit, is retried after 15 minutes (later if the source asks), or at the next scheduled sync if that comes sooner. Other errors, such as an expired token, wait for the next scheduled sync, or for you to fix the cause and press **Sync now**. Replacing a token starts a sync.

If the source suddenly returns nothing for a library that had documents, Shoko keeps the existing index and fails the sync instead of emptying it. Usually the token lost access. To empty a library on purpose, delete it.

## Limits

| Limit                    | Value                                                       |
| ------------------------ | ----------------------------------------------------------- |
| Free plan size           | {{freeMb}} MB (100,000,000 bytes) of extracted text         |
| Free plan libraries      | {{freeLibraries}}                                           |
| Free plan sync frequency | Daily                                                       |
| Largest document indexed | 1 MB (1,000,000 bytes) of text                              |
| Tool calls               | About 60 in a burst, then 1 per second, per person or agent |
| Searches                 | Not metered                                                 |

The {{freeMb}} MB is shared by all libraries in the organization. Sizes are decimal: 1 MB is 1,000,000 bytes and 1 GB is 1,000,000,000 bytes.

## At the free limit

The free plan does not let you add a library once the organization has {{freeLibraries}} libraries or its {{freeMb}} MB is full.

When a sync would take the organization over {{freeMb}} MB, Shoko indexes the documents that fit, stops, and marks the sync failed with a message that the limit was reached. Everything already indexed stays searchable. Until there is room again, each sync of that library stops the same way: new documents and changes that do not fit are not indexed, and documents deleted at the source stay in the index, because removals happen only at the end of a sync that finishes. Delete a library, or upgrade, to make room.

If an organization has more than {{freeLibraries}} libraries on the free plan, for example after a paid plan ends, only the {{freeLibraries}} oldest sync. The others keep what they had indexed and show why they do not sync.

If an organization holds more than {{freeMb}} MB on the free plan, which can only happen after a paid plan ends, none of its libraries sync until the total is under {{freeMb}} MB. Everything stays searchable and nothing is deleted. Delete libraries, or upgrade, to sync again.

## On the paid plan

There is no size limit, only the monthly spending limit the owner sets in Billing ($50 to start). When the projected bill for the month would pass it, a sync indexes what fits and stops, the same way the free plan stops at {{freeMb}} MB, and the dashboard says so. Raise the limit to index the rest.

If a payment fails, libraries keep syncing for 7 days, then stop until the payment goes through. Search keeps working. See [Billing](/docs/billing).

## What is skipped

- Documents over 1 MB (1,000,000 bytes) of text, empty documents, and documents whose path is longer than 4,000 bytes.
- From GitHub: binary files, lockfiles, generated and minified files, dependency, vendored and build directories, symbolic links, submodules and Git LFS files. [GitHub](/docs/sources/github) lists them.
- Attachments, images and files in every source.

Each source page lists what else it skips. The library's page shows how many documents each sync skipped for their size or content. It does not list them, and files skipped by their path, such as lockfiles, are not counted.

## Freshness for agents

If an answer looks out of date, check `last_synced_at` from `list_libraries`. Shoko is a search index, not a live view. It does not show the current state of a ticket that changed a minute ago unless the library syncs that often.

## Deleting a library

Owners and admins delete a library from its page by typing its name. Agents stop seeing it at once: it disappears from `list_libraries`, and calls that name it get `Library not found or not accessible`. Shoko then deletes its search index, its list of documents, its sync history and its stored token. See [Security](/security).
