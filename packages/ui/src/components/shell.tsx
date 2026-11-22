import type { ComponentType, ReactNode } from "react";
import { cn } from "./primitives";

/** Two-column app frame: fixed sidebar, generous main column. Stacks on small screens. */
export function AppShell({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="border-b border-line md:sticky md:top-0 md:h-dvh md:border-r md:border-b-0">
        {sidebar}
      </aside>
      <main className="min-w-0 px-6 py-10 md:px-12 md:py-14">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>
    </div>
  );
}

export function Sidebar({
  header,
  children,
  footer,
}: {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col gap-8 px-5 py-6">
      <div>{header}</div>
      <nav aria-label="Main" className="flex-1">
        <ul className="space-y-0.5">{children}</ul>
      </nav>
      {footer ? <div className="border-t border-line pt-4">{footer}</div> : null}
    </div>
  );
}

type LinkLike = ComponentType<{
  href: string;
  className?: string;
  children: ReactNode;
  "aria-current"?: "page";
}>;

/**
 * Sidebar entry. The active item is marked by inversion and `aria-current`, not colour.
 * Pass Next's `Link` as `as` for client-side navigation.
 */
export function NavItem({
  href,
  active,
  children,
  as: LinkComponent = "a" as unknown as LinkLike,
}: {
  href: string;
  active?: boolean;
  children: ReactNode;
  as?: LinkLike;
}) {
  return (
    <li>
      <LinkComponent
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "block px-2 py-1.5 text-sm no-underline",
          active ? "bg-fg font-medium text-bg" : "text-fg hover:bg-wash",
        )}
      >
        {children}
      </LinkComponent>
    </li>
  );
}

/** Centered single-column frame for sign-in, sign-up, consent. */
export function AuthFrame({
  title,
  children,
  footer,
}: {
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm space-y-8">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children}
        {footer ? (
          <div className="border-t border-line pt-6 text-sm text-muted">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}
