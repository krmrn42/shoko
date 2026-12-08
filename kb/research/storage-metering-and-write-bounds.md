# How vendors meter storage over time, and bound writes (input to #350)

Date read: 2026-12-06. Part of #350. Asked by the owner in issuecomment-7466381062 ("Research how usage is calculated by hyperscalers in similar cases"); the case it answers is the reviewer's in PR #417, issuecomment-7465754839. This file decides nothing.

Evidence tags: **[Q]** quoted from the vendor page named; **[I]** inferred by the researcher; **[N]** not found or not verified.

## Answer in three lines

1. Every vendor checked bills stored data as a time integral, sampled hourly or finer, shown as GB-months (the integral divided by the period length). None bills on a one-day peak. Shoko's meter today (a library's highest stored size per UTC day) is coarser than all of them.
2. Writes are priced or capped on their own, per byte or per request, or by a fixed per-plan count. No vendor checked derives a write allowance from stored size, from any measure of it. [N] for the vendors not checked.
3. The owner's pool (P drawn per second) is the same integral as the vendors', held as a remainder rather than as a monthly average. No vendor checked gives a paid storage allowance as a pool of GB-time. Allowances are fixed per-plan counts or a cap on size at a moment.

## 1. How storage over time is metered

| Vendor | Granularity | Mid-period change | Allowance: pool or cap |
|---|---|---|---|
| AWS S3 | GB-hours aggregated, divided by hours in the month. Usage reports list storage as "Daily" granularity, requests "Hourly" | Counted only for the hours held | No included storage pool found on the pages read [N] |
| Google Cloud Storage | Rates quoted per "gibibyte hour"; "prorated to the sub-second for each object" | Prorated per object to the sub-second | No allowance read except an "Always Free" label not opened [N] |
| Azure Blob | "average daily amount of data stored" over the month | Averaged: 10 GB for half the month is billed as 5 GB | No allowance read [N] |
| Neon (Postgres storage) | "metered hourly and summed over the month"; 744-hour fixed month in the API | Summed hour by hour | Free plan: cap on size at a moment (1 GB per project; writes that grow storage fail at the cap). Paid: no included storage |
| Pinecone | "billed monthly per gigabyte (GB) of index size" | Proration not documented on the page read [N] | Starter: fixed monthly counts of read and write units (below), not a storage pool |
| turbopuffer | Billed on "logical bytes"; hourly or prorated metering not stated on the pages read [N] | [N] | Monthly minimum: "Unused amounts don't roll over to the next month." |
| Elastic Cloud Serverless | "charged per GB of stored data at rest"; ingest compute is VCU-hours | Storage proration not stated [N] | No free ingest or storage allowance listed; free quotas exist only for add-ons |

Quotes (all read 2026-12-06):

- S3: "A GB-Month is derived by taking the total number of GB-hours, aggregating these over the course of a month, and then dividing by the number of hours in that month." https://docs.aws.amazon.com/AmazonS3/latest/userguide/aws-usage-report-understand.html. The S3 FAQ example converts "5,257,039,970,304 Byte-Hours x (1 GB / 1,073,741,824 bytes) x (1 month / 744 hours) = 6.581 GB-Month" (https://aws.amazon.com/s3/faqs/). S3 Files, a newer product, says "Pricing is quoted monthly and prorated by the hour" (https://aws.amazon.com/s3/pricing/).
- GCS: "Data storage charges are prorated to the sub-second for each object"; the price table lists "$0.000027397 / 1 gibibyte hour" for Standard in the region read. https://cloud.google.com/storage/pricing.
- Azure: "Storage capacity for Blob Storage is billed in units of the average daily amount of data stored, in gigabytes (GB), over a monthly period. For example, if you consistently used 10 GB of storage for the first half of the month, and none for the second half of the month, you would be billed for your average usage of 5 GB of storage." https://learn.microsoft.com/en-us/azure/storage/common/storage-plan-manage-costs (page dated 2026-11-17).
- Neon: "Storage is your data size, billed on actual usage in GB-months, measured hourly." and "Storage usage is metered hourly and summed over the month." https://neon.com/docs/introduction/usage-metrics. Usage calculations: storage is "byte-hours (bytes stored multiplied by hours held)", "fixed 744-hour billing month", and an average is "byte-hours divided by hours_in_period" (summarised by the fetch tool, not a verbatim quote): https://neon.com/docs/introduction/usage-calculations.
- Pinecone: "Storage is billed monthly per gigabyte (GB) of index size." https://docs.pinecone.io/guides/manage-cost/understanding-cost.
- turbopuffer: "Logical bytes are what you control and ingest into turbopuffer." https://turbopuffer.com/pricing.
- Elastic: "You are charged per GB of stored data at rest." https://www.elastic.co/guide/en/serverless/current/elasticsearch-billing.html (summarised by the fetch tool).

