import { isIP } from "node:net";

/**
 * The client address for rate limiting (security review L6).
 *
 * Cloud Run's Google front end appends the address it received the connection from to
 * whatever X-Forwarded-For the client sent: `<client-supplied, ...>, <client ip>`, and an
 * external load balancer in front adds its own address after that. Everything left of
 * Google's entry is under the client's control. So the trustworthy entry is the one
 * `trustedHops` places from the right end: 0 when Cloud Run is reached directly (run.app
 * URL or a domain mapping, Shoko's setup, D19), 1 behind one load balancer. Locally,
 * `next start` / `next dev` fill X-Forwarded-For with the socket address when it is absent,
 * so 0 also works there.
 *
 * Better Auth would otherwise trust only a single-entry header and put every request whose
 * header has several entries (anyone who sends one) in one shared bucket. proxy.ts computes
 * the address here and passes it in CLIENT_IP_HEADER, which it always overwrites, and Better
 * Auth reads only that header.
 */
export const CLIENT_IP_HEADER = "x-shoko-client-ip";

export function clientIpFromForwardedFor(
  header: string | null | undefined,
  trustedHops: number,
): string | null {
  if (!header) return null;
  const entries = header
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  const entry = entries[entries.length - 1 - trustedHops];
  if (!entry) return null;
  const ip = entry.startsWith("[") ? entry.slice(1, entry.indexOf("]")) : entry;
  return isIP(ip) ? ip.toLowerCase() : null;
}
