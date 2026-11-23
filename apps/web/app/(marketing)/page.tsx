import Link from "next/link";
import { LabeledSection, Pre, buttonClass } from "@shoko/ui";
import { frequencies, pricing } from "./_lib/pricing";
import { siteConfig, webUrl } from "./_lib/site";

const steps = [
  {
    title: "Add a library",
    body: "Connect GitHub, Confluence, Jira, Notion or Linear. Pick what to include.",
  },
  {
    title: "Send your agent the link",
    body: "It reads the instructions and sets itself up.",
  },
  {
    title: "Choose who reads what",
    body: "Per agent, per group, per library.",
  },
];

const sources: { name: string; how: string; href: string }[] = [
  {
    name: "GitHub, public",
    how: "A repository URL. Nothing to authorize.",
    href: "/docs/sources/github",
  },
  {
    name: "GitHub, private",
    how: "Install the Shoko GitHub App. No token.",
    href: "/docs/sources/github",
  },
  { name: "Linear", how: "A personal API key.", href: "/docs/sources/linear" },
  { name: "Notion", how: "An internal integration secret.", href: "/docs/sources/notion" },
  { name: "Jira", how: "An Atlassian API token.", href: "/docs/sources/jira" },
  { name: "Confluence", how: "An Atlassian API token.", href: "/docs/sources/confluence" },
];

const transcript = `> grep  pattern="retry_budget"  glob="src/**"
2 matching lines in 1 document:
<document-text id="b7Rt0wYe">
handbook:src/http/client.ts:4:  const retry_budget = 3;
handbook:src/http/client.ts:6:  if (res.status >= 500 && attempts < retry_budget) {
</document-text id="b7Rt0wYe">

> search  library=handbook  query="rollback approval"  mode=keyword  limit=1
<document-text id="T3vJx9pD">
1. handbook:docs/runbooks/rollback.md:1-10
   https://github.com/acme/handbook/blob/main/docs/runbooks/rollback.md
   5: 1. Open the release workflow and pick the previous tag.
   6: 2. Run it with \`rollback: true\`. This skips the approval step.
   7: 3. Watch the error rate for ten minutes.
   8: 4. Post in #incidents with the tag you rolled back from and to.
</document-text id="T3vJx9pD">

> read  library=handbook  path="docs/runbooks/rollback.md"  end_line=3
<document-text id="wE8sL1kZ">
handbook:docs/runbooks/rollback.md (lines 1-3 of 10)
https://github.com/acme/handbook/blob/main/docs/runbooks/rollback.md

1\t# Rolling back a deploy
2\t
3\tRoll back when error rates rise after a release.
</document-text id="wE8sL1kZ">`;

export default function HomePage() {
  const prompt = `Set up the Shoko MCP server for me by following ${webUrl()}/connect.md`;
  return (
    <div className="mx-auto max-w-6xl px-6">
      <section className="pt-20 pb-20 md:pt-32 md:pb-28">
        <h1 className="max-w-4xl text-balance text-5xl leading-[1.04] font-semibold tracking-[-0.03em] md:text-7xl">
          {siteConfig.tagline}
        </h1>
        <p className="mt-8 max-w-2xl font-mono text-base text-muted md:text-lg">
          {siteConfig.subhead}
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-4">
          <Link href="/sign-up" className={buttonClass("primary")}>
            Start free
          </Link>
          <Link href="/docs/quickstart" className="text-sm underline">
            Read the quickstart
          </Link>
        </div>
      </section>

      <LabeledSection label="How it works" id="how">
        <ol className="grid gap-10 md:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.title}>
              <p className="mb-3 font-mono text-sm text-muted">0{i + 1}</p>
              <h3 className="mb-2 text-lg font-semibold">{s.title}</h3>
              <p className="text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-10 max-w-3xl">
          <p className="mb-2 font-mono text-xs text-muted">Paste this to your agent</p>
          <p className="border border-line px-4 py-3 font-mono text-sm break-words select-all">
            {prompt}
          </p>
        </div>
      </LabeledSection>

      <LabeledSection label="What the agent can do" id="tools">
        <p className="mb-6 max-w-2xl">
          Five tools, all read-only: <code className="font-mono text-sm">list_libraries</code>,{" "}
          <code className="font-mono text-sm">glob</code>,{" "}
          <code className="font-mono text-sm">grep</code>,{" "}
          <code className="font-mono text-sm">search</code> and{" "}
          <code className="font-mono text-sm">read</code>. Search is keyword, semantic or both.
        </p>
        <Pre label="Example session. Names and results are illustrative.">{transcript}</Pre>
        <p className="mt-4 text-sm">
          <Link href="/docs/tools" className="underline">
            Tools reference
          </Link>
        </p>
      </LabeledSection>

      <LabeledSection label="Sources" id="sources">
        <ul className="border-b border-line">
          {sources.map((s) => (
            <li
              key={s.name}
              className="flex flex-wrap items-baseline justify-between gap-x-6 border-t border-line py-3 first:border-t-0"
            >
              <Link href={s.href} className="font-medium underline">
                {s.name}
              </Link>
              <span className="text-muted">{s.how}</span>
            </li>
          ))}
        </ul>
      </LabeledSection>

      <LabeledSection label="Access" id="access">
        <p className="max-w-2xl text-lg">
          Access is read-only and granted per library, through groups, to people and to agents.
          Shoko does not copy per-page permissions from the source, so anyone granted a library can
          search all of it.
        </p>
        <p className="mt-4 text-sm">
          <Link href="/docs/teams-and-access" className="underline">
            Teams and access
          </Link>
        </p>
      </LabeledSection>

      <LabeledSection label="Pricing" id="pricing">
        <p className="max-w-2xl text-lg">
          Per GB of text, by how often it syncs: ${frequencies[0].rate} daily, $
          {frequencies[1].rate} hourly, ${frequencies[2].rate} every five minutes.{" "}
          {pricing.freeMegabytes} MB and {pricing.freeLibraries} libraries are free. No seats.
          Searches are not metered.
        </p>
        <p className="mt-4 text-sm">
          <Link href="/pricing" className="underline">
            Pricing details
          </Link>
        </p>
      </LabeledSection>

      <section className="border-t border-line py-20">
        <h2 className="mb-6 text-3xl font-semibold tracking-tight">Give your agent your docs.</h2>
        <Link href="/sign-up" className={buttonClass("primary")}>
          Start free
        </Link>
      </section>
    </div>
  );
}
