---
title: Subprocessors
description: The companies that process data on Shoko's behalf, what for, and where.
---

# Subprocessors

Last updated {{lastUpdated}}. These companies process data for Shoko. We give {{noticeDays}} days' notice before adding or replacing one, by email to account owners.

| Subprocessor | Purpose                                                  | Data                                                                                                               | Region                            |
| ------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| Google Cloud | Hosting of the web, MCP and sync services; secrets       | All data in transit and in memory while processing; encryption key for source tokens                               | United States (us-central1)       |
| turbopuffer  | Search index                                             | Text chunks of your source content, their paths, and vectors                                                       | United States (gcp-us-central1)   |
| Voyage AI    | Embeddings: turning text and search queries into vectors | Text chunks of your source content and search queries                                                              | Not yet confirmed. See note below |
| Neon         | Database                                                 | Account data, organization, library settings, document manifest (path, hash, size), usage, encrypted source tokens | United States (AWS us-east-2)     |
| Resend       | Transactional email                                      | Email addresses and message content                                                                                | Not yet confirmed. See note below |
| Stripe       | Payments                                                 | Billing contact and payment details, subscription                                                                  | Stripe's own regions              |

Your source content is stored only in the search index. The database holds the manifest and metadata, not document text.

Shoko has no analytics or advertising vendors. The public site makes no requests to third parties.

Note for the owner: the region of Voyage AI and Resend processing, and each vendor's current terms on data retention and use for training, must be confirmed and written here before launch. [TODO owner]

If a vendor changes its own subprocessors, its list applies: see [turbopuffer's subprocessors](https://turbopuffer.com/docs/security/subprocessors).
