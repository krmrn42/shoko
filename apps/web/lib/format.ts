/** Display helpers shared by server and client components. */

/** Decimal units, the same ones billing uses: 1 GB = 1,000,000,000 bytes. */
export { formatBytes } from "@shoko/billing/units";

/** US dollars from cents: $5.00, $12.34, $100,000.00. */
export function formatCents(cents: number): string {
  return `$${(Math.round(cents) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "3 minutes ago", "in 5 hours", "yesterday". Null-safe. */
export function formatRelative(date: Date | string | null | undefined, now = Date.now()): string {
  if (!date) return "Never";
  const ms = new Date(date).getTime() - now;
  const abs = Math.abs(ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < minute) return ms < 0 ? "Just now" : "In a moment";
  if (abs < hour) return capitalise(rtf.format(Math.round(ms / minute), "minute"));
  if (abs < day) return capitalise(rtf.format(Math.round(ms / hour), "hour"));
  if (abs < 30 * day) return capitalise(rtf.format(Math.round(ms / day), "day"));
  return formatDate(date);
}

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return "—";
  return new Date(date).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const FREQUENCY_LABEL: Record<string, string> = {
  daily: "Daily",
  hourly: "Hourly",
  live: "Every 5 minutes",
};

export function roleLabel(roles: readonly string[]): string {
  if (roles.includes("owner")) return "Owner";
  if (roles.includes("admin")) return "Admin";
  return "Member";
}
