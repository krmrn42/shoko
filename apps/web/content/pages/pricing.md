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

- Every library gets one full sync a day. Hourly and every-5-minutes libraries pick up changes in between; deletions that a source does not report (all but GitHub, in part) leave search within a day.
- Free: {{freeMb}} MB and {{freeLibraries}} libraries, with daily sync.
- Paid plans have a ${{minimum}} monthly minimum.
- No seat pricing. Searches are not metered; fair-use rate limits apply.
- 1 GB is one billion bytes of extracted source text kept in your libraries.

Details: {{web}}/docs/billing.md
