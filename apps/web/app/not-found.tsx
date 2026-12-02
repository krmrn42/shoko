import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@shoko/ui";
import { SiteChrome } from "./(marketing)/_components/chrome";

export const metadata: Metadata = { title: "Not found", robots: { index: false } };

export default function NotFound() {
  return (
    <SiteChrome>
      <div className="mx-auto max-w-page px-6 py-24">
        <p className="mb-6 font-mono text-sm text-muted">404</p>
        <h1 className="mb-4 text-3xl font-semibold tracking-tight">This page does not exist.</h1>
        <p className="mb-8 max-w-prose text-muted">
          The link may be old, or mistyped. The docs list everything that is here.
        </p>
        <div className="flex gap-3">
          <Link href="/" className={buttonClass("primary")}>
            Home
          </Link>
          <Link href="/docs/quickstart" className={buttonClass("secondary")}>
            Docs
          </Link>
        </div>
      </div>
    </SiteChrome>
  );
}
