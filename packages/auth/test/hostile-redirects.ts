/**
 * Hostile redirect targets, for `site-path.test.ts` and for the tests that send them through
 * the real endpoints. No dependency but the constant below.
 */
import { MAX_SITE_PATH_LENGTH } from "../src/site-path";

export const ORIGIN = "https://stillshoko.com";

/** What a browser does with a `Location` value on this site: where it would really go. */
export function browserDestination(location: string, origin = ORIGIN): URL {
  // Browsers strip tab, LF and CR anywhere in a URL and treat a backslash as a slash.
  return new URL(location.replace(/[\t\n\r]/g, "").replace(/\\/g, "/"), origin);
}

export const HOSTILE: [string, string][] = [
  ["two slashes", "//evil.example"],
  ["three slashes", "///evil.example"],
  ["slash backslash", "/\\evil.example"],
  ["backslash slash", "\\/evil.example"],
  ["two backslashes", "\\\\evil.example"],
  ["slash, two backslashes", "/\\\\evil.example"],
  ["tab between slashes", "/\t/evil.example"],
  ["LF between slashes", "/\n/evil.example"],
  ["CR between slashes", "/\r/evil.example"],
  ["CRLF between slashes", "/\r\n/evil.example"],
  ["tab first", "\t//evil.example"],
  ["NUL between slashes", "/\u0000/evil.example"],
  ["DEL between slashes", "/\u007f/evil.example"],
  ["a space first", " //evil.example"],
  ["a space inside", "/ /evil.example"],
  ["encoded tab", "/%09/evil.example"],
  ["encoded LF", "/%0A/evil.example"],
  ["encoded LF, lower case", "/%0a/evil.example"],
  ["encoded CR", "/%0D/evil.example"],
  ["encoded NUL", "/%00/evil.example"],
  ["encoded backslash", "/%5Cevil.example"],
  ["encoded backslash, lower case", "/%5cevil.example"],
  ["encoded slash after the first", "/%2Fevil.example"],
  ["encoded slash, lower case", "/%2f/evil.example"],
  ["double-encoded tab", "/%2509/evil.example"],
  ["double-encoded LF", "/%250A/evil.example"],
  ["double-encoded backslash", "/%255Cevil.example"],
  ["double-encoded slash", "/%252Fevil.example"],
  ["triple-encoded slash", "/%25252Fevil.example"],
  ["dot segment hiding two slashes", "/.//evil.example"],
  ["dot-dot segment hiding two slashes", "/x/..//evil.example"],
  ["encoded dot segment hiding two slashes", "/%2e//evil.example"],
  ["encoded dot-dot directly before two slashes", "/app/%2e%2e//evil.example"],
  ["double-encoded dot segment before two slashes", "/%252e//evil.example"],
  // Fifth review, N3: the parser drops encoded dot segments, so what was checked is not
  // what comes out; and an escape that cannot be decoded must not end the checks.
  ["encoded dot segment before an encoded slash", "/%2e/%2fevil.example"],
  ["encoded dot segment before an encoded slash, upper case", "/%2E/%2Fevil.example"],
  ["dot segment before an encoded backslash", "/x/../%5Cevil.example"],
  ["encoded dot-dot before an encoded tab", "/a/%2e%2e/%09/evil.example"],
  ["dot segment before two encoded slashes", "/./%2f%2fevil.example"],
  ["mixed-case encoded dot-dot before an encoded slash", "/a/.%2E/%2fevil.example"],
  ["an encoded backslash and an escape that cannot be decoded", "/%5Cevil.example?x=%"],
  ["an encoded tab and a lone percent sign", "/%09/evil.example?%"],
  ["a double-encoded backslash and a lone percent sign", "/%255Cevil.example?x=%25"],
  ["an encoded slash and bytes that are not UTF-8", "/%2Fevil.example?x=%FF%FE"],
  ["an encoded backslash and a truncated UTF-8 sequence", "/%5Cevil.example?x=%C3"],
  ["a lone percent sign", "/app?discount=100%"],
  ["a percent sign and one hex digit", "/app?x=%4"],
  ["a percent sign and letters", "/app?x=%zz"],
  ["https scheme", "https://evil.example"],
  ["http scheme", "http://evil.example/"],
  ["scheme with one slash", "http:/evil.example"],
  ["scheme without slashes", "https:evil.example"],
  ["scheme-relative with userinfo", "//stillshoko.com@evil.example"],
  ["userinfo on this host", "https://user:pass@stillshoko.com/app"],
  ["javascript scheme", "javascript:alert(1)"],
  ["data scheme", "data:text/html,<script>alert(1)</script>"],
  ["mixed-case scheme", "JaVaScRiPt:alert(1)"],
  ["no leading slash", "evil.example"],
  ["no leading slash, a path", "app"],
  ["question mark first", "?next=//evil.example"],
  ["hash first", "#//evil.example"],
  ["full-width solidus", "/／evil.example"],
  ["two full-width solidus", "／／evil.example"],
  ["division slash", "/∕evil.example"],
  ["fraction slash", "/⁄evil.example"],
  ["full-width full stop host", "//evil．example"],
  ["ideographic full stop", "//evil。example"],
  ["right-to-left override", "/‮/evil.example"],
  ["zero-width space", "/​/evil.example"],
  ["no-break space", "/ /evil.example"],
  ["empty", ""],
  ["one slash too long", "/".padEnd(MAX_SITE_PATH_LENGTH + 1, "a")],
  ["very long", `/${"a".repeat(100_000)}`],
  ["very long hostile", `//${"a".repeat(100_000)}.example`],
];
