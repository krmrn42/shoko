import type { ReactNode } from "react";
import { docsNavigation } from "../_lib/content";
import { DocsNav } from "./docs-nav";

export default function DocsLayout({ children }: { children: ReactNode }) {
  const groups = docsNavigation();
  return (
    <div className="mx-auto max-w-page gap-12 px-6 py-10 md:grid md:grid-cols-[14rem_1fr] md:py-12">
      <aside className="mb-10 md:mb-0">
        <div className="md:sticky md:top-8">
          <details className="md:hidden">
            <summary className="cursor-pointer border border-edge px-3 py-2 text-sm font-medium">
              Documentation menu
            </summary>
            <div className="mt-4">
              <DocsNav groups={groups} />
            </div>
          </details>
          <div className="hidden md:block">
            <DocsNav groups={groups} />
          </div>
        </div>
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
