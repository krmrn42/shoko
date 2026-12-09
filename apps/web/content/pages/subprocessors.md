---
title: Subprocessors
description: The companies that process data on Shoko's behalf, what for, and where.
---

# Subprocessors

Last updated {{lastUpdated}}. These companies process data for Shoko. We give {{noticeDays}} days' notice before adding or replacing one, by email to account owners.

| Subprocessor                                                         | Purpose                                                                    | Data                                                                                                                                                                                               | Processing location                                                                                                                                                                                                          |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Cloud (Cloud Run, Secret Manager, Cloud Tasks, Cloud Logging) | Hosting of the web, MCP and sync services; queued sync work; secrets; logs | All data in transit and in memory while processing; the encryption key for source tokens; request metadata and error logs (no tokens, keys or search queries)                                      | United States (us-central1)                                                                                                                                                                                                  |
| turbopuffer                                                          | Search index                                                               | Text chunks of your source content, their paths and titles, and vectors                                                                                                                            | United States (gcp-us-central1)                                                                                                                                                                                              |
| Voyage AI                                                            | Embeddings: turning text and search queries into vectors                   | Text chunks of your source content and your semantic and hybrid search queries                                                                                                                     | Voyage's terms say data may be transferred to and processed in the United States; they name no region and no subprocessors. Shoko has opted out of model training; opted-out content is deleted after processing (see below) |
| Neon                                                                 | Database                                                                   | Account data, organization, library settings, document manifest (path, hash, size), usage, encrypted source tokens                                                                                 | United States (AWS us-east-2)                                                                                                                                                                                                |
| Resend                                                               | Transactional email                                                        | Recipient email addresses, names and message content (verification, password, invitation, account-notice and billing emails)                                                                       | Resend's data processing agreement says its primary processing operations take place in the United States; it publishes no region commitment beyond that, and lists its own subprocessors                                    |
| Stripe                                                               | Payments and billing                                                       | The organization's name and id and the email address of the person who upgrades; the payment and billing details entered on Stripe's page (not stored by Shoko); the subscription and usage totals | Stripe's own regions; see Stripe's privacy policy                                                                                                                                                                            |

Your source content is stored only in the search index. The database holds the manifest and metadata, not document text.

The services you connect as sources (GitHub, Confluence, Jira, Notion, Linear) are not our subprocessors: you direct Shoko to read them, with your credentials, and they are governed by your agreement with them.

Shoko has no analytics or advertising vendors. The public site makes no requests to third parties.

## Training and retention by vendors

- **Voyage AI.** Voyage does not train its models on the text Shoko sends for embedding, because Shoko has opted out of training on its Voyage account. Voyage's terms say that content from an opted-out account is deleted immediately after it is processed.
- **Resend.** Its data processing agreement says it deletes customer data within 90 days of account termination and does not address model training. Its subprocessor list includes AI providers.
- **turbopuffer, Neon, Google Cloud.** See their own terms, linked below where available.

If a vendor changes its own subprocessors, its list applies: see [turbopuffer's subprocessors](https://turbopuffer.com/docs/security/subprocessors).
