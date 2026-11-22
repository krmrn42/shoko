---
title: Security and data handling
description: What Shoko does to protect your data, what it does not do, and how to report a problem.
---

# Security and data handling

Plain statements about how Shoko handles your data. Where something is not true, we say so.

## Read-only

Shoko never writes to your sources. You give it read-only credentials, and you should create them with the narrowest scope the source allows. Every tool Shoko offers to your agent is read-only, and is annotated as read-only for clients that show it.

## Access

Access is per library, through groups. Owners and admins read every library in their organization. Members and agent identities read only what their groups are granted. A new library is granted to the Everyone group unless you untick it when you add it. A single check decides which libraries a caller may read, and every tool call goes through it. A library you may not read looks the same as one that does not exist.

Libraries in different organizations are separate. Each library has its own search index, and its name is derived from a library that passed the access check, never from anything the caller sends.

**Shoko does not mirror per-page permissions from your sources.** A restricted Confluence page, a limited Jira project, or a private Notion page shared with the integration is searchable by everyone who is granted that library. Index only what the whole group may read, or use separate libraries. See [Teams and access](/docs/teams-and-access).

## Tokens and keys

- Source tokens (GitHub, Linear, Notion, Atlassian) are encrypted with AES-256-GCM before they are stored. The key is held in Google Cloud Secret Manager, not in the database. A token is decrypted only inside the sync service, only to sync. It is never shown again after you save it.
- Agent API keys start with `shk_`, are shown once, and are stored only in hashed form.
- We do not write tokens, API keys, authorization headers or search queries to our logs.
- Traffic to Shoko uses HTTPS.

## Where your data lives

The text we extract from your sources is stored in the search index at turbopuffer. It is sent to Voyage AI to compute embeddings, and so is the query of a semantic or hybrid search. Hosting is on Google Cloud in the United States. The database (Neon) holds account data and a manifest of document paths, titles, links, hashes and sizes, not document text. See [subprocessors](/subprocessors).

## Deletion

Deleting a library hides it from agents at once, then deletes its index, its document manifest and its stored token. To delete your account and its data, email {{support}}.

A document deleted in the source, or one the token can no longer read, leaves the index at the next sync for GitHub, and at the latest with the daily full sync, within a day, for other sources. See [Sync and limits](/docs/sync-and-limits).

## No training on your data

Shoko does not use your content to train models.

## Indexed content is untrusted

Pages and tickets can contain text written to manipulate an AI agent. Shoko returns indexed text as data and cannot stop an agent from following instructions inside it. Treat results as data, and keep agent permissions narrow.

## What we do not have

- No SOC 2 report. Shoko is run by one person and has not been audited. Some of our subprocessors publish their own attestations; those are theirs, not ours.
- No per-page source permissions and no SSO.
- No uptime guarantee.

## Report a vulnerability

Email {{security}}. Please include enough detail to reproduce the issue, and do not access other people's data. We will acknowledge your report and keep you informed. Our `security.txt` is at [/.well-known/security.txt](/.well-known/security.txt).

## Related

[Privacy policy](/privacy), [data processing](/data-processing), [subprocessors](/subprocessors).
