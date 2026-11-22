---
title: Billing
description: How Shoko charges: per GB of extracted text per month, by sync frequency, with a $5 minimum.
---

# Billing

## What you pay for

Per GB of extracted text per month, multiplied only by how often it syncs:

| Frequency       | Per GB per month |
| --------------- | ---------------- |
| Daily           | ${{rateDaily}}   |
| Hourly          | ${{rateHourly}}  |
| Every 5 minutes | ${{rateLive}}    |

- Free plan: {{freeMb}} MB and {{freeLibraries}} libraries with daily sync. No card.
- Paid plan: ${{minimum}} monthly minimum, no size limit, any frequency, any number of libraries.
- No seat fees. Searches are not metered, though fair-use rate limits apply.

The paid plan has no free part. The ${{minimum}} minimum includes what 1 GB at daily sync uses in 30 days; usage above that is billed at the rates above.

## What a GB is

1 GB is 1,000,000,000 bytes of extracted source text kept in a library: the text of pages, issues and files after Shoko extracts it. 1 MB is 1,000,000 bytes, so the free plan holds 100,000,000 bytes. It is not the size of files on disk, and not vectors or search chunks.

## How a month is measured

Shoko measures each library's size every 5 minutes, and each day counts that library's largest size that day. A day is that size in GB times the frequency's weight: 1 for daily, 1.6 for hourly, 2.4 for every 5 minutes. One such GB-day costs ${{rateDaily}} ÷ 30.

So 1 GB with daily sync costs ${{rateDaily}} for a 30-day month. Billing months follow the day you upgraded and run 28 to 31 days, so the same GB is $5.17 in a 31-day month, and the ${{minimum}} minimum applies in a short one. Adding or removing a library changes the bill only for the days affected.

You are billed monthly, after the month, by card. The invoice shows the minimum and the usage above it. **Billing** in the dashboard shows the month so far, by library, and the projected total.

## Spending limit

A paid organization has a monthly spending limit, $50 to start. The owner changes it in **Billing**. When the projected bill for the month would pass the limit, Shoko indexes what fits and stops, the same way the free plan stops at {{freeMb}} MB: new and changed content is not indexed, and everything already indexed stays searchable. Billing and every dashboard page say so. Raise the limit to index the rest.

## Upgrade, manage, cancel

- **Upgrade**: the owner presses **Upgrade** in Billing and enters a card on Stripe's page. The plan changes as soon as Stripe confirms.
- **Manage billing** opens Stripe's page for the card, billing details and invoices.
- **Cancel** there too. The paid plan runs to the end of the month already started, which is billed as usual. Then the free plan applies. Nothing is deleted: libraries keep what they have indexed and stay searchable. If the organization has more than {{freeMb}} MB or more than {{freeLibraries}} libraries, its libraries do not sync until it is back under the limits (only the {{freeLibraries}} oldest count). Delete libraries, or upgrade again.

Only the organization's owner can upgrade, change the limit or manage billing. Admins and members can see Billing.

## If a payment fails

Stripe retries the card and emails you. Libraries keep syncing for 7 days. After that they stop syncing until the payment goes through; search keeps working and nothing is deleted. Update the card in **Manage billing**.

## Taxes

Prices exclude taxes where taxes apply.

## Delete

You can delete a library at any time. To delete your account and its data, email [{{support}}](mailto:{{support}}).

Payments are handled by Stripe. Shoko does not store card numbers.

See also [pricing]({{web}}/pricing) and [sync and limits]({{web}}/docs/sync-and-limits).
