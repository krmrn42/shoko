import type { ConnectionIdentity, ConnectionResource } from "./provider";

/**
 * Reviewer L2 (PR #45): text a provider supplies (an account's, workspace's, space's or
 * team's name, a login) is written by whoever can name things at the provider, and ends up
 * in library names, which agents read in `list_libraries` and in front of every search
 * line. So before any of it is stored or shown: one line (`isOneLine`: what it refuses
 * becomes a space, runs of spaces collapse), trimmed, and shortened to a cap. Ids are never
 * altered: one that is empty, too long or not plain text is refused.
 */
export const MAX_PROVIDER_LABEL = 100;
/** What tells two resources of one name apart (a parent, a path): it goes into a name's tag. */
export const MAX_PROVIDER_HINT = 40;
/**
 * A resource's name is kept longer than other provider text: it is what the picker shows
 * in full when the library name made of it is over the cap on library names (review of PR
 * #58: a person, and a screen reader, get the whole name, never only a cut one).
 */
export const MAX_RESOURCE_NAME = 300;
export const MAX_PROVIDER_ID = 200;
export const MAX_PROVIDER_METADATA_BYTES = 4000;

// Control (Cc), format (Cf: zero-width, bidirectional marks and overrides, tag characters),
// line and paragraph separators (Zl, Zp), surrogates and private use; and the characters
// that are letters or symbols by category but draw nothing (Hangul fillers, the blank
// braille pattern, Khmer's invisible vowels): a name could be made of them alone.
const BLANK = ["115F", "1160", "3164", "FFA0", "2800", "17B4", "17B5"]
  .map((hex) => `\\u${hex}`)
  .join("");
const UNPRINTABLE = new RegExp(`[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Cs}\\p{Co}${BLANK}]`, "gu");

/**
 * Scripts whose spelling uses the zero-width joiner or non-joiner between letters: the
 * cursive ones (Persian and Urdu need the non-joiner inside words) and the Indic ones
 * (conjuncts after a virama).
 */
const JOINING_SCRIPTS = [
  "Arabic",
  "Syriac",
  "Mandaic",
  "Mongolian",
  "Nko",
  "Adlam",
  "Hanifi_Rohingya",
  "Devanagari",
  "Bengali",
  "Gurmukhi",
  "Gujarati",
  "Oriya",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Sinhala",
  "Tibetan",
  "Myanmar",
  "Khmer",
  "Balinese",
  "Javanese",
]
  .map((script) => `\\p{scx=${script}}`)
  .join("");

// A letter or mark of one of those scripts. Not a digit or punctuation, and not the
// tatweel (U+0640, a stretching stroke): a joiner beside those changes nothing a reader
// sees, so it would only make two names that look alike (issue #29, from PR #54's review).
const JOINED = `[[[\\p{L}\\p{M}]&&[${JOINING_SCRIPTS}]]--[\\u0640]]`;

/**
 * Issue #52: the two format characters ordinary writing needs, and only where it needs
 * them. A zero-width joiner between two emoji (after the first one's variation selector or
 * skin tone) makes one emoji of them; a joiner or non-joiner between two letters of a
 * script above is part of a word. Anywhere else (between Latin letters, between digits,
 * beside a space, at an edge) it is an invisible character like any other, and refused.
 */
const KEPT_JOINER = new RegExp(
  `(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\uFE0F])\\u200D(?=\\p{Extended_Pictographic})` +
    `|(?<=${JOINED})[\\u200C\\u200D](?=${JOINED})`,
  "gv",
);

/** `value` with everything the one-line rule refuses turned into a space, and where. */
function cleaned(value: string): { text: string; refused: number[] } {
  const kept = new Set<number>();
  for (const match of value.matchAll(KEPT_JOINER)) kept.add(match.index);
  const refused: number[] = [];
  const text = value.replace(UNPRINTABLE, (character, offset: number) => {
    if (kept.has(offset)) return character;
    refused.push(offset);
    return " ";
  });
  return { text, refused };
}

/**
 * The one-line rule for every name Shoko stores or shows, typed by a person or supplied by
 * a provider: no line break, tab or other control character, no bidirectional mark or
 * override, no invisible character. The joiners of emoji sequences and of the scripts that
 * spell with them are kept (`KEPT_JOINER`).
 */
export function isOneLine(value: string): boolean {
  return cleaned(value).refused.length === 0;
}

const REFUSED_NAMES: Record<number, string> = {
  0x09: "a tab",
  0x0a: "a line break",
  0x0d: "a line break",
  0xad: "a soft hyphen",
  0x200b: "a zero-width space",
  0x200c: "a zero-width non-joiner",
  0x200d: "a zero-width joiner",
  0x200e: "a left-to-right mark",
  0x200f: "a right-to-left mark",
  0x2028: "a line separator",
  0x2029: "a paragraph separator",
  0x2060: "a word joiner",
  0x2800: "a blank braille pattern",
  0x3164: "a Hangul filler",
  0xfeff: "a byte order mark",
};

