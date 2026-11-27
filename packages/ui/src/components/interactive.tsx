"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button, cn } from "./primitives";

// ---------------------------------------------------------------------------
// Dialog: the native <dialog> element (Escape and an inert background for free)
// ---------------------------------------------------------------------------

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where Tab goes from `active` inside `container`, when it would otherwise leave it: the
 * first control after the last, the last before the first (and from anything that is not
 * one of the controls). Null: the browser's own order is right.
 */
function wrapFocus(
  container: HTMLElement,
  active: Element | null,
  backwards: boolean,
): HTMLElement | null {
  const controls = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0,
  );
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!first || !last) return container;
  const inside = active instanceof HTMLElement && controls.includes(active);
  if (backwards) return !inside || active === first ? last : null;
  return !inside || active === last ? first : null;
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons row. Put the confirming action last. */
  footer?: ReactNode;
}

export function Dialog({ open, onClose, title, description, children, footer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  // A modal <dialog> makes the page inert, but Tab still leaves it for the browser's own
  // controls (and, where there are none, the document). Keep it on the dialog's controls,
  // for every dialog built on this one (issue #52).
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== "Tab" || !ref.current) return;
    const target = wrapFocus(ref.current, document.activeElement, event.shiftKey);
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={onClose}
      onCancel={onClose}
      onKeyDown={onKeyDown}
      className="m-auto w-full max-w-lg border border-line bg-bg p-0 text-fg"
    >
      <div className="space-y-4 p-6">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        {description ? (
          <p id={descId} className="text-sm text-muted">
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {footer ? (
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>
      ) : null}
    </dialog>
  );
}

/** Confirmation for destructive actions: states the consequence in words. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Delete",
  pending = false,
  confirmDisabled = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel?: string;
  pending?: boolean;
  /** The confirming button waits for something in `children` (a typed name). */
  confirmDisabled?: boolean;
  /** Options shown under the description, e.g. a checkbox that widens the action. */
  children?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm} disabled={pending || confirmDisabled}>
            {pending ? "Working" : confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tabs (WAI-ARIA tabs pattern, automatic activation)
// ---------------------------------------------------------------------------

export interface TabItem {
  id: string;
  label: ReactNode;
  content: ReactNode;
}

export function Tabs({
  items,
  defaultTab,
  label,
}: {
  items: TabItem[];
  defaultTab?: string;
  label: string;
}) {
  const [active, setActive] = useState(defaultTab ?? items[0]?.id);
  const base = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = items.findIndex((i) => i.id === active);
    let next: number;
    if (e.key === "ArrowRight") next = (index + 1) % items.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    setActive(items[next]!.id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="-mx-1 flex gap-5 overflow-x-auto border-b border-line px-1 sm:gap-6"
      >
        {items.map((item, i) => {
          const selected = item.id === active;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              role="tab"
              type="button"
              id={`${base}-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`${base}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(item.id)}
              className={cn(
                "-mb-px shrink-0 border-b-2 pt-1 pb-2 text-sm whitespace-nowrap",
                selected
                  ? "border-fg font-semibold"
                  : "border-transparent text-muted hover:text-fg",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {items.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${base}-panel-${item.id}`}
          aria-labelledby={`${base}-tab-${item.id}`}
          hidden={item.id !== active}
          tabIndex={0}
          className="pt-6"
        >
          {item.content}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toasts: one polite live region; errors are inverted and say "Error".
// ---------------------------------------------------------------------------

interface ToastMessage {
  id: number;
  text: string;
  tone: "info" | "error";
}

const ToastContext = createContext<((text: string, tone?: "info" | "error") => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  const nextId = useRef(1);

  const push = useCallback((text: string, tone: "info" | "error" = "info") => {
    const id = nextId.current++;
    setMessages((m) => [...m, { id, text, tone }]);
    setTimeout(
      () => setMessages((m) => m.filter((x) => x.id !== id)),
      tone === "error" ? 8000 : 4000,
    );
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        // Never wider than the screen: at 320 px a fixed 20rem ran past the left edge.
        className="fixed right-4 bottom-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        {messages.map((m) => (
          <div
            key={m.id}
            role={m.tone === "error" ? "alert" : "status"}
            className={cn(
              "border px-4 py-3 text-sm",
              m.tone === "error" ? "border-fg bg-fg font-semibold text-bg" : "border-line bg-bg",
            )}
          >
            {m.tone === "error" ? "Error: " : ""}
            {m.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast must be used inside <ToastProvider>");
  return push;
}

// ---------------------------------------------------------------------------
// Copying
// ---------------------------------------------------------------------------

/** Copy text to the clipboard; returns whether it worked. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers or an insecure context: select-and-copy fallback.
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await copyText(text);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 1500);
  };
  return { copied, copy };
}

export function CopyButton({
  text,
  label = "Copy",
  variant = "secondary",
  size = "sm",
  className,
}: {
  text: string;
  label?: string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  className?: string;
}) {
  const { copied, copy } = useCopy(text);
  return (
    <Button variant={variant} size={size} onClick={copy} className={className}>
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </Button>
  );
}

/**
 * A value to copy, shown in full: the MCP URL, an invitation link, a new API key.
 * `size="lg"` makes the value the focal point of a page.
 */
export function CopyField({
  value,
  label,
  size = "md",
  copyLabel = "Copy",
}: {
  value: string;
  /** Accessible name, e.g. "MCP server URL". */
  label: string;
  size?: "md" | "lg";
  copyLabel?: string;
}) {
  const { copied, copy } = useCopy(value);
  return (
    <div
      className={cn(
        "flex min-w-0 items-stretch border border-line",
        size === "lg" ? "border-2 border-fg" : undefined,
      )}
    >
      <output
        aria-label={label}
        className={cn(
          "min-w-0 flex-1 self-center font-mono break-all",
          size === "lg" ? "px-4 py-3 text-base sm:text-lg" : "px-3 py-2 text-sm",
        )}
      >
        {value}
      </output>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? `${label} copied` : `${copyLabel} ${label}`}
        className={cn(
          "shrink-0 border-l border-line bg-fg font-medium text-bg hover:bg-bg hover:text-fg",
          size === "lg" ? "border-l-2 border-fg px-5 text-sm" : "px-3 text-sm",
        )}
      >
        <span aria-live="polite">{copied ? "Copied" : copyLabel}</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Responsive sidebar: always open from md up; a menu button below that.
// ---------------------------------------------------------------------------

export function ResponsiveSidebar({
  header,
  children,
  footer,
  label,
}: {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const navId = useId();
  // One inset: the header's padding equals a list's padding plus a row's own (shell.tsx).
  return (
    <nav aria-label={label} className="flex h-full flex-col md:gap-8 md:py-6">
      <div className="flex items-start justify-between gap-4 px-4 py-3 md:px-5 md:py-0">
        <div className="min-w-0">{header}</div>
        <Button
          variant="secondary"
          size="sm"
          className="md:hidden"
          aria-expanded={open}
          aria-controls={navId}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Close" : "Menu"}
        </Button>
      </div>
      <div
        id={navId}
        className={cn(
          "flex-1 flex-col gap-8 border-t border-line py-4 md:flex md:border-t-0 md:py-0",
          open ? "flex" : "hidden",
        )}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) setOpen(false);
        }}
      >
        <ul className="flex-1 space-y-0.5 px-2 md:px-3">{children}</ul>
        {footer ? (
          <ul className="space-y-0.5 border-t border-line px-2 pt-4 md:px-3">{footer}</ul>
        ) : null}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Code block with copy
// ---------------------------------------------------------------------------

export function CodeBlock({
  code,
  label,
  wrap = false,
}: {
  code: string;
  label?: string;
  /** Wrap long lines (prose such as a prompt) instead of scrolling sideways. */
  wrap?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <figure className="border border-line">
      <figcaption className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-mono text-xs text-muted">{label ?? ""}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1.5 font-mono text-xs hover:underline"
          aria-label={copied ? "Copied" : `Copy ${label ?? "code"}`}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5">
            {copied ? (
              <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.5" />
            ) : (
              <path
                d="M5.5 5.5h7v7h-7zM3.5 10.5v-7h7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
              />
            )}
          </svg>
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </figcaption>
      <pre
        className={cn(
          "p-4 font-mono text-sm leading-relaxed",
          wrap ? "break-words whitespace-pre-wrap" : "overflow-x-auto",
        )}
      >
        <code>{code}</code>
      </pre>
    </figure>
  );
}
