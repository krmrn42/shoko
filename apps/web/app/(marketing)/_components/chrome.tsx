import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark, buttonClass } from "@shoko/ui";
import { legalIsDraft, siteConfig } from "../_lib/site";

/** Page frame shared by every public page: skip link, header, main, footer. */
export function SiteChrome({ children }: { children: ReactNode }) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-bg focus:px-3 focus:py-2 focus:outline focus:outline-2"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="min-h-[60dvh]">
        {children}
      </main>
      <SiteFooter />
    </>
  );
}

export function SiteHeader() {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-x-8 gap-y-3 px-6 py-4">
        <Link href="/" aria-label="Shoko, home" className="no-underline">
          <Wordmark className="text-lg" />
        </Link>
        <nav aria-label="Primary" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <Link href="/docs/quickstart" className="hover:underline">
            Docs
          </Link>
          <Link href="/pricing" className="hover:underline">
            Pricing
          </Link>
          <Link href="/changelog" className="hover:underline">
            Changelog
          </Link>
          <Link href="/sign-in" className="hover:underline">
            Sign in
          </Link>
          <Link href="/sign-up" className={buttonClass("primary", "sm")}>
            Start free
          </Link>
        </nav>
      </div>
    </header>
  );
}

const footerColumns: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "Quickstart", href: "/docs/quickstart" },
      { label: "Pricing", href: "/pricing" },
      { label: "Changelog", href: "/changelog" },
      { label: "Connect your agent", href: "/connect" },
      { label: "Claude Code across many repos", href: "/claude-code-multiple-repos" },
    ],
  },
  {
    title: "Trust",
    links: [
      { label: "Security", href: "/security" },
      { label: "Subprocessors", href: "/subprocessors" },
      { label: "Data processing", href: "/data-processing" },
      { label: "Terms", href: "/terms" },
      { label: "Privacy", href: "/privacy" },
    ],
  },
  {
    title: "For agents",
    links: [
      { label: "connect.md", href: "/connect.md" },
      { label: "llms.txt", href: "/llms.txt" },
    ],
  },
];

export function SiteFooter() {
  const { contact } = siteConfig;
  return (
    <footer className="mt-24 border-t border-rule">
      <div className="mx-auto grid max-w-page gap-10 px-6 py-12 sm:grid-cols-2 md:grid-cols-4">
        {footerColumns.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <h2 className="mb-3 font-mono text-xs tracking-wider text-muted uppercase">
              {col.title}
            </h2>
            <ul className="space-y-2 text-sm">
              {col.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="hover:underline">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <div>
          <h2 className="mb-3 font-mono text-xs tracking-wider text-muted uppercase">Contact</h2>
          <ul className="space-y-2 text-sm">
            <li>
              <a href={`mailto:${contact.hello}`} className="hover:underline">
                {contact.hello}
              </a>
            </li>
            <li>
              <a href={`mailto:${contact.support}`} className="hover:underline">
                {contact.support}
              </a>
            </li>
            <li>
              <a href={`mailto:${contact.security}`} className="hover:underline">
                {contact.security}
              </a>
            </li>
          </ul>
        </div>
      </div>
      <div className="border-t border-rule">
        <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-2 px-6 py-5 font-mono text-xs text-muted">
          <span>shoko · stillshoko.com</span>
          {legalIsDraft() ? (
            <span className="border border-edge px-2 py-0.5 text-fg">Legal pages are drafts</span>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
