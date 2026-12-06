---
title: Sync and limits
description: How often libraries sync, what is skipped, what happens at the free limit and at a paid plan's limits, and how deletion works.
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

The free plan syncs daily. Hourly and every 5 minutes need a paid plan; without one, a library syncs daily whatever its setting says. Owners and admins can also start a sync from the library's page with **Sync now**: once an hour per library on the free plan, every 5 minutes on a paid plan. The page shows when the next one is possible. Replacing a token starts a sync too, unless a manual sync ran within that time; then the next scheduled sync uses the new token.

The first sync starts as soon as you add a library. The library is searchable while it runs, and agents see a note that results may be incomplete until it finishes. Large libraries sync in slices, so the first sync can take a while.

## Full syncs and changes-only syncs

There are two kinds of sync:

- A **full sync** reads the whole source, compares it with what is stored, updates what changed and removes what is gone. Every library gets one full sync a day.
- A **changes-only sync** asks the source only for what changed since the last sync. It is fast and cheap, so hourly and every-5-minutes libraries run one between their daily full syncs. **Sync now** also runs one.

A changes-only sync picks up new and edited documents. Whether it also picks up deletions depends on the source:

| Source     | Deleted at the source, removed from search                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| GitHub     | At the next sync. A changes-only sync sees every deleted, moved and renamed file.                                         |
| Linear     | Archived and deleted (trashed) issues at the next sync; archived projects and documents usually too. Others within a day. |
| Notion     | Pages moved to the trash or archived at the next sync. Pages you stop sharing with the integration within a day.          |
| Confluence | Pages archived or moved to the trash usually at the next sync. Others within a day.                                       |
| Jira       | Within a day. Jira does not tell Shoko about deleted issues, so only the daily full sync removes them.                    |

"Within a day" means: the deleted document stays searchable until the next full sync, at most 24 hours later, as long as syncs succeed. A library whose sync fails, is paused or is blocked keeps its last index, searchable, until it syncs again or you delete it. The same applies when someone loses access in the source, and to the new paths of pages under a page that was renamed or moved. The library's page shows the kind of each sync: **Full** or **Changes only**.

A full sync also runs at once when you add a library, replace its token, or press **Sync now** on a library that shows **Limit reached**.

Each library shows when it last synced, and `list_libraries` returns the same time to your agent as `last_synced_at`.

## When a sync fails

The library shows the error and keeps what it had indexed; agents can still search it. A temporary error at the source, such as an outage or a rate limit, is retried after 15 minutes (later if the source asks), or at the next scheduled sync if that comes sooner. Other errors, such as an expired token, wait for the next scheduled sync, or for you to fix the cause and press **Sync now**. Replacing a token starts a sync.

If the source suddenly returns nothing for a library that had documents, Shoko keeps the existing index and fails the sync instead of emptying it. Usually the token, or the GitHub App installation, lost access. To empty a library on purpose, delete it.

## Limits

| Limit                       | Value                                                             |
| --------------------------- | ----------------------------------------------------------------- |
| Free plan size              | {{freeMb}} MB (100,000,000 bytes) of extracted text               |
| Free plan libraries         | {{freeLibraries}}                                                 |
| Free plan sync frequency    | Daily                                                             |
| Free plan text indexed      | {{freeDailyMb}} MB a day (UTC) per person                         |
| Free plan libraries added   | {{freeAddsPerDay}} a day (UTC) per person                         |
| Paid plan updates           | The larger of 1 GB and the most text stored, per billing period   |
| Largest document indexed    | 1 MB (1,000,000 bytes) of text                                    |
| Tool calls                  | About 60 in a burst, then 1 per second, per person or agent       |
| Tool calls per organization | About 300 in a burst, then 5 per second; 2 `grep` calls at a time |
| Searches                    | Not metered                                                       |
| Semantic search queries     | 10,000,000 query tokens a day (UTC) per organization; see below   |
| Organizations you create    | 3, including the one made at sign-up                              |

The free plan's {{freeMb}} MB and {{freeLibraries}} libraries belong to the person who created the organization: they are shared by all the free organizations that person created, not given again to each one.

On the free plan, each person may index up to {{freeDailyMb}} MB of text a day and add up to {{freeAddsPerDay}} libraries a day, across the free organizations they created. Days are UTC. Text indexed and libraries added stay counted for the day even if you delete the library or the account, so deleting and re-adding does not start over. For these daily limits a person is an email address: accounts made with `you+tag@…` variants of one address, or with dots added to a Gmail address, share them. Free indexing on a day also shares a capacity with all free accounts, and a reserved part of it is kept for accounts at least a day old. When your {{freeDailyMb}} MB are used, your free syncs pause until 00:00 UTC with a note on the library; what is already indexed stays searchable, and the sync resumes by itself.

Free-plan indexing also shares a daily capacity across all free accounts. It is larger than one person's {{freeDailyMb}} MB, and part of it is kept for people starting their first sync of the day, so no single person can use it up. Only if many people index a lot on the same day can it run out; then free-plan syncs pause until 00:00 UTC with a note on the library, what is already indexed stays searchable, and the sync resumes by itself. Paid plans are not affected by either limit.

Free-plan syncs also take turns: a free sync works for a few minutes at a time, then waits behind the other free libraries in line before it continues. A large first sync on the free plan can therefore take longer than on a paid plan. When the free plan's {{freeMb}} MB is full, a sync stops downloading new documents it could not add.

