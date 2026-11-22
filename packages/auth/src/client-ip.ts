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

/**
 * The key a rate limit counts a client address under (second security review, N6). One
 * IPv6 client usually holds a whole /64 (and can rotate through it at will), so IPv6
 * addresses count by their /64: `2001:db8:0:0::/64`. An IPv4-mapped IPv6 address counts as
 * its IPv4 address. Better Auth's own limits (sign-in, password reset, verification resend,
 * client registration) do the same (`advanced.ipAddress.ipv6Subnet`, 64); this is for
 * Shoko's limits. Returns null for anything that is not an address.
 */
export function rateLimitKeyForIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const value = ip.trim().toLowerCase();
  const version = isIP(value);
  if (version === 4) return value;
  if (version !== 6) return null;
  const groups = expandIPv6(value);
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return `${groups[6]! >> 8}.${groups[6]! & 255}.${groups[7]! >> 8}.${groups[7]! & 255}`;
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address (a dotted IPv4 tail is allowed). */
function expandIPv6(ip: string): number[] {
  let value = ip;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    value = `${value.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = value.includes("::") ? value.split("::") : [value, undefined];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(missing).fill("0"), ...right].map((g) => parseInt(g, 16));
}
