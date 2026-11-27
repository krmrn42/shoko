/**
 * Text that people (or a sign-in provider) hand Shoko to store (issue #62, fourth review,
 * F3). Postgres cannot store a NUL in text, and a name with control characters is no name:
 * such input used to fail deep inside a request, after counters were taken, with an answer
 * that depended on the state of the address it named. It is refused, or cleaned, here,
 * before anything else happens and whatever the address.
 */

/** A person's or an organization's display name: at most this many characters. */
export const MAX_NAME_LENGTH = 80;
/** A picture address. */
export const MAX_IMAGE_LENGTH = 2000;

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_ALL = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * Whether a string would be stored exactly as it was sent. Two things are not: a NUL
 * (Postgres refuses it in text) and a lone surrogate (not well-formed Unicode: the driver
 * writes it as U+FFFD, so what is stored, and echoed back, differs from what was sent;
 * fifth review, N2). Postgres and the driver change nothing else: no trimming, no Unicode
 * normalisation, no case folding of text columns.
 */
export function isStorableText(value: string): boolean {
  return !value.includes("\u0000") && value.isWellFormed();
}

/**
 * Whether any string in `value` (a parsed JSON body or a query, keys included, to a small
 * depth) would not be stored as sent.
 */
export function hasUnstorableText(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return !isStorableText(value);
  if (value === null || typeof value !== "object" || depth > 6) return false;
  for (const [key, item] of Object.entries(value)) {
    if (!isStorableText(key) || hasUnstorableText(item, depth + 1)) return true;
  }
  return false;
}

/** A name a request may set: a string of at most 80 characters, none a control character. */
export function isAcceptableName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_NAME_LENGTH &&
    !CONTROL.test(value) &&
    isStorableText(value)
  );
}

/** A picture address a request may set: absent, or an http(s) URL without control characters. */
export function isAcceptableImage(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (
    typeof value !== "string" ||
    value.length > MAX_IMAGE_LENGTH ||
    CONTROL.test(value) ||
    !isStorableText(value)
  ) {
    return false;
  }
  try {
    return ["https:", "http:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * A name a sign-in provider asserts, made storable: control characters dropped, trimmed,
 * cut to 80 characters. Null when nothing is left (the caller falls back to the address).
 */
export function cleanProviderName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // `toWellFormed` first: a lone surrogate from a provider becomes U+FFFD here, not in
  // the driver, and cutting to length must not split a pair.
  const name = Array.from(value.toWellFormed().replace(CONTROL_ALL, "").trim())
    .slice(0, MAX_NAME_LENGTH)
    .join("")
    .slice(0, MAX_NAME_LENGTH)
    .toWellFormed()
    .trim();
  return name || null;
}

/** A picture address a provider asserts, or null when it is not an acceptable one. */
export function cleanProviderImage(value: unknown): string | null {
  return typeof value === "string" && isAcceptableImage(value) ? value : null;
}
