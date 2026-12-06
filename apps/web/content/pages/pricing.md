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

- Free: {{freeMb}} MB and {{freeLibraries}} libraries, with daily sync. No card. The allowance is per person: it is shared by the free organizations you create (up to 3). Each person may index up to {{freeDailyMb}} MB of text and add up to {{freeAddsPerDay}} libraries a day (UTC); deleting a library, or the account, does not give either back. A person here is an email address, so accounts made with variants of one address (`you+tag@…`, or dots in a Gmail address) share these daily limits. Free indexing also shares a daily capacity across all free accounts: one person cannot use it up, but several people together can, and then free syncs pause until 00:00 UTC.
- Paid: ${{minimum}} monthly minimum, which includes 1 GB at daily sync for 30 days. No free part beyond that. The minimum is charged when you upgrade and at the start of each month; usage above it is billed after the month.
- Updates on the paid plan: each billing period an organization may update up to the larger of 1 GB and the most text it stored in that period, at no extra charge. Updates are changed documents and new text that replaces text deleted in the period; a first import does not count. Past the limit, changed documents keep their indexed version, searchable, until the period resets. Moved, renamed or re-added text is not searchable until then: its old path is removed and the new one waits.
- Each day counts each library's largest size that day; a month in the price is 30 days.
- Hourly libraries are billed as at least {{minHourlyMb}} MB and every-5-minutes libraries as at least {{minLiveMb}} MB.
- A monthly spending limit ($50 to start) stops new indexing, not search or deletions, when the projected bill reaches it. It can go up to $500 after the first monthly invoice that charged for usage is paid, and higher after three.
- Cancel any time: the paid plan runs to the end of the period, then the free plan applies and nothing is deleted. If a payment fails, libraries keep syncing for 7 days, then pause until it goes through. If the plan then ends unpaid, libraries over the free plan stop being searchable 14 days after the failed payment and are deleted after 30. Deleting a paid organization cancels its plan at once and puts the usage up to then on a final invoice.
- Every library gets one full sync a day. Hourly and every-5-minutes libraries pick up changes in between; deletions that a source does not report (all but GitHub, in part) leave search within a day, as long as the library's syncs succeed. A library whose sync failed, is paused or is blocked (plan limits, payment) keeps its last index, searchable, until it syncs again or you delete it.
- No seat pricing. Searches are not metered; fair-use rate limits apply.
- 1 GB is 1,000,000,000 bytes of extracted source text kept in your libraries; 1 MB is 1,000,000 bytes.

Details: {{web}}/docs/billing.md
