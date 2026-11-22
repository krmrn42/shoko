---
title: Billing
description: How Shoko charges: per GB of extracted text per month, by sync frequency.
---

# Billing

{{billingNote}}

## What you pay for

Per GB of extracted text per month, multiplied only by how often it syncs:

| Frequency       | Per GB per month |
| --------------- | ---------------- |
| Daily           | ${{rateDaily}}   |
| Hourly          | ${{rateHourly}}  |
| Every 5 minutes | ${{rateLive}}    |

- {{freeMb}} MB and {{freeLibraries}} libraries are free with daily sync.
- Paid plans have a ${{minimum}} monthly minimum.
- No seat fees. Searches are not metered, though fair-use rate limits apply.

## What a GB is

1 GB is one billion bytes of extracted source text kept in a library: the text of pages, issues and files after Shoko extracts it. It is not the size of files on disk, and not vectors or search chunks.

## How a month is measured

Stored size is measured once a day and you pay for what was stored on each day, so adding or removing libraries mid-month changes the bill only for the days affected.

## Cancel and delete

You can disconnect a source or delete a library at any time. To delete your account and its data, email [{{support}}](mailto:{{support}}).

Payments are handled by Stripe. Shoko does not store card numbers.

See also [pricing]({{web}}/pricing).
