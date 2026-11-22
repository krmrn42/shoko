import Link from "next/link";
import { LabeledSection, Notice, buttonClass } from "@shoko/ui";
import { pageMetadata } from "../_lib/metadata";
import { frequencies, pricing } from "../_lib/pricing";
import { siteConfig } from "../_lib/site";
import { Calculator } from "./calculator";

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
    a: "Size is measured through the day and each day counts its highest value, so you pay for what was stored on each day. Add and remove libraries whenever you like.",
  },
  {
    q: "What does a faster sync pick up?",
    a: "Every library gets one full sync a day. Hourly and every-5-minutes libraries also ask the source for what changed since the last sync, which brings in new and edited documents quickly. From GitHub, deleted files go at the next sync too. Other sources do not always report deletions, so a deleted page or issue can stay searchable for up to a day, until the daily full sync.",
  },
  {
    q: "What happens at the free limit?",
    a: `The free plan holds ${pricing.freeMegabytes} MB in ${pricing.freeLibraries} libraries with daily sync. When it is full, Shoko indexes what fits and stops; new and changed content is not indexed until there is room. What is already indexed stays searchable.`,
  },
  {
    q: "Are there seat fees?",
    a: "No. Add as many people and agents as you like. Searches are not metered. Fair-use rate limits apply so one runaway agent cannot slow everyone else.",
  },
  {
    q: "Can I cancel or delete my data?",
    a: "Yes. Deleting a library removes its index and the stored token. To delete everything, email support.",
  },
];

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-6xl px-6">
      <section className="pt-16 pb-14 md:pt-24">
        <h1 className="text-4xl font-semibold tracking-tight text-balance md:text-6xl">
          Per GB. Nothing else.
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted">
          You pay for the text you keep, by how often it syncs. No seats. Searches are not metered.
        </p>
      </section>

      <LabeledSection label="Rates" id="rates">
        <dl className="grid border border-line sm:grid-cols-3">
          {frequencies.map((f) => (
            <div
              key={f.id}
              className="border-b border-line p-6 last:border-b-0 sm:border-r sm:border-b-0 sm:last:border-r-0"
            >
              <dt className="font-mono text-xs tracking-wider text-muted uppercase">{f.every}</dt>
              <dd className="mt-4 text-5xl font-semibold tracking-tight">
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
        {siteConfig.billingAvailable ? null : (
          <Notice className="mt-6 max-w-2xl" title="Paid plans cannot be purchased yet.">
            Checkout is not available. Everyone is on the free plan for now. These are the prices
            that will apply when it opens.
          </Notice>
        )}
      </LabeledSection>

      <LabeledSection label="Free" id="free">
        <p className="max-w-2xl text-lg">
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
        <p className="max-w-2xl">
          1 GB is one billion bytes of extracted text kept in your libraries. A typical page of
          documentation is a few kilobytes, so a gigabyte is a lot of pages.
        </p>
      </LabeledSection>

      <LabeledSection label="Estimate" id="estimate">
        <div className="max-w-2xl">
          <Calculator />
        </div>
      </LabeledSection>

      <LabeledSection label="Questions" id="faq">
        <dl className="max-w-2xl space-y-8">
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
