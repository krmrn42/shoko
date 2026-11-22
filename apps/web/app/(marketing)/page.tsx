import Link from "next/link";
import { Wordmark, buttonClass } from "@shoko/ui";

// Placeholder. The marketing agent (phase 3d) owns this route group.
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-between px-6 py-10">
      <header className="flex items-center justify-between">
        <Wordmark />
        <nav className="flex gap-6 text-sm">
          <Link href="/sign-in">Sign in</Link>
        </nav>
      </header>
      <section className="space-y-8 py-24">
        <h1 className="text-3xl font-semibold tracking-tight">Let your agent search your docs.</h1>
        <p className="max-w-prose text-muted">
          Connect a source. Give your agent one link. It reads, searches and cites. Nothing else.
        </p>
        <Link href="/sign-up" className={buttonClass("primary")}>
          Create account
        </Link>
      </section>
      <footer className="border-t border-line pt-6 text-xs text-muted">stillshoko.com</footer>
    </main>
  );
}
