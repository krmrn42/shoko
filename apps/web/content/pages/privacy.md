---
title: Privacy policy
description: What Shoko collects, why, who processes it, and your rights.
---

# Privacy policy

{{draftNote}}

Last updated {{lastUpdated}}.

{{entityName}} ({{entityType}}), {{address}}, is the controller of the personal data described here, except for your source content, where we act as your processor (see [data processing](/data-processing)). Privacy contact: {{privacyContact}}.

## What we collect

- **Account data.** Your email address, name, organization and role, and sign-in sessions, and a hash of your password if the account has one (an account made with **Continue with Google** has none unless you set one). If the link that brought you to sign-up carried a short `ref` or `utm_source` tag (for example `?ref=newsletter`), we keep that tag, and nothing else about how you arrived, on your account. If your address is signed up again before it is verified, the newer sign-up's tag (or none) replaces the earlier one; after that it never changes.
- **Sign-in with Google.** If you choose **Continue with Google**, Shoko asks Google who you are and nothing else: your basic profile and email address, with no access to your mail, contacts, calendar or files. From Google's answer we read the identifier of the Google account, your name, your email address, the address of your profile picture, whether Google has verified the email address, and, for a Google Workspace account, its domain. The email address, whether it is verified and the Workspace domain decide whether the sign-in is accepted (see the [security page](/security)); the Workspace domain is not kept on your account. A new account takes its name, email address and picture address from Google and starts with its address verified. The identifier is kept, with no more of what Google reported than a name, email address and picture address, on the Shoko account or accounts that Google account has opened. A Shoko account can be opened by more than one Google account, up to 10. For each we keep the name Google reported, when it was added and when it last signed in, and your sign-in session records which one started it; **Settings**, **Account** lists them, and the emails we send about them quote that name, so anyone who can sign in to the account sees it. If you remove a Google account there, we keep its identifier, its name and the time of removal, so that it stays refused, until you allow it again or until it is no longer among the 10 most recently removed. Each record is deleted with the account that holds it. We never see your Google password, and we store no Google access token or ID token.
- **Source credentials.** The tokens and keys you give us to read your sources (Notion, Atlassian). They are stored encrypted and used only to sync. For Linear, the access and refresh tokens Linear issues when an owner or admin connects a workspace, stored encrypted and used only to sync, renew and revoke them; with them we keep the workspace's id, name and URL key, and the Linear name and user id of the person who connected it. For GitHub we store no credential: only the id of the Shoko GitHub App installation and of each repository, the GitHub account the installation belongs to, and the GitHub login of the person who linked it.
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

Shoko's own pages set three cookies when you sign up and sign in, all strictly necessary and set only by its own site. When you sign in, one keeps you signed in. When you create an account with an email address and password, another holds a random value for 7 days so that the verification link, opened in the same browser, can sign you in; we store only a hash of it, and delete that when the address is verified. When you choose **Continue with Google**, a third holds a random value for the trip to Google and back; it lasts at most 5 minutes and is removed once you are signed in. There are no advertising or analytics cookies and so no cookie banner. Stripe may set its own cookies on its hosted payment pages.

## Why we use it

To provide the service (contract), to keep it secure and prevent abuse (legitimate interest), to bill you (contract and legal obligation), and to answer you (legitimate interest). We do not sell personal data and we do not use your content to train models. Our embedding vendor, Voyage AI, does not train its models on your content either: Shoko has opted out of training on its Voyage account, and under Voyage's terms opted-out content is deleted after it is processed; see the [subprocessors page](/subprocessors).

## Who processes it

We use the subprocessors listed on the [subprocessors page](/subprocessors) for hosting, search, embeddings, the database, email and payments. We give {{noticeDays}} days' notice before adding one. If you sign in with Google, the sign-in happens on Google's own pages and Google tells us who you are at your request; it acts for itself there, not as our subprocessor. We send Google nothing about you, but Google does learn that you signed in to Shoko, and when, because your browser goes to Google to do it.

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
