---
title: Privacy policy
description: What Shoko collects, why, who processes it, and your rights.
---

# Privacy policy

{{draftNote}}

Last updated 2026-12-06.

{{entityName}} ({{entityType}}), {{address}}, is the controller of the personal data described here, except for your source content, where we act as your processor (see [data processing](/data-processing)). Privacy contact: {{privacyContact}}.

## What we collect

- **Account data.** Your email address, name, organization and role, and sign-in sessions, and a hash of your password if the account has one (an account made with **Continue with Google** has none unless you set one). If the link that brought you to sign-up carried a short `ref` or `utm_source` tag (for example `?ref=newsletter`), we keep that tag, and nothing else about how you arrived, on your account. If your address is signed up again before it is verified, the newer sign-up's tag (or none) replaces the earlier one; after that it never changes.
- **Sign-in with Google.** If you choose **Continue with Google**, Shoko asks Google who you are and nothing else: your basic profile and email address, with no access to your mail, contacts, calendar or files. From Google's answer we read the identifier of the Google account, your name, your email address, the address of your profile picture, whether Google has verified the email address, and, for a Google Workspace account, its domain. The email address, whether it is verified and the Workspace domain decide whether the sign-in is accepted (see the [security page](/security)); the Workspace domain is not kept on your account. A new account takes its name, email address and picture address from Google and starts with its address verified. The identifier is kept, with no more of what Google reported than a name, email address and picture address, on the Shoko account or accounts that Google account has opened. A Shoko account can be opened by more than one Google account, up to 10. For each we keep the name Google reported, when it was added and when it last signed in, and your sign-in session records which one started it; **Settings**, **Account** lists them, and the emails we send about them quote that name, so anyone who can sign in to the account sees it. If you remove a Google account there, we keep its identifier, its name and the time of removal, so that it stays refused, until you allow it again or until it is no longer among the 10 most recently removed. Each record is deleted with the account that holds it. We never see your Google password, and we store no Google access token or ID token.
- **Source credentials.** The tokens and keys you give us to read your sources (Linear, Notion, Atlassian). They are stored encrypted and used only to sync. For GitHub we store no credential: only the id of the Shoko GitHub App installation and of each repository, the GitHub account the installation belongs to, and the GitHub login of the person who linked it.
- **GitHub authorization.** When you add a GitHub repository, GitHub tells us, for your GitHub account, its login and id and which installations of the Shoko app and which of their repositories you can access. We keep that list for 30 minutes so you can choose a repository, then delete it within minutes; the authorization itself is revoked at once and never stored.
- **Source content.** The text we extract from your sources, kept in the search index so your agents can search it.
- **Library and usage records.** Library names and settings, a manifest of documents (path, hash and size), sync history, stored size per day, and the count of requests. For each organization, day and tool, we count the successful agent tool calls (for example, 12 `grep` calls on a day), so we can tell whether Shoko is in use. The count holds no search text, patterns, file paths or results, and no information about which person or agent made a call beyond whether it was a signed-in person or an API key.
- **Agent access records.** Which agent identity or person connected, and API key metadata. We store keys only in hashed form.
- **Billing data.** If you pay, Stripe handles your card details and we store the customer and subscription identifiers.
- **Email.** Messages we send you, such as invitations and sign-in help, and the messages you send us.
- **Technical logs.** Request metadata, such as time, path and status, and errors. We do not log tokens, API keys, authorization headers or search queries. Google Cloud may also email error lines from these logs to an address of ours, as alerts.
- **Analytics.** Page views and errors from the pages of this site, and six milestone events from our servers, with no identifier of you or your account. See [Analytics](#analytics) below.

## What we do not collect

No advertising, and no third-party scripts. The analytics code is part of Shoko's own JavaScript, and the pages of this site load nothing from, and send nothing to, any host but stillshoko.com; their Content Security Policy enforces it. The public pages set no cookies. If you arrive with a `ref` or `utm_source` tag in the link, the page remembers it in your browser tab's session storage (not a cookie, not sent anywhere) so that the sign-up form can include it; closing the tab clears it.

## Cookies

Shoko's own pages set three cookies when you sign up and sign in, all strictly necessary and set only by its own site. When you sign in, one keeps you signed in. When you create an account with an email address and password, another holds a random value for 7 days so that the verification link, opened in the same browser, can sign you in; we store only a hash of it, and delete that when the address is verified. When you choose **Continue with Google**, a third holds a random value for the trip to Google and back; it lasts at most 5 minutes and is removed once you are signed in. There are no advertising or analytics cookies and so no cookie banner. Stripe may set its own cookies on its hosted payment pages.

## Analytics

We count visits, which sites and campaigns bring visitors, where the site breaks, and how many teams reach each step from sign-up to paying, so that we can improve the site and the product. PostHog (PostHog, Inc.) does this for us in its EU cloud, in Frankfurt, Germany; see the [subprocessors page](/subprocessors). Analytics can be switched off, and while it is, nothing in this section is sent. You can see when it is on: the pages then send requests to `stillshoko.com/ingest`.

These are the only analytics events, with everything each can contain:

- **Page views**, one for each page you open:
  - The page's address, without identifiers. A page of the dashboard or of sign-in is sent as its pattern, with a fixed title (for example `/app/libraries/[id]`, "Library"), never with the name of anything you made. A public page, such as pricing or the docs, is sent with its own path and title. Of the query, only `utm_*` tags and `ref` are kept, and nothing after `#`.
  - The `utm_*` tags of the link you arrived by, on that page and on the pages you open after it in the same tab.
  - The site whose link brought you, cut to its address with no path (for example `https://news.ycombinator.com/`), and, if it is a search engine, its name.
  - The page you opened before it in the same tab: its address, without identifiers as above, how long you stayed on it, and how far you scrolled down it and how much of its content you had seen, as the last and the furthest point.
  - What your browser says about itself: its user agent (the identification string every browser sends), its name and version, the operating system and its version, the device type and model (for example "iPhone"), whether the page is open inside another app's browser and which app, the language, the time zone and its offset, and the screen and window size.
  - Technical fields: a random id for the event, for the page view and for the one before it, so that the two page views can be put together; our project's key; the name, version, settings and internal counters of PostHog's code in the page; the time; and markers that tell PostHog to count the event without cookies and without a profile.
- **Errors** that a page did not handle: the error's type (a built-in one such as `TypeError`, otherwise `Error`), the words "(message not sent)" in place of its message, where in Shoko's own code it happened (file, line, column and function name), and its level (for example `error`). Nothing else of the error, and nothing that was on the page. An error comes with the page's address, the browser details and the technical fields listed above.
- **Milestones**, sent by our servers, not by your browser. There are no others than these six, each sent once for the milestone it records:
  - `signed_up`: an email address is verified at sign-up. It carries the `ref` or `utm_source` tag the sign-up link had, or `none`.
  - `library_added`: a library is added. It carries the type of source, for example GitHub.
  - `first_sync_succeeded`: an organization's first successful sync.
  - `agent_connected`: an organization's first agent connection, by an approval or by a first use of an API key.
  - `first_search`: an organization's first successful agent tool call.
  - `became_paying`: an organization starts a paid plan.

  A milestone carries nothing else: no user, email address, name, organization, library or source content. Each gets a random id of its own, so no two milestones can be linked to each other or to anyone.

**What is never sent.** A page whose address carries a code (from a verification, reset or invitation link, or from signing in or authorizing at another service), and the pages where you choose a password, send nothing at all. No event carries your email address, your name, an identifier of your account or organization, a library, source content or a search query.

**How it travels.** Your browser sends events only to stillshoko.com. Our server checks their size and forwards them to PostHog's EU servers with your IP address and user agent, and nothing else of your request: no cookie. Milestones go from our servers to PostHog and carry no address of yours.

**What PostHog keeps.** Nothing is stored on your device: no cookie, and nothing in local or session storage. To count visitors without that, PostHog computes a hash of your IP address and user agent, with our project, the site's name and a random value that it changes every day and deletes once that day's events are processed. The hash cannot be turned back into your address, and the same browser counts as a new visitor each day. Your IP address is then discarded: it is not stored with the events and no location is derived from it. PostHog keeps no profile of you, and no event is linked to your account. PostHog's terms let PostHog use its customers' data, aggregated or de-identified, to develop and train its own products and machine learning models unless the customer opts out in its settings; Shoko opts out before any data is sent to PostHog. See the [subprocessors page](/subprocessors).

**Turning it off.** If your browser sends Global Privacy Control or Do Not Track, the analytics code does not start, and the pages send no page views or errors. Milestones come from our servers and do not depend on your browser.

## Why we use it

To provide the service (contract), to keep it secure and prevent abuse (legitimate interest), to bill you (contract and legal obligation), to answer you (legitimate interest), and to measure and improve the site and the product with [analytics](#analytics) (legitimate interest). We do not sell personal data and we do not use your content to train models. Our embedding vendor, Voyage AI, does not train its models on your content either: Shoko has opted out of training on its Voyage account, and under Voyage's terms opted-out content is deleted after it is processed; see the [subprocessors page](/subprocessors).

## Who processes it

We use the subprocessors listed on the [subprocessors page](/subprocessors) for hosting, search, embeddings, the database, email, payments and analytics. We give {{noticeDays}} days' notice before adding one. If you sign in with Google, the sign-in happens on Google's own pages and Google tells us who you are at your request; it acts for itself there, not as our subprocessor. We send Google nothing about you, but Google does learn that you signed in to Shoko, and when, because your browser goes to Google to do it.

## Where it is processed

Hosting is on Google Cloud in us-central1, in the United States. Other subprocessors are listed with their regions. If you are outside the United States, your data is transferred there. Analytics events pass through our servers in the United States to PostHog's EU cloud in Frankfurt; PostHog, Inc. is a United States company, and its data processing agreement allows it to process them outside the EU, including in the United States, as its own subprocessor list shows. The agreement includes the EU standard contractual clauses, and in it PostHog states that it takes part in the EU-US Data Privacy Framework.

## How long we keep it

Source content and tokens are deleted when you delete the library, usually within minutes. Account data is kept while your account is open and deleted when you delete your account in Settings or ask us to close it (search indexes of organizations deleted with it go within minutes), except records we must keep by law, such as invoices. Database backups kept by our provider expire on their own schedule. PostHog keeps analytics events for 1 year on its free plan, the one our analytics is limited to, and may delete them after that; because no event is linked to your account, deleting your account does not delete them.

## Your rights

Depending on where you live, you may ask for access to, correction of, deletion of, or a copy of your personal data, object to some processing, or complain to your data protection authority. Email {{privacyContact}}. We will answer within a month.

## Security

See the [security page](/security). To report a vulnerability, email {{security}}.

## Children

Shoko is not for people under 16.

## Changes

We will post changes here with a new date and tell account owners by email for material changes.
