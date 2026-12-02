import { useId, type ComponentType, type ReactNode } from "react";
import { cn } from "./primitives";
import { ResponsiveSidebar } from "./interactive";

/** Two-column app frame: fixed sidebar, generous main column. Stacks on small screens. */
export function AppShell({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <a
        href="#main"
        className="sr-only z-50 bg-fg px-3 py-2 text-bg focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      {/* The sidebar is sunk paper; the page beside it is the sheet. No rule between them. */}
      <aside className="bg-wash">
        <div className="md:sticky md:top-0 md:h-dvh md:overflow-y-auto">{sidebar}</div>
      </aside>
      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 px-4 py-8 outline-none sm:px-6 md:px-12 md:py-12"
      >
        <div className="mx-auto max-w-wide">{children}</div>
      </main>
    </div>
  );
}

/**
 * Sidebar: one labelled navigation. `header` is the wordmark, `children` the menu
 * (`NavItem`, `NavGroup`) and `footer` the rows pinned to the bottom (`NavItem`).
 * Everything lines up on one left edge; the menu collapses behind a button on phones.
 */
export function Sidebar({
  header,
  children,
  footer,
  label = "Main",
}: {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  label?: string;
}) {
  return (
    <ResponsiveSidebar header={header} footer={footer} label={label}>
      {children}
    </ResponsiveSidebar>
  );
}

type LinkLike = ComponentType<{
  href: string;
  className?: string;
  children: ReactNode;
  title?: string;
  "aria-current"?: "page";
}>;

/** The one horizontal padding of every sidebar row: header, group label, item. */
const NAV_ROW = "px-2";

/**
 * Sidebar entry. The active item is the page's paper on the sunk sidebar, in semibold, with
 * an ink mark on its left edge, and `aria-current`; never inversion or colour.
 * Pass Next's `Link` as `as` for client-side navigation. `icon` sits at the right edge.
 */
export function NavItem({
  href,
  active,
  children,
  icon,
  title,
  as: LinkComponent = "a" as unknown as LinkLike,
}: {
  href: string;
  active?: boolean;
  children: ReactNode;
  icon?: ReactNode;
  title?: string;
  as?: LinkLike;
}) {
  return (
    <li>
      <LinkComponent
        href={href}
        title={title}
        aria-current={active ? "page" : undefined}
        className={cn(
          NAV_ROW,
          "flex items-center justify-between gap-3 border-l-2 py-1.5 text-sm no-underline",
          active
            ? "border-fg bg-bg font-semibold text-fg"
            : "border-transparent text-fg hover:bg-bg/60",
        )}
      >
        <span className="min-w-0 truncate">{children}</span>
        {icon}
      </LinkComponent>
    </li>
  );
}

/** A labelled group of sidebar entries. The label names the nested list for screen readers. */
export function NavGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <li className="pt-5">
      <p id={id} className={cn(NAV_ROW, "pb-1 text-xs font-medium text-muted")}>
        {label}
      </p>
      <ul aria-labelledby={id} className="space-y-0.5">
        {children}
      </ul>
    </li>
  );
}

/** Settings mark: a cog, drawn with strokes only. Decorative; name the control in words. */
export function SettingsIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      className={cn("size-4 shrink-0", className)}
    >
      <circle cx="8" cy="8" r="6" strokeWidth="2.5" strokeDasharray="2.356 2.356" />
      <circle cx="8" cy="8" r="4.25" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="1.25" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Navigation between the pages of one area, under its page header. The current page is
 * marked by weight, a rule and `aria-current`.
 */
export function SubNav({
  label,
  items,
  as: LinkComponent = "a" as unknown as LinkLike,
}: {
  label: string;
  items: Array<{ href: string; label: string; active?: boolean }>;
  as?: LinkLike;
}) {
  return (
    <nav aria-label={label} className="mb-10">
      <ul className="-mx-1 flex gap-5 overflow-x-auto border-b border-rule px-1 sm:gap-6">
        {items.map((item) => (
          <li key={item.href} className="shrink-0">
            <LinkComponent
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "-mb-px block border-b-2 pt-1 pb-2 text-sm whitespace-nowrap no-underline",
                item.active
                  ? "border-fg font-semibold text-fg"
                  : "border-transparent text-muted hover:text-fg",
              )}
            >
              {item.label}
            </LinkComponent>
          </li>
        ))}
      </ul>
    </nav>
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
      <div className="w-full max-w-narrow space-y-8">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children}
        {footer ? (
          <div className="border-t border-rule pt-6 text-sm text-muted">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}
