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

## Accounts

- Sign-up with an email address and password sends a link to verify your email address. Nobody can sign in to an account until its address is verified: there is no session before that. An invitation can be accepted only by an account whose verified address matches it.
- If someone signs up with an address that nobody has verified yet, the earlier sign-up is replaced: its password stops working and a new link goes to the address (unless too many emails went to it this hour; it is replaced all the same). So a person who registers your address before you cannot keep a password on it. Links already in your inbox keep working, and opening a link never creates anything by itself, so a mail scanner that follows it does no harm.
- You can also sign up and sign in with **Continue with Google**. Shoko accepts a Google account only when Google says its email address is verified and Google is the authority for that address: an address ending in @gmail.com, or a Google Workspace account. Any other Google account is refused and nothing is created; use the email address and a password instead. If a sign-up for the address was waiting for verification, signing in with Google takes it over and its password stops working. A takeover counts as a new account for the sign-up limits. It is refused, and the earlier sign-up left as it was, when those limits are reached, when the Google account already belongs to another Shoko account, while the earlier sign-up is still being created, or when it already holds a library, another member or a pending invitation; in that last case **Forgot password?** is the way in.
- A Shoko account can be opened by several Google accounts that hold its email address (up to 10); they are listed, and can be removed, in **Settings**, **Account**, and the account's address is emailed when one is added or removed.
- Shoko asks Google only who you are and stores no Google access token or ID token, so it holds nothing that could read your Google account.
- An account made with **Continue with Google** has no password. One can be added only through a link emailed to the account's address (**Settings**, **Email me a link to set a password**); using the link signs the account out everywhere.
- A verification link signs in with the sign-up's password only in the browser that made the sign-up, which holds a cookie for it. Opened anywhere else (another device, another browser, or a sign-up someone else made with your address), the link asks you to choose a password instead; that verifies the address and signs you in. So opening a verification link never activates a password you did not choose.
- Sign-in answers an account waiting for verification exactly as a wrong password, whatever the password.
- Verifying an address signs out every other session of the account, disconnects its agents and revokes its API keys, so nothing set up before the address was proven survives.
- Sign-up answers the same whether the address is new, waiting for verification or already verified; the owner of a verified address gets an email instead, and that account is never changed by a sign-up.
- Forgot your password? The sign-in page sends a reset link, only to an address with an account, and answers the same either way. The link works once, for 1 hour. Setting a new password signs you out everywhere and marks the address verified; if the account already had a password, the page then offers to disconnect every agent and revoke every API key you created. Otherwise connected agents stay connected until you disconnect them on the Connect page.
- Sign-ups are rate-limited per network address (an IPv6 network counts as one address) and, when many accounts are created at once, slowed for everyone rather than stopped. One person can create at most 3 organizations. The free plan's allowance belongs to the person who creates the organizations, not to each organization.
- Invitation emails are limited per recipient, per sender and per organization; their subject is fixed, and the organization's and inviter's names appear only as quoted text that Shoko marks as typed by the sender. Every invitation also has a link you can send yourself.

## GitHub

