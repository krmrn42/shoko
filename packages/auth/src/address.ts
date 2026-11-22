import * as z from "zod";

/**
 * The one way Shoko turns a request's email address into a key (review 5, A): for budget
 * counters, the per-address lock and account lookups alike.
 *
 * Better Auth validates the raw string with `z.email()` (the same zod, 4.x) and then
 * lower-cases it. Shoko used to lower-case first, so U+212A KELVIN SIGN became an ASCII "k"
 * and spent the budget of an address Better Auth then refused to serve. Now an address is
 * keyed only if Better Auth will accept it as given, and only if it is ASCII (so no Unicode
 * case mapping can turn it into another address); otherwise there is no key and the caller
 * counts nothing, takes no lock and looks nothing up: Better Auth refuses the request.
 */
const email = z.email();

export function addressKey(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 320) return null;
  // eslint-disable-next-line no-control-regex
  if (!/^[\x00-\x7f]*$/.test(raw)) return null;
  if (!email.safeParse(raw).success) return null;
  return raw.toLowerCase();
}
