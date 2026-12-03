import {
  forwardRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TableHTMLAttributes,
  type TdHTMLAttributes,
  type TextareaHTMLAttributes,
  type ThHTMLAttributes,
} from "react";

/** Join class names, skipping falsy values. */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const buttonBase =
  "inline-flex items-center justify-center gap-2 border font-medium whitespace-nowrap select-none " +
  "transition-colors duration-100 disabled:cursor-not-allowed disabled:border-dashed disabled:opacity-60";

const buttonVariants: Record<ButtonVariant, string> = {
  // Solid ink: the one primary action on a screen. One of the few inversions left (D21).
  primary: "border-fg bg-fg text-bg hover:bg-bg hover:text-fg",
  // Paper with an edge; hover sinks the paper and darkens the edge, no inversion.
  secondary: "border-edge bg-bg text-fg hover:border-fg hover:bg-wash",
  ghost: "border-transparent bg-transparent text-fg underline-offset-4 hover:underline",
  // Destructive: heavier border and bold label, inverts on hover. No red.
  danger: "border-2 border-fg bg-bg font-semibold text-fg hover:bg-fg hover:text-bg",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
      {...props}
    />
  );
});

/** Class names for links that should look like buttons (`<Link className={buttonClass()}>`). */
export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md") {
  return cn(buttonBase, buttonVariants[variant], buttonSizes[size], "no-underline");
}

// ---------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------

const controlBase =
  "block w-full border border-edge bg-bg px-3 text-fg placeholder:text-muted hover:border-fg " +
  "aria-[invalid=true]:border-2 aria-[invalid=true]:border-fg " +
  "disabled:cursor-not-allowed disabled:border-dashed disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(controlBase, "h-10 text-sm", className)} {...props} />;
  },
);

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, rows = 4, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      className={cn(controlBase, "py-2 text-sm", className)}
      {...props}
    />
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return (
      <div className="relative">
        <select
          ref={ref}
          className={cn(controlBase, "h-10 appearance-none pr-10 text-sm", className)}
          // A page shown again from history (Back, a restored tab) must show what the page
          // holds, not the choice the browser remembers from last time: with this off the
          // browser does not put its remembered choice back into the control.
          autoComplete="off"
          {...props}
        >
          {children}
        </select>
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
          className="pointer-events-none absolute top-1/2 right-3 size-3 -translate-y-1/2"
        >
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </div>
    );
  },
);

export const Checkbox = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, "type">
>(function Checkbox({ className, ...props }, ref) {
  return (
    <span className={cn("relative inline-flex size-4 shrink-0 align-middle", className)}>
      <input
        ref={ref}
        type="checkbox"
        className="peer size-4 appearance-none border border-edge bg-bg checked:border-fg checked:bg-fg disabled:border-dashed disabled:opacity-60"
        // As for Select: a tick the browser remembers is not a tick the page holds.
        autoComplete="off"
        {...props}
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="pointer-events-none absolute inset-0 hidden text-bg peer-checked:block"
      >
        <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
    </span>
  );
});

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("block text-sm font-medium", className)} {...props} />;
}

export interface FieldProps {
  label: ReactNode;
  htmlFor: string;
  hint?: ReactNode;
  /** An error message. Rendered in bold with an "Error:" prefix; never colour alone. */
  error?: ReactNode;
  children: ReactNode;
}

/** Label + control + hint + error, wired with ids for screen readers. */
export function Field({ label, htmlFor, hint, error, children }: FieldProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error ? (
        <p id={`${htmlFor}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs font-semibold">
          Error: {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

/** A set-apart block: a well of sunk paper, not a box. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("bg-wash p-6", className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("text-lg font-semibold", className)} {...props} />;
}

export type BadgeVariant = "outline" | "solid" | "muted";

/**
 * Small status label. `solid` (inverted) for the state that needs attention, `outline`
 * for normal, `muted` (dashed) for inactive. Always pair with a word, not a dot.
 */
export function Badge({
  variant = "outline",
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }) {
  const styles: Record<BadgeVariant, string> = {
    outline: "border border-edge",
    solid: "border border-fg bg-fg text-bg",
    muted: "border border-dashed border-edge text-muted",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center px-1.5 py-px text-xs font-medium whitespace-nowrap",
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

/**
 * An open table: no outer box, an edge under the header and rules between rows. The first
 * and last columns sit on the text's edges.
 */
export function Table({ className, ...props }: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn("w-full border-collapse text-left text-sm", className)} {...props} />
    </div>
  );
}

export function THead(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead {...props} />;
}

export function TBody(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody {...props} />;
}

export function Tr({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b border-rule", className)} {...props} />;
}

export function Th({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn(
        "border-b border-edge px-4 py-2 text-xs font-medium whitespace-nowrap text-muted first:pl-0 last:pr-0",
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-4 py-3 align-top first:pl-0 last:pr-0", className)} {...props} />;
}

// ---------------------------------------------------------------------------
// Notices and empty states
// ---------------------------------------------------------------------------

export type NoticeTone = "info" | "success" | "error";

/** An info notice has no label: its title says what it is ("Check your email"). */
const noticeLabel: Record<NoticeTone, string | null> = {
  info: null,
  success: "Done",
  error: "Error",
};

/**
 * Inline notice. Tone is carried by words and weight: errors get a 2px ink border, bold
 * text and `role="alert"`; success and info sit on a well of sunk paper, success with a
 * plain label, info with its title alone.
 */
export function Notice({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "px-4 py-3 text-sm",
        tone === "error" ? "border-2 border-fg" : "bg-wash",
        className,
      )}
    >
      <p className={cn(tone === "error" ? "font-semibold" : "font-medium")}>
        {noticeLabel[tone] ? (
          <>
            <span className="font-semibold">{noticeLabel[tone]}.</span>{" "}
          </>
        ) : null}
        {title}
      </p>
      {children ? <div className="mt-1 text-muted">{children}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 border border-dashed border-edge px-8 py-12">
      <h3 className="text-lg font-semibold">{title}</h3>
      {description ? <p className="max-w-prose text-sm text-muted">{description}</p> : null}
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page pieces
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-10 flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="max-w-prose text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </header>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("font-mono text-base font-medium tracking-tight", className)}>shoko</span>
  );
}
