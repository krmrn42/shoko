---
title: Pricing
description: Per GB of extracted text per month, by sync frequency. No seats.
---

# Pricing

{{billingNote}}

Per GB of extracted text per month:

| Sync frequency  | Price per GB per month |
| --------------- | ---------------------- |
| Daily           | ${{rateDaily}}         |
| Hourly          | ${{rateHourly}}        |
| Every 5 minutes | ${{rateLive}}          |

- Free: {{freeMb}} MB and {{freeLibraries}} libraries, with daily sync. No card.
- Paid: ${{minimum}} monthly minimum, which includes 1 GB at daily sync for 30 days. No free part beyond that. Billed monthly, after the month.
- Each day counts each library's largest size that day; a month in the price is 30 days.
- A monthly spending limit ($50 to start) stops new indexing, not search, when the projected bill reaches it.
- Every library gets one full sync a day. Hourly and every-5-minutes libraries pick up changes in between; deletions that a source does not report (all but GitHub, in part) leave search within a day.
- No seat pricing. Searches are not metered; fair-use rate limits apply.
- 1 GB is 1,000,000,000 bytes of extracted source text kept in your libraries; 1 MB is 1,000,000 bytes.

Details: {{web}}/docs/billing.md
