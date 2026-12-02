import type { ReactNode } from "react";
import { cn } from "./primitives";

/** Long-form text container: docs, legal pages, changelog. Styled in prose.css. */
export function Prose({
  children,
  className,
  html,
}: {
  children?: ReactNode;
  className?: string;
  /** Trusted, pre-rendered HTML from our own content files. */
  html?: string;
}) {
  if (html !== undefined) {
    return (
      <div className={cn("prose-shoko", className)} dangerouslySetInnerHTML={{ __html: html }} />
    );
  }
  return <div className={cn("prose-shoko", className)}>{children}</div>;
}

/**
 * Marketing section: a small mono label in the left column, content on the right, a 1px
 * rule above. Collapses to a single column on phones.
 */
export function LabeledSection({
  label,
  id,
  children,
  className,
}: {
  label: ReactNode;
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-label` : undefined}
      className={cn(
        "border-t border-rule py-12 md:grid md:grid-cols-[11rem_1fr] md:gap-10",
        className,
      )}
    >
      <h2
        id={id ? `${id}-label` : undefined}
        className="mb-6 font-mono text-xs font-medium tracking-wider text-muted uppercase md:mb-0 md:pt-1.5"
      >
        {label}
      </h2>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A static code or transcript block on a well of sunk paper. No JavaScript, no copy button. */
export function Pre({
  children,
  label,
  className,
}: {
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <figure className={cn("bg-wash", className)}>
      {label ? (
        <figcaption className="border-b border-rule px-4 py-2 font-mono text-xs text-muted">
          {label}
        </figcaption>
      ) : null}
      <pre tabIndex={0} className="overflow-x-auto p-4 font-mono text-[0.8125rem] leading-6 md:p-5">
        <code>{children}</code>
      </pre>
    </figure>
  );
}