Searches are not metered or billed, but `semantic` and `hybrid` search turn each query into a vector, and an organization may do that for 10,000,000 query tokens a day (UTC), on every plan. A query counts its length in bytes, after Unicode normalization (NFC), plus 64: a typical 60-character question counts 124, so about 80,000 such searches a day; the longest query (1,000 characters) at least 1,064. Past it, `hybrid` search returns keyword results with a note saying so, `semantic` search returns an error, and both rank by meaning again at 00:00 UTC. `keyword` search, `grep`, `glob` and `read` are not affected. An organization also makes at most about one semantic search a second (66 a minute), and when many organizations search at once across Shoko, `hybrid` can fall back to keyword results for a while, with a note saying semantic search is busy. The exact notes are in the [Tools reference](/docs/tools), under Limits.

Sizes are decimal: 1 MB is 1,000,000 bytes and 1 GB is 1,000,000,000 bytes.

## At the free limit

The free plan does not let you add a library once the free organizations you created hold {{freeLibraries}} libraries together, or their {{freeMb}} MB is full.

When a sync would take them over {{freeMb}} MB, Shoko keeps syncing that library with what fits:

- Documents deleted at the source are removed from the index.
- Changes that keep a document the same size or make it smaller are indexed.
- New documents, and changes that make a document larger, are indexed while they fit. The rest are left out, and a document whose change was left out keeps its last indexed version.

The sync finishes normally and the library shows **Limit reached** with a message saying how many new or grown documents were not added. Everything that is indexed stays searchable, and agents see `limit_reached` in `list_libraries` and a note under their results. The library keeps syncing, so deletions and changes that fit keep being applied. The daily full sync tries the left-out documents again (a changes-only sync tries one again only if it changed). To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams{{orUpgrade}}. Then press **Sync now**: on a library at its limit it runs a full sync, which adds what fits, and the library shows **Ready** again once nothing is left out.

If there are more than {{freeLibraries}} libraries on the free plan, for example after a paid plan ends, only the {{freeLibraries}} oldest sync. The others keep what they had indexed and show why they do not sync.

If the free organizations you created hold more than {{freeMb}} MB, which can only happen after a paid plan ends, their libraries keep syncing the same way: deletions and changes that do not grow are applied, nothing new is added, and the libraries show **Limit reached** until the total is under {{freeMb}} MB again.

## On the paid plan

There is no size limit, only the monthly spending limit the owner sets in **Settings**, **Billing** ($50 to start). When the projected bill for the month would pass it, a sync adds only what fits and the library shows **Limit reached**, the same way as at the free plan's {{freeMb}} MB. Raise the limit to index the rest.

Each billing period a paid organization may also update up to the larger of 1 GB and the most text it stored in that period: a library of 300 MB may be updated 1 GB a period, an organization storing 4 GB may update 4 GB. Updates are changed documents, re-indexed whole, and new text that replaces text deleted in the period (renamed or moved files, a library deleted and added back); a first import and deletions do not count. When the updates are used up, changed documents keep their indexed version, searchable, and wait; moved, renamed or re-added text is not searchable until it goes in (its old path is removed, the new one waits); deletions, and text above the most the organization stored in the period, still go in; the library shows **Limit reached** with the limit, its use and the day it resets. After the period resets, the daily full sync picks up what waited, within a day; nothing needs doing. See [Billing](/docs/billing#updates-limit).

Hourly libraries are billed as at least {{minHourlyMb}} MB and every-5-minutes libraries as at least {{minLiveMb}} MB, whatever they hold. See [Billing](/docs/billing).

If a payment fails, libraries keep syncing for 7 days, then stop until the payment goes through. Search keeps working.

## What is skipped

- Documents over 1 MB (1,000,000 bytes) of text, empty documents, and documents whose path is longer than 4,000 bytes.
- From GitHub: binary files, lockfiles, generated and minified files, dependency, vendored and build directories, symbolic links, submodules and Git LFS files. [GitHub](/docs/sources/github) lists them.
- Attachments, images and files in every source.

Each source page lists what else it skips. The library's page shows how many documents each sync skipped for their size or content. It does not list them, and files skipped by their path, such as lockfiles, are not counted.

## Freshness for agents

If an answer looks out of date, check `last_synced_at` from `list_libraries`. Shoko is a search index, not a live view. It does not show the current state of a ticket that changed a minute ago unless the library syncs that often.

## Deleting a library

Owners and admins delete a library from its page by typing its name. Agents stop seeing it at once: it disappears from `list_libraries`, and calls that name it get `Library not found or not accessible`. Shoko then deletes its search index, its list of documents, its sync history and its stored token, usually within minutes. A sync that is running stops before it writes anything more, and nothing it does afterwards can bring the library back. See [Security](/security).

## Deleting an organization or your account

An owner deletes an organization in **Settings**, **Organization**. You delete your account in **Settings**, **Account**; that also deletes the organizations you are the only member of. The organization disappears at once for everyone: nobody can sign in to it, its people, invitations, agents, keys and connected clients lose access, and agents see none of its libraries. Shoko then deletes every library's search index, and only after the last one is gone the organization's remaining records. This usually takes minutes; if the search service is unavailable, Shoko keeps retrying every few minutes until it is done.