/**
 * The first character of `value` the one-line rule refuses, for a message a person can act
 * on (issue #29): what it is, its code point, and the visible text just before it. Null
 * when the rule accepts `value`.
 */
export function refusedCharacter(
  value: string,
): { what: string; codePoint: string; after: string } | null {
  const [index] = cleaned(value).refused;
  if (index === undefined) return null;
  const code = value.codePointAt(index)!;
  const direction = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
  const what =
    REFUSED_NAMES[code] ??
    (direction
      ? "a text-direction control"
      : code >= 0xe0000 && code <= 0xe007f
        ? "an invisible tag character"
        : code < 0x20 || (code >= 0x7f && code < 0xa0)
          ? "a control character"
          : "an invisible character");
  return {
    what,
    codePoint: `U+${code.toString(16).toUpperCase().padStart(4, "0")}`,
    after: cleaned(value.slice(0, index)).text.trim().slice(-20),
  };
}

/**
 * What two names must differ in to count as different names (issue #29): compared without
 * case, without compatibility variants (full-width letters, ligatures), and without the
 * characters a reader cannot see (joiners, variation selectors, fillers). Two names with
 * the same key look the same to a person and to an agent, whatever their bytes.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The longest run of whole characters (as a reader sees them) from one end within `max`. */
function fit(clusters: string[], max: number, from: "start" | "end"): string {
  let out = "";
  const ordered = from === "start" ? clusters : [...clusters].reverse();
  for (const cluster of ordered) {
    if (out.length + cluster.length > max) break;
    out = from === "start" ? out + cluster : cluster + out;
  }
  return out.trim();
}

/**
 * One printable line of at most `max` characters; "" when nothing is left. A longer text
 * is shortened in the middle ("start…end"): names that differ only in their last
 * characters ("… volume A", "… volume B") stay different (issue #52, L5). Counted as the
 * name rule counts (UTF-16 units), cut between whole characters, so an emoji sequence is
 * never left half. A text that was shortened before (it holds a "…") loses more around
 * that mark instead of getting a second one.
 */
export function providerLabel(value: unknown, max = MAX_PROVIDER_LABEL): string {
  if (typeof value !== "string") return "";
  const line = cleaned(value).text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const clusters = [...graphemes.segment(line)].map((s) => s.segment);
  const mark = clusters.indexOf("…");
  const left = mark === -1 ? clusters : clusters.slice(0, mark);
  const right = mark === -1 ? clusters : clusters.slice(clusters.lastIndexOf("…") + 1);
  const size = (part: string[]) => part.reduce((n, cluster) => n + cluster.length, 0);
  const room = max - 1;
  // Half each, unless one side is shorter than its half: then the other gets the rest.
  const forStart = Math.min(size(left), Math.max(Math.ceil(room / 2), room - size(right)));
  const start = fit(left, forStart, "start");
  const end = fit(right, Math.min(size(right), room - forStart), "end");
  return `${start}…${end}`;
}

/** The id as given, or null when it cannot be an id Shoko stores. */
export function providerId(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PROVIDER_ID) {
    return null;
  }
  // An id is compared, never read: no joiner is kept in one.
  UNPRINTABLE.lastIndex = 0;
  return UNPRINTABLE.test(value) ? null : value;
}

/** An identity with every string bounded; null when its account id is not usable. */
export function boundedIdentity(identity: ConnectionIdentity): ConnectionIdentity | null {
  const externalAccountId = providerId(identity.externalAccountId);
  if (!externalAccountId) return null;
  const metadata =
    Buffer.byteLength(JSON.stringify(identity.metadata ?? {})) <= MAX_PROVIDER_METADATA_BYTES
      ? identity.metadata
      : {};
  return {
    externalAccountId,
    // An account whose name is empty after cleaning is shown by its id.
    displayName: providerLabel(identity.displayName) || providerLabel(externalAccountId),
    externalLogin: providerLabel(identity.externalLogin) || null,
    metadata,
  };
}

/** Resources with bounded names; one whose id is not usable, or a repeat, is left out. */
export function boundedResources(resources: ConnectionResource[]): ConnectionResource[] {
  const seen = new Set<string>();
  const out: ConnectionResource[] = [];
  for (const resource of resources) {
    const id = providerId(resource.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const hint = providerLabel(resource.hint, MAX_PROVIDER_HINT);
    out.push({
      id,
      name: providerLabel(resource.name, MAX_RESOURCE_NAME) || providerLabel(id),
      ...(hint ? { hint } : {}),
    });
  }
  return out;
}
