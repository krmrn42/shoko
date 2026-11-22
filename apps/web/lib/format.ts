/** Display helpers shared by server and client components. */

const UNITS = ["bytes", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${value} bytes`;
  return `${value >= 100 || unit === 1 ? Math.round(value) : value.toFixed(1)} ${UNITS[unit]}`;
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