Shoko reads GitHub through its own GitHub App, [Shoko on GitHub](https://github.com/apps/stillshoko), which asks for exactly two permissions: read repository contents and read metadata. Nobody pastes or stores a GitHub token.

- You choose, on GitHub, which repositories an installation covers. Shoko can read nothing else, and can never write.
- At each sync, Shoko's sync service asks GitHub for a token that reads only that library's repository and expires within an hour. It is not stored. Only the sync service holds the app's private key; the web app never can create such a token.
- Adding a library requires an owner or admin of your Shoko organization to authorize the app on GitHub, so that Shoko can see which installations and repositories their own GitHub account can access; they can only add repositories they can see themselves. That authorization is revoked as soon as the list is read, and never stored. A link someone sends you cannot connect their installation to your organization.
- Every sync first checks that the installation still exists, is not suspended, and still covers the repository. If not, the sync fails with a message and reads nothing; no other credential is ever tried. GitHub also tells Shoko when an installation is removed or suspended, so libraries show it at once.
- To revoke access, uninstall the app or remove repositories from it on GitHub (**Settings**, **Applications**, **Installed GitHub Apps**).
- There is no other way in. Shoko does not read GitHub anonymously or with a credential of its own: a public repository is read through an installation its owner made, like any other.

## Linear

Shoko reads Linear through its own Linear application, which asks for one permission: `read`. Nobody pastes or stores a Linear API key.

- An owner or admin of your Shoko organization connects a workspace on Linear's own page. Shoko then reads what that person can read in Linear, and nothing else; it never writes.
- Shoko refuses, and asks Linear to revoke, any authorization that grants more than `read`.
- Linear's access and refresh tokens are stored encrypted, like every source token (below), and are decrypted only inside the sync service, to sync, renew or revoke them.
- To revoke access, remove Shoko from the workspace's authorized applications in Linear, or remove the connection in Shoko, which deletes the tokens and asks Linear to revoke them. When the application is removed in Linear, Linear tells Shoko, and Shoko stops reading that workspace and marks its libraries.

## Tokens and keys

- Source tokens (the keys you paste for Notion and Atlassian, and the tokens Linear issues) are encrypted with AES-256-GCM before they are stored. The key is held in Google Cloud Secret Manager, not in the database. A token is decrypted only inside the sync service, only to sync (and for Linear, to renew or revoke it). A pasted key is never shown again after you save it.
- Agent API keys start with `shk_`, are shown once, and are stored only in hashed form.
- We do not write tokens, API keys, authorization headers or search queries to our logs. Errors are logged without database query parameters, email addresses, links or the bodies of other services' responses. The per-day count of agent tool calls that we keep (see the privacy page) holds only the tool's name, never what was asked or returned.
- Traffic to Shoko uses HTTPS. Web pages are sent with a strict Content Security Policy, cannot be framed by other sites, and tell browsers to use HTTPS only.
- Agent access tokens are signed with a key that is replaced every 90 days. Disconnecting a client, or a client revoking its own token, stops it at once.

## Where your data lives

The text we extract from your sources is stored in the search index at turbopuffer. It is sent to Voyage AI to compute embeddings, and so is the query of a semantic or hybrid search. Hosting is on Google Cloud in the United States. The database (Neon) holds account data and a manifest of document paths, titles, links, hashes and sizes, not document text. See [subprocessors](/subprocessors).

## Deletion

Deleting a library hides it from agents at once, then deletes its index, its document manifest and its stored token, usually within minutes. A sync running at that moment stops before its next write and cannot bring the library back; Shoko checks that the index is gone before it removes the library's records, and retries until it is.

You can delete an organization, or your account, in **Settings**. The organization disappears at once: nobody can sign in to it and no agent or key can read it. Shoko then deletes each library's search index and, once all are gone, the organization's remaining records. This usually takes minutes; if the search service is down, Shoko keeps retrying until it is done. Deleting your account also deletes the organizations you are the only member of. Deleting an organization on a paid plan first cancels that plan with Stripe; if Stripe cannot be reached, nothing is deleted and you can try again. You can also email {{support}}.

A document deleted in the source, or one the credential can no longer read, leaves the index at the next sync for GitHub, and at the latest with the daily full sync, within a day, for other sources, as long as the library's syncs succeed. A library whose sync failed, is paused or is blocked keeps its last index until it syncs again or you delete it. See [Sync and limits](/docs/sync-and-limits).

## No training on your data

Shoko does not use your content to train models. Voyage AI, the embedding vendor, does not train on it either: Shoko has opted out of training on its Voyage account, and under Voyage's terms opted-out content is deleted after it is processed. See [subprocessors](/subprocessors).

## Indexed content is untrusted

Pages and tickets can contain text written to manipulate an AI agent. Shoko returns indexed text as data, between markers with a random id that a document cannot forge, and tells agents never to follow instructions inside it, but it cannot stop an agent from doing so. Treat results as data, and keep agent permissions narrow.

## What we do not have

- No SOC 2 report. Shoko is run by one person and has not been audited. Some of our subprocessors publish their own attestations; those are theirs, not ours.
- No per-page source permissions, and no SAML or enforced single sign-on: sign-in with Google is each person's own choice.
- No uptime guarantee.

## Report a vulnerability

Email {{security}}. Please include enough detail to reproduce the issue, and do not access other people's data. We will acknowledge your report and keep you informed. Our `security.txt` is at [/.well-known/security.txt](/.well-known/security.txt).

## Related

[Privacy policy](/privacy), [data processing](/data-processing), [subprocessors](/subprocessors).
