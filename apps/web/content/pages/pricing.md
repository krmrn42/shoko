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

- Free: {{freeMb}} MB and {{freeLibraries}} libraries, with daily sync. No card. The allowance is per person: it is shared by the free organizations you create (up to 3). Free indexing also shares a daily capacity across all free accounts; when a busy day uses it up, free syncs pause until 00:00 UTC.
- Paid: ${{minimum}} monthly minimum, which includes 1 GB at daily sync for 30 days. No free part beyond that. The minimum is charged when you upgrade and at the start of each month; usage above it is billed after the month.
- Each day counts each library's largest size that day; a month in the price is 30 days.
- Hourly libraries are billed as at least {{minHourlyMb}} MB and every-5-minutes libraries as at least {{minLiveMb}} MB.
- A monthly spending limit ($50 to start) stops new indexing, not search or deletions, when the projected bill reaches it. It can go up to $500 after the first monthly invoice is paid, and higher after three.
- Cancel any time: the paid plan runs to the end of the period, then the free plan applies and nothing is deleted. If a payment fails, libraries keep syncing for 7 days, then pause until it goes through. If the plan then ends unpaid, libraries over the free plan stop being searchable 14 days after the failed payment and are deleted after 30.
- Every library gets one full sync a day. Hourly and every-5-minutes libraries pick up changes in between; deletions that a source does not report (all but GitHub, in part) leave search within a day.
- No seat pricing. Searches are not metered; fair-use rate limits apply.
- 1 GB is 1,000,000,000 bytes of extracted source text kept in your libraries; 1 MB is 1,000,000 bytes.

Details: {{web}}/docs/billing.md
