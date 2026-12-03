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

- Free plan: {{freeMb}} MB and {{freeLibraries}} libraries with daily sync. No card. The allowance is yours, not each organization's: it is shared by all the free organizations you create (up to 3).
- Paid plan: ${{minimum}} monthly minimum, no size limit, any frequency, any number of libraries.
- No seat fees. Searches are not metered, though fair-use rate limits apply.

The paid plan has no free part. The ${{minimum}} minimum includes what 1 GB at daily sync uses in 30 days; usage above that is billed at the rates above.

Hourly libraries are billed as at least {{minHourlyMb}} MB, and every-5-minutes libraries as at least {{minLiveMb}} MB, because each sync between the daily full syncs has a fixed cost whatever the size. Daily libraries are billed at their size.

## What a GB is

1 GB is 1,000,000,000 bytes of extracted source text kept in a library: the text of pages, issues and files after Shoko extracts it. 1 MB is 1,000,000 bytes, so the free plan holds 100,000,000 bytes. It is not the size of files on disk, and not vectors or search chunks.

## How a month is measured

Shoko measures each library's size every 5 minutes, and each day counts that library's largest size that day. A day is that size in GB times the frequency's weight: 1 for daily, 1.6 for hourly, 2.4 for every 5 minutes. One such GB-day costs ${{rateDaily}} ÷ 30.

So 1 GB with daily sync costs ${{rateDaily}} for a 30-day month. Billing months follow the day you upgraded and run 28 to 31 days, so the same GB is $5.17 in a 31-day month, and the ${{minimum}} minimum applies in a short one. The day you upgrade and the day the paid plan ends count only the hours the paid plan covered. Adding or removing a library changes the bill only for the days affected.

You pay by card. The ${{minimum}} minimum is charged when you upgrade and at the start of each month after that. Usage above what it includes is billed after the month, on the same invoice as the next month's minimum, so the minimum is never charged twice. To see the month so far, by library, and the projected total, open **Settings** in the dashboard (the row with your name at the bottom of the sidebar), then **Billing**.

## Spending limit

A paid organization has a monthly spending limit, $50 to start. It is a budget that warns you, not a cap: Shoko keeps indexing past it, and you pay for what is stored each day.

Content added late in a month is billed in full from the next one. A daily library that grows to 60 GB with 5 days left adds about $50 to this month's bill and about $300 to each 30 days after that, as long as it stays that size. To see it coming, **Settings**, **Billing** shows the projected bill for this month and what the next 30 days cost at today's size, and the owners get an email (below).

The owner changes the limit in **Settings**, **Billing**. A new paid organization can raise it to at most $50 until its first monthly invoice is paid, then to at most $500 until three are paid, then to any amount up to $100,000. Only invoices that charged for usage above what the minimum includes, paid in full, count: the payment at upgrade and a month that cost only the minimum do not. While a payment is failing the limit is at most $50, and after a paid plan ends because it was not paid, the count starts again. Once a month's usage reaches $500 ($50 before the first monthly invoice is paid), Stripe invoices it straight away instead of waiting for the end of the month.

Until a new paid organization's first monthly invoice is paid, and while a payment is failing, the limit does stop growth. Then syncs add only what keeps both this month's projected bill and 30 days at today's size within the limit, and send at most 10 GB of text a month to be indexed at a $50 limit (1 GB per $5), counted as indexing sends it: every part of a document with its title and path, changed documents included. A document with a very long path, or with many short pieces, counts several times its size. This works the same way as at the free plan's {{freeMb}} MB: deletions and changes that fit are still applied, the rest waits, and the library shows **Limit reached**. A library cannot be added with, or moved to, a more frequent sync while that would take either bill over the limit; hourly and every-5-minutes libraries count at least their smallest billed size even when empty. Everything indexed stays searchable. Billing says so. Delete or narrow a library to index the rest, or raise the limit if it is under $50. Once the first monthly invoice is paid, or the card is fixed, the next full sync (within a day, or at once with **Sync now**) adds what was left out.

Each owner of the organization gets an email, once a month, the first time the projected bill for the month, or for 30 days at today's size, reaches the limit, or the limit holds back new content. If the limit stops holding growth back during a month (the first monthly invoice is paid, or the card is fixed), owners get one more email that month when the bill reaches it, because the first one said growth stops. It gives the limit, the projected bill, what the next 30 days would cost if the indexed text stays at today's size, what happens now, and a link to **Settings**, **Billing**. It names no library.

## Upgrade, manage, cancel

- **Upgrade**: the owner presses **Upgrade** in **Settings**, **Billing** and enters a card on Stripe's page. The plan changes as soon as Stripe confirms.
- **Manage billing** opens Stripe's page for the card, billing details and invoices.
- **Cancel** there too. The paid plan runs to the end of the month already started. Its usage, up to the moment it ends, is billed after it; no new minimum is charged. Then the free plan applies. Nothing is deleted: libraries keep what they have indexed and stay searchable. Only the {{freeLibraries}} oldest libraries keep syncing, daily. While they hold more than {{freeMb}} MB, their syncs still apply deletions and changes that do not grow a document, but add nothing new. Delete libraries, or upgrade again.

Only the organization's owner can upgrade, change the limit or manage billing. Admins and members can see **Settings**, **Billing**.

## If a payment fails

Stripe retries the card and emails you. Libraries keep syncing for 7 days. After that they stop syncing until the payment goes through; search keeps working. Update the card in **Manage billing**.

If Stripe stops retrying and the paid plan ends because it was not paid, the owners get an email and the free plan applies. Libraries that fit in the free plan ({{freeMb}} MB and the {{freeLibraries}} oldest libraries) stay. The others:

- stop being searchable 14 days after the failed payment;
- are deleted 30 days after the failed payment.

Neither happens before the plan has ended, and nothing is deleted sooner than 7 days after the email. **Settings**, **Billing** shows both dates as soon as a payment fails. To keep everything, pay the unpaid invoice in **Manage billing** and upgrade again before then (upgrading is refused while an invoice from the last paid plan is unpaid); or delete libraries until the rest fits in the free plan, and the others become searchable again. A cancellation you make yourself is different: nothing is withheld or deleted (see [Upgrade, manage, cancel](#upgrade-manage-cancel)).

## Taxes

Prices exclude taxes where taxes apply.

## Delete

You can delete a library at any time. The owner deletes an organization in **Settings**, **Organization**, and you delete your account in **Settings**, **Account**; access ends at once and the indexes are gone within minutes. Deleting an organization on the paid plan (directly, or with your account) first cancels its paid plan with Stripe: usage up to that moment goes on a final invoice, and the minimum already paid for the month is not refunded. If Stripe cannot be reached, nothing is deleted; try again a few minutes later. See [Sync and limits](/docs/sync-and-limits#deleting-an-organization-or-your-account).

Payments are handled by Stripe. Shoko does not store card numbers.

See also [pricing]({{web}}/pricing) and [sync and limits]({{web}}/docs/sync-and-limits).
