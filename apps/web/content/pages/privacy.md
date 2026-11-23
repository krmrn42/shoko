---
title: Privacy policy
description: What Shoko collects, why, who processes it, and your rights.
---

# Privacy policy

{{draftNote}}

Last updated {{lastUpdated}}.

{{entityName}} ({{entityType}}), {{address}}, is the controller of the personal data described here, except for your source content, where we act as your processor (see [data processing](/data-processing)). Privacy contact: {{privacyContact}}.

## What we collect

- **Account data.** Your email address, name, password hash, organization and role, and sign-in sessions. If the link that brought you to sign-up carried a short `ref` or `utm_source` tag (for example `?ref=newsletter`), we keep that tag, and nothing else about how you arrived, on your account. If your address is signed up again before it is verified, the newer sign-up's tag (or none) replaces the earlier one; after that it never changes.
- **Source credentials.** The tokens and keys you give us to read your sources (Linear, Notion, Atlassian). They are stored encrypted and used only to sync. For GitHub we store no credential: only the id of the Shoko GitHub App installation and of each repository, the GitHub account the installation belongs to, and the GitHub login of the person who linked it.
- **GitHub authorization.** When you add a GitHub repository, GitHub tells us, for your GitHub account, its login and id and which installations of the Shoko app and which of their repositories you can access. We keep that list for 30 minutes so you can choose a repository, then delete it within minutes; the authorization itself is revoked at once and never stored.
- **Source content.** The text we extract from your sources, kept in the search index so your agents can search it.
- **Library and usage records.** Library names and settings, a manifest of documents (path, hash and size), sync history, stored size per day, and the count of requests. For each organization, day and tool, we count the successful agent tool calls (for example, 12 `grep` calls on a day), so we can tell whether Shoko is in use. The count holds no search text, patterns, file paths or results, and no information about which person or agent made a call beyond whether it was a signed-in person or an API key.
- **Agent access records.** Which agent identity or person connected, and API key metadata. We store keys only in hashed form.
- **Billing data.** If you pay, Stripe handles your card details and we store the customer and subscription identifiers.
- **Email.** Messages we send you, such as invitations and sign-in help, and the messages you send us.
- **Technical logs.** Request metadata, such as time, path and status, and errors. We do not log tokens, API keys, authorization headers or search queries.

## What we do not collect

No advertising, and no analytics scripts. The public pages of this site make no requests to third parties and set no cookies. If you arrive with a `ref` or `utm_source` tag in the link, the page remembers it in your browser tab's session storage (not a cookie, not sent anywhere) so that the sign-up form can include it; closing the tab clears it.

## Cookies

Shoko sets two cookies, both strictly necessary and set only by its own site. When you sign in, one keeps you signed in. When you create an account, the other holds a random value for 7 days so that the verification link, opened in the same browser, can sign you in; we store only a hash of it, and delete that when the address is verified. There are no advertising or analytics cookies and so no cookie banner. Stripe may set its own cookies on its hosted payment pages.

## Why we use it

To provide the service (contract), to keep it secure and prevent abuse (legitimate interest), to bill you (contract and legal obligation), and to answer you (legitimate interest). We do not sell personal data and we do not use your content to train models. Our embedding vendor, Voyage AI, does not train its models on your content either: Shoko has opted out of training on its Voyage account, and under Voyage's terms opted-out content is deleted after it is processed; see the [subprocessors page](/subprocessors).

## Who processes it

We use the subprocessors listed on the [subprocessors page](/subprocessors) for hosting, search, embeddings, the database, email and payments. We give {{noticeDays}} days' notice before adding one.

## Where it is processed

Hosting is on Google Cloud in us-central1, in the United States. Other subprocessors are listed with their regions. If you are outside the United States, your data is transferred there.

## How long we keep it

Source content and tokens are deleted when you delete the library, usually within minutes. Account data is kept while your account is open and deleted when you delete your account in Settings or ask us to close it (search indexes of organizations deleted with it go within minutes), except records we must keep by law, such as invoices. Database backups kept by our provider expire on their own schedule.

## Your rights

Depending on where you live, you may ask for access to, correction of, deletion of, or a copy of your personal data, object to some processing, or complain to your data protection authority. Email {{privacyContact}}. We will answer within a month.

## Security

See the [security page](/security). To report a vulnerability, email {{security}}.

## Children

Shoko is not for people under 16.

## Changes

We will post changes here with a new date and tell account owners by email for material changes.
