import Link from "next/link";
import { LabeledSection, Notice, buttonClass } from "@shoko/ui";
import { pageMetadata } from "../_lib/metadata";
import { frequencies, monthlyPrice, pricing } from "../_lib/pricing";
import { billingAvailable } from "../_lib/site";
import { Calculator } from "./calculator";

// Whether paid plans can be bought follows the running deployment's Stripe configuration.
export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "Pricing",
  description: `Per GB of extracted text per month: $${frequencies[0].rate} daily, $${frequencies[1].rate} hourly, $${frequencies[2].rate} every five minutes. ${pricing.freeMegabytes} MB free. No seats.`,
  path: "/pricing",
  markdownPath: "/pricing.md",
});

const faqs: { q: string; a: string }[] = [
  {
    q: "What counts toward the size?",
    a: "The text Shoko extracts from your source and keeps in a library: pages, issue bodies and comments, and code files. Not vectors, not file sizes on disk. Binary files, lockfiles, vendored, generated and minified files are skipped, and so are files over 1 MB of text. The dashboard shows the size of each library.",
  },
  {
    q: "How is a month billed?",
    a: `The $${pricing.minimumMonthly} minimum is charged when you upgrade and at the start of each month; usage above it is billed after the month. Size is measured through the day and each day counts each library's highest value, so you pay for what was stored on each day. A month in the price is ${pricing.daysPerMonth} days: 1 GB with daily sync is $${frequencies[0].rate} for 30 days, a little more in a 31-day month. Add and remove libraries whenever you like.`,
  },
  {
    q: "Is any of it free on the paid plan?",
    a: `No. The free ${pricing.freeMegabytes} MB is the free plan. On the paid plan the $${pricing.minimumMonthly} monthly minimum includes what 1 GB at daily sync uses in 30 days, and usage above that is billed at the rates above.`,
  },
  {
    q: "Is there a spending limit?",
    a: `Yes, a monthly one you set in Settings, Billing ($50 to start). It is a budget, not a cap: Shoko keeps indexing past it and bills what is stored each day. Each owner gets an email when the projected bill for the month, or for 30 days at today's size, reaches it. Content added late in a month is billed in full from the next one: a daily library that grows to 60 GB with 5 days left costs about $${monthlyPrice(60, "daily").total} for the next 30 days. Until a new organization's first monthly invoice that charges for usage is paid, and while a payment is failing, the limit (at most $50) is a cap instead: new or changed content, a new library or a faster sync that would take the bill over it is refused, and so is indexing more than 10 GB of text in a month at $50 (1 GB per $5 of limit).`,
  },
  {
    q: "Is there a smallest size for fast syncs?",
    a: `Yes. Hourly libraries are billed as at least ${pricing.minHourlyMegabytes} MB and every-5-minutes libraries as at least ${pricing.minLiveMegabytes} MB, because each sync between the daily full syncs costs the same whatever the size. Daily libraries are billed at their size.`,
  },
  {
    q: "What does a faster sync pick up?",
    a: "Every library gets one full sync a day. Hourly and every-5-minutes libraries also ask the source for what changed since the last sync, which brings in new and edited documents quickly. From GitHub, deleted files go at the next sync too. Other sources do not always report deletions, so a deleted page or issue can stay searchable for up to a day, until the daily full sync.",
  },
  {
    q: "What happens at the free limit?",
    a: `The free plan holds ${pricing.freeMegabytes} MB in ${pricing.freeLibraries} libraries with daily sync, shared by the free organizations you create (up to 3). When it is full, syncs keep applying deletions and changes that fit, and new content waits for room. What is indexed stays searchable. Each person may index up to ${pricing.freeDailyIndexMegabytes} MB of text and add up to ${pricing.freeLibraryAddsPerDay} libraries a day; deleting a library does not give either back. Free indexing also shares a daily capacity across all free accounts that no one person can use up; if many people use it on the same day, free syncs pause until midnight UTC.`,
  },
  {
    q: "Are there seat fees?",
    a: "No. Add as many people and agents as you like. Searches are not metered. Fair-use rate limits apply so one runaway agent cannot slow everyone else.",
  },
  {
    q: "Can I cancel or delete my data?",
    a: `Yes. Cancelling keeps the paid plan to the end of the period, then the free plan applies; nothing is deleted, only the ${pricing.freeLibraries} oldest libraries keep syncing, and nothing new is added above ${pricing.freeMegabytes} MB. If a payment fails, libraries keep syncing for 7 days, then pause until it goes through. Deleting a library removes its index and the stored token within minutes; deleting your organization or account in Settings does the same for everything.`,
  },
];

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-page px-6">
      <section className="pt-16 pb-12 md:pt-24">
        <h1 className="text-display font-semibold text-balance">Per GB. Nothing else.</h1>
        <p className="mt-6 max-w-text text-lg text-muted">
          You pay for the text you keep, by how often it syncs. No seats. Searches are not metered.
        </p>
      </section>

      <LabeledSection label="Rates" id="rates">
        <dl className="grid border-y border-rule sm:grid-cols-3">
          {frequencies.map((f) => (
            <div
              key={f.id}
              className="border-b border-rule py-6 last:border-b-0 sm:border-r sm:border-b-0 sm:px-6 sm:first:pl-0 sm:last:border-r-0"
            >
              <dt className="font-mono text-xs tracking-wider text-muted uppercase">{f.every}</dt>
              <dd className="mt-4 text-3xl font-semibold tracking-tight">
                ${f.rate}
                <span className="ml-2 text-base font-normal tracking-normal text-muted">
                  per GB per month
                </span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-muted">
          Paid plans have a ${pricing.minimumMonthly} monthly minimum.
        </p>
        {billingAvailable() ? null : (
          <Notice className="mt-6 max-w-text" title="Paid plans cannot be purchased yet.">
            Checkout is not available. Everyone is on the free plan for now. These are the prices
            that will apply when it opens.
          </Notice>
        )}
      </LabeledSection>

      <LabeledSection label="Free" id="free">
        <p className="max-w-text text-lg">
          {pricing.freeMegabytes} MB and {pricing.freeLibraries} libraries, with daily sync. No
          card.
        </p>
        <div className="mt-6">
          <Link href="/sign-up" className={buttonClass("primary")}>
            Start free
          </Link>
        </div>
      </LabeledSection>

      <LabeledSection label="What a GB is" id="gb">
        <p className="max-w-text">
          1 GB is one billion bytes of extracted text kept in your libraries. A typical page of
          documentation is a few kilobytes, so a gigabyte is a lot of pages.
        </p>
      </LabeledSection>

      <LabeledSection label="Estimate" id="estimate">
        <div className="max-w-text">
          <Calculator />
        </div>
      </LabeledSection>

      <LabeledSection label="Questions" id="faq">
        <dl className="max-w-text space-y-8">
          {faqs.map((f) => (
            <div key={f.q}>
              <dt className="font-semibold">{f.q}</dt>
              <dd className="mt-2 text-muted">{f.a}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-8 text-sm">
          More in{" "}
          <Link href="/docs/billing" className="underline">
            Billing
          </Link>{" "}
          and{" "}
          <Link href="/docs/sync-and-limits" className="underline">
            Sync and limits
          </Link>
          .
        </p>
      </LabeledSection>
    </div>
  );
}