Pattern **[I]**: the billing measure is always a time integral over the period. It is shown to the customer as an average (GB-month), so the customer sees one number comparable to the plan size. The divisor is the period length, fixed (Neon, S3 FAQ: 744 hours) or actual days (Azure's guidance divides by days in the month).

## 2. Writes, ingest and re-indexing tied to storage

| Vendor | How writes are priced or bounded | Allowance derived from stored size? |
|---|---|---|
| Pinecone | "An upsert request uses 1 WU for each 1 KB of the request, with a minimum of 5 WUs per request. When an upsert modifies an existing record, the request also uses 1 WU for each 1 KB of the existing record." Monthly write-unit limits per org: Starter 2,000,000, Builder 5,000,000, Standard and Enterprise unlimited (https://docs.pinecone.io/reference/api/database-limits/rate-limits). Builder: "additional usage beyond Builder limits is blocked rather than billed." | No. Fixed per plan. The page's monthly-usage section does not mention storage |
| turbopuffer | "Every write is billed at least 10 KB"; batch discount "reaches 50% at approximately 3.2 MB", computed once per batch. Writes are priced per GB written, separately from storage | No |
| AWS S3 | PUT, COPY, POST and LIST requests are billed per request (usage type `Requests-Tier1`), plus per-GB overwrite and early-delete usage types for colder classes | No |
| Azure Blob | Per transaction; "the price of 10,000 operations" for most operation types | No |
| Elastic Serverless | Ingest VCUs, "based on ingestion rate and amount of data ingested at any given time"; "Ingest VCU billing scales to zero during periods with no ingest activity" | No allowance listed |
| Neon | Free plan: operations that grow storage fail at the cap | Cap on size at a moment, not writes |

Not found: any vendor in the set that grants a write or re-index allowance as a multiple of stored size, whether peak, average or integrated [N]. Not checked: Algolia, Voyage or OpenAI embedding quotas, Cloudflare Vectorize, Weaviate, Qdrant [N].

**[I]** Where a vendor bounds writes, it does so with a price per byte written (turbopuffer, Pinecone paid, S3, Azure) or a fixed per-plan count with a hard stop (Pinecone Starter and Builder). The first is how Shoko's real cost behaves (embedding per byte). The second is the closest to a bound that does not depend on stored size at all.

## 3. Abuse patterns and how vendors close them

- **Short-lived data bought cheap.** Colder classes carry a minimum storage duration and a prorated charge for the remainder when data is deleted or overwritten early. S3: "For objects that are in S3 Standard-IA or S3 One Zone-IA storage, when they are deleted, overwritten, or transitioned to a different storage class before 30 days, there is a prorated charge per gigabyte for the remaining days" (90 days Glacier Instant and Flexible, 180 Deep Archive; same S3 usage-report page). GCS: Nearline 30, Coldline 90, Archive 365 days, Standard and Rapid "None"; "you are charged as if the object was stored for the minimum duration" (https://cloud.google.com/storage/pricing). Azure: "Any blob that is moved to the Cool tier is subject to a Cool tier early deletion period of 30 days ... deleting an archived blob after 120 days will lead to this object being charged for 180 days" (https://azure.microsoft.com/en-us/pricing/details/storage/blobs/). The standard tier of each has no minimum, so a short spike there is priced at its true integral and no more.
- **Overwrites as cost.** Azure's cost guide warns that tools using Copy Blob "will overwrite the blob" and that blobs are "subject to an early deletion penalty if they're deleted, overwritten, or moved". S3 has separate `OverwriteBytes-*` usage types. Pinecone counts the old record's size on every update, so a rewrite costs the new and the old bytes.
- **Hard stops instead of overage.** Pinecone Builder: "blocked rather than billed". Neon Free: operations "fail" at the cap. turbopuffer: unused minimums do not roll over. This is the nearest vendor analogue to D33's "no overage".
- **Month-end and renewal boundary.** Not found: no vendor page read describes this attack or its closure [N]. Observed instead: Neon says "Compute (CU-hours) and network transfer reset each monthly billing period"; Pinecone's egress allowance "resets at the start of each billing period". Neither says what happens to data held across the reset.

## 4. Implications for Shoko (trade-offs, no decision)

What each option measures. Let s(t) be text stored, T the period in seconds, cap the plan size (1 GB at D33's Team plan).

- **Owner's model.** P = cap x T. Each second draws s(t) (or min(cap, s(t)), see below). Remainder R(t) = P - integral of s. A 1 GB plan in a 31-day month: P = 2,678,400 GB-seconds.
- **S option.** S(t) = (GB-time billed so far) / T = integral of s up to t, divided by the full period length.

They hold the same integral: S(t) = cap x (1 - R(t)/P) when the draw is s(t) uncapped. They differ in form (a remainder to spend versus an average to bound by) and in what the updates bound is made of.

Which is closer to industry practice. The measure (a time integral at hourly or finer granularity, reported over the period length) is what all vendors in section 1 do, so both options share it. The S form is how vendors present it: GB-hours divided by period hours (S3's GB-Month). The pool-with-remainder form was not found as a paid storage allowance at any vendor [N]; what vendors do give is fixed per-period counts that reset (Pinecone WU, Neon CU-hours). **[I]** So the S form is closer for the measure; for the allowance, a fixed per-plan updates count is closer than either, but would not scale with stored size.

Behaviour against the reviewer's case (3 GB on day 1, then 5 MB, 30-day period; arithmetic by the researcher):

- Integral: 3 GB-days, plus about 0.005 GB x 29 days. S at period end is about 0.105 GB. The day-1 peak that today sets the bound (3 GB) no longer does. Under the pool: R falls by 3 GB-days of 30 on a 1 GB plan, 10% of P, and then barely moves.
- S early in the period is near zero (day 1 at 3 GB gives 0.1 GB), so a floor is needed for the bound to allow any first import. #417 already uses max(1 GB, S). If S is divided by elapsed time instead of T, day 1 returns the peak and the spike works again. **[I]**
- Owner's wording is ambiguous: "we can charge min(1GB, actual) every second" caps the draw at the plan size, but the example draws 3 GB x seconds and subtracts it from P. Capped draw means a 5 GB library on a 1 GB plan draws only 1 GB and never overdraws P faster than the plan allows; uncapped draw makes storing more than the plan burn the pool early. The researcher cannot tell which is intended.
- Does the pool bound updates? Neither option yet says. A pool of storage time bounds storage use, not re-embedding. An updates bound still needs a rule that maps the pool or S to bytes (the reviewer's "stated multiple of what is billed"), or a separate updates count per plan as Pinecone and turbopuffer do. Both options give a bound that cannot be raised by a short spike beyond that spike's integral. A multiple k of S: a day-long 3 GB spike buys k x 0.1 GB over the period. **[I]**
- Boundary (renewal) effect: the pool resets with P at renewal; S resets with the integral. Neither vendor source says how to treat a spike held across the boundary. If the integral is cut at the instant of renewal (not at a UTC day), the #417 day-row double count disappears under either option. **[I]**
- Implementation cost: the pool needs s(t) as a stepwise function with every change time recorded (exact integral), or hourly samples as Neon does. Shoko's meter today records one highest-size value per library per UTC day (`packages/billing/src/pricing.ts` header comment). The S option can also use the existing GB-days as its numerator, which makes S equal to billed units / days. The pool can too, at a day's resolution (1 GB-day = 86,400 GB-seconds), with the day-granularity error that implies.

## Not found or not verified

- Proration of storage for Pinecone, turbopuffer and Elastic Serverless. Their pages read do not say.
- Any vendor allowance as a pool of GB-time; any write allowance derived from stored size. Absence in the six pages read is not proof of absence elsewhere.
- Vendor treatment of the renewal boundary.
- GCS and S3 free-tier sizes (not opened). Algolia (not checked).
- The Neon usage-calculations, Elastic billing and S3 FAQ results come from the fetch tool's summary, not a full verbatim read; the S3 usage-report, GCS, Azure, Pinecone and turbopuffer quotes were read as text.
- Cost: no recurring cost arises from this research.
