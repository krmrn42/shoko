import type { ComponentType, ReactNode } from "react";
import { cn } from "./primitives";

/** A titled block inside a page. A rule above it separates sections; no cards. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  id: string;
}) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className={cn("space-y-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="space-y-1">
          <h2 id={`${id}-title`} className="text-lg font-semibold">
            {title}
          </h2>
          {description ? <p className="max-w-prose text-sm text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Label/value pairs in a responsive grid. */
export function Facts({
  items,
  className,
}: {
  items: Array<{ label: ReactNode; value: ReactNode; mono?: boolean }>;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-2 gap-x-6 gap-y-5 border-b border-rule pb-6 sm:grid-cols-3 lg:grid-cols-4",
        className,
      )}
    >
      {items.map((item, i) => (
        <div key={i} className="min-w-0 space-y-0.5">
          <dt className="text-xs text-muted">{item.label}</dt>
          <dd className={cn("text-sm break-words", item.mono && "font-mono")}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A usage bar: an outlined track filled with the foreground colour. The numbers are always
 * written beside it; the bar only repeats them.
 */
export function Meter({
  value,
  max,
  label,
  detail,
}: {
  value: number;
  max: number;
  label: string;
  detail: ReactNode;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted tabular-nums">{detail}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(value, max)}
        className="h-2.5 border border-edge"
      >
        {/* SVG geometry, not a style attribute: the CSP allows no inline styles (L2). */}
        <svg className="block h-full w-full" aria-hidden="true">
          <rect x="0" y="0" height="100%" width={`${pct}%`} className="fill-fg" />
        </svg>
      </div>
    </div>
  );
}

export interface StepItem {
  title: ReactNode;
  description?: ReactNode;
  state: "done" | "current" | "todo";
  action?: ReactNode;
}

/**
 * A numbered sequence. The current step's number has a 2px ink edge and is semibold, done
 * steps show a check on sunk paper and the word "Done", later steps are dashed and muted.
 */
export function Steps({ items, label }: { items: StepItem[]; label: string }) {
  return (
    <ol aria-label={label}>
      {items.map((step, i) => (
        <li
          key={i}
          aria-current={step.state === "current" ? "step" : undefined}
          className="grid grid-cols-[2.75rem_1fr] gap-x-4 border-b border-rule py-6 first:pt-0 sm:grid-cols-[4rem_1fr] sm:gap-x-6"
        >
          <span
            aria-hidden="true"
            className={cn(
              "flex size-11 items-center justify-center text-xl font-semibold tabular-nums sm:size-14 sm:text-2xl",
              step.state === "current" && "border-2 border-fg",
              step.state === "done" && "bg-wash",
              step.state === "todo" && "border border-dashed border-edge text-muted",
            )}
          >
            {step.state === "done" ? (
              <svg viewBox="0 0 16 16" className="size-5">
                <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.75" />
              </svg>
            ) : (
              i + 1
            )}
          </span>
          <div className="min-w-0 space-y-1.5 pt-1.5 sm:pt-3">
            <h3
              className={cn(
                "text-lg leading-snug",
                step.state === "current" ? "font-semibold" : "font-medium",
                step.state === "todo" && "text-muted",
              )}
            >
              {step.title}
              {step.state === "done" ? (
                <span className="ml-2 text-sm font-normal text-muted">Done</span>
              ) : null}
            </h3>
            {step.description ? (
              <div className="max-w-prose text-sm text-muted">{step.description}</div>
            ) : null}
            {step.action && step.state === "current" ? (
              <div className="pt-3">{step.action}</div>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Plain rows separated by rules, for people, agents, groups and libraries. */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("divide-y divide-rule border-y border-rule", className)}>{children}</ul>;
}

export function ListItem({
  children,
  aside,
  className,
}: {
  children: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <li
      className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3", className)}
    >
      <div className="min-w-0">{children}</div>
      {aside ? <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div> : null}
    </li>
  );
}

/** "Back to …" link above a page title. Pass Next's Link as `as`. */
export function BackLink({
  href,
  children,
  as: LinkComponent,
}: {
  href: string;
  children: ReactNode;
  as: ComponentType<{ href: string; className?: string; children: ReactNode }>;
}) {
  return (
    <LinkComponent
      href={href}
      className="mb-4 inline-block text-sm text-muted no-underline hover:text-fg hover:underline"
    >
      <span aria-hidden="true">← </span>
      {children}
    </LinkComponent>
  );
}
