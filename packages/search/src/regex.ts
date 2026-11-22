/**
 * grep pattern handling (D12, research 1.2).
 *
 * Agents write ripgrep / Rust-regex syntax. turbopuffer evaluates Rust regex (no
 * look-around, no backreferences) over a whole chunk; the app then re-runs the pattern,
 * line by line, with RE2 (re2js, linear time; security review M1) to find exact lines. This
 * module validates a pattern once and produces both forms:
 *
 * - `remote`: for turbopuffer, prefixed with `(?m)` so `^`/`$` match at line boundaries
 *   (without it they only match at the start/end of the whole chunk) and `(?i)` when
 *   case-insensitive.
 * - `source` + `flags`: RE2 syntax (and "i" for case-insensitive) matched against one
 *   line at a time by line-matcher.ts. Rust regex and RE2 share their syntax family, so the
 *   one translated string serves both engines.
 *
 * Anything that would behave differently in the two engines is translated or rejected
 * with a message an agent can act on.
 */
import { RE2JS } from "re2js";
import { SearchError } from "./errors";

export class PatternError extends SearchError {
  constructor(message: string) {
    super(message);
    this.name = "PatternError";
  }
}

export interface CompiledPattern {
  remote: string;
  source: string;
  flags: string;
  ignoreCase: boolean;
}

export const MAX_PATTERN_LENGTH = 1000;
const MAX_REPEAT = 1000;

/** JS (u-mode) allows `\x` identity escapes only for these. */
const JS_SYNTAX = new Set([..."^$\\.*+?()[]{}|/"]);

const POSIX_CLASSES: Record<string, string> = {
  alnum: "0-9A-Za-z",
  alpha: "A-Za-z",
  ascii: "\\x00-\\x7F",
  blank: "\\t ",
  cntrl: "\\x00-\\x1F\\x7F",
  digit: "0-9",
  graph: "!-~",
  lower: "a-z",
  print: " -~",
  punct: "!-\\/:-@\\[-`{-~",
  space: "\\t\\n\\v\\f\\r ",
  upper: "A-Z",
  word: "0-9A-Za-z_",
  xdigit: "0-9A-Fa-f",
};

function fail(message: string): never {
  throw new PatternError(message);
}

/**
 * Validate and translate a grep pattern. Throws `PatternError` with an explanation for
 * unsupported syntax.
 */
export function compileGrepPattern(
  pattern: string,
  options: { ignoreCase?: boolean } = {},
): CompiledPattern {
  if (pattern.length === 0) fail("The pattern is empty.");
  if (pattern.length > MAX_PATTERN_LENGTH)
    fail(`The pattern is longer than ${MAX_PATTERN_LENGTH} characters.`);
  if (pattern.includes("\n")) fail("Patterns match within one line; remove the newline.");

  let ignoreCase = options.ignoreCase ?? false;
  let p = pattern;
  // Leading inline flags: (?i) (?s) (?m) (?is) ... `m` and `s` are no-ops per line.
  for (let m = /^\(\?([a-zA-Z]+)\)/.exec(p); m; m = /^\(\?([a-zA-Z]+)\)/.exec(p)) {
    for (const f of m[1]!) {
      if (f === "i") ignoreCase = true;
      else if (f !== "m" && f !== "s")
        fail(`Inline flag "${f}" is not supported. Use ignore_case for case-insensitive search.`);
    }
    p = p.slice(m[0].length);
  }
  if (p.length === 0) fail("The pattern is empty.");

  let out = "";
  let inClass = false;
  let classStart = -1;
  let i = 0;

  const escape = (): void => {
    const n = p[i + 1];
    if (n === undefined) fail("The pattern ends with a backslash.");
    if (/[1-9]/.test(n)) fail("Backreferences (\\1, \\2, ...) are not supported.");
    if (n === "0") fail("Octal escapes (\\0) are not supported; use \\x00.");
    if (/[A-Za-z]/.test(n)) {
      switch (n) {
        case "d":
        case "D":
        case "w":
        case "W":
        case "s":
        case "S":
        case "n":
        case "t":
        case "r":
        case "f":
        case "v":
          out += `\\${n}`;
          i += 2;
          return;
        case "b":
        case "B":
          if (inClass) fail("\\b is not allowed inside [...].");
          out += `\\${n}`;
          i += 2;
          return;
        case "a":
          out += "\\x07";
          i += 2;
          return;
        case "e":
          out += "\\x1B";
          i += 2;
          return;
        case "A":
        case "z":
        case "Z":
          fail(`\\${n} is not supported: patterns match one line at a time, so use ^ and $.`);
          break;
        case "k":
          fail("Named backreferences (\\k<name>) are not supported.");
          break;
        case "x":
        case "u":
        case "U": {
          const braced = /^\{([0-9A-Fa-f]{1,8})\}/.exec(p.slice(i + 2));
          const width = n === "x" ? 2 : n === "u" ? 4 : 8;
          const fixed = new RegExp(`^[0-9A-Fa-f]{${width}}`).exec(p.slice(i + 2));
          const hex = braced?.[1] ?? fixed?.[0];
          if (!hex) fail(`Invalid \\${n} escape; use \\x41 or \\x{263A}.`);
          const cp = parseInt(hex, 16);
          if (cp > 0x10ffff) fail(`\\${n}{${hex}} is not a valid code point.`);
          // `\x{...}` is understood by RE2 and by turbopuffer's Rust engine alike.
          out += `\\x{${cp.toString(16)}}`;
          i += 2 + (braced ? braced[0].length : hex.length);
          return;
        }
        case "p":
        case "P": {
          const braced = /^\{([A-Za-z0-9_= ]+)\}/.exec(p.slice(i + 2));
          if (braced) {
            // RE2 takes the bare name (`\p{Greek}`, `\p{L}`); Rust also takes that form.
            const name = braced[1]!
              .replace(/ /g, "")
              .replace(/^(?:Script|sc|General_Category|gc)=/i, "");
            out += `\\${n}{${name}}`;
            i += 2 + braced[0].length;
            return;
          }
          const single = p[i + 2];
          if (!single || !/[A-Za-z]/.test(single)) fail(`Invalid \\${n} escape; use \\p{L}.`);
          out += `\\${n}{${single}}`;
          i += 3;
          return;
        }
        default:
          fail(`Unknown escape \\${n}.`);
      }
    }
    if (n === "<" || n === ">") fail(`\\${n} word boundaries are not supported; use \\b.`);
    if (n.charCodeAt(0) > 0x7e) fail(`Unknown escape \\${n}.`);
    // Escaped punctuation: keep the escape where JS allows it, else emit the literal.
    if (JS_SYNTAX.has(n) || (inClass && n === "-")) out += `\\${n}`;
    else out += n;
    i += 2;
  };

  while (i < p.length) {
    const c = p[i]!;
    if (c === "\\") {
      escape();
      continue;
    }
    if (inClass) {
      if (c === "[") {
        const posix = /^\[:(\^?)([a-z]+):\]/.exec(p.slice(i));
        if (!posix) fail("Nested character classes are not supported; escape [ as \\[.");
        if (posix[1]) fail(`Negated POSIX classes ([:^${posix[2]}:]) are not supported.`);
        const mapped = POSIX_CLASSES[posix[2]!];
        if (!mapped) fail(`Unknown POSIX class [:${posix[2]}:].`);
        out += mapped;
        i += posix[0].length;
        continue;
      }
      if ((c === "&" || c === "-" || c === "~") && p[i + 1] === c && p[i + 2] !== "]") {
        fail(`Character class set operations (${c}${c}) are not supported.`);
      }
      if (c === "]" && i !== classStart) {
        inClass = false;
        out += "]";
        i++;
        continue;
      }
      if (c === "]") {
        // `[]...]`: a leading ] is a literal in Rust; JS needs it escaped.
        out += "\\]";
        i++;
        continue;
      }
      out += c;
      i++;
      continue;
    }
    switch (c) {
      case "[":
        inClass = true;
        out += "[";
        i++;
        if (p[i] === "^") {
          out += "^";
          i++;
        }
        classStart = i;
        continue;
      case "(": {
        const rest = p.slice(i);
        if (/^\(\?<?[=!]/.test(rest))
          fail("Look-around ((?=...), (?!...), (?<=...), (?<!...)) is not supported.");
        if (rest.startsWith("(?P=")) fail("Named backreferences ((?P=name)) are not supported.");
        if (rest.startsWith("(?>")) fail("Atomic groups ((?>...)) are not supported.");
        if (rest.startsWith("(?#")) fail("Comments ((?#...)) are not supported.");
        const named = /^\(\?P?<[A-Za-z_][A-Za-z0-9_]*>/.exec(rest);
        if (named) {
          // Captures are never used; a plain group is portable across both engines.
          out += "(?:";
          i += named[0].length;
          continue;
        }
        const mods = /^\(\?([a-zA-Z]*)(?:-([a-zA-Z]*))?([:)])/.exec(rest);
        if (mods) {
          if (mods[3] === ")")
            fail("Inline flags are only supported at the start of the pattern, e.g. (?i)foo.");
          const letters = (mods[1] ?? "") + (mods[2] ?? "");
          const bad = [...letters].find((f) => !"ims".includes(f));
          if (bad) fail(`Inline flag "${bad}" is not supported.`);
          out += mods[0];
          i += mods[0].length;
          continue;
        }
        if (rest.startsWith("(?")) fail("Unsupported group syntax after (?.");
        out += "(";
        i++;
        continue;
      }
      case "{": {
        const q = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(i));
        if (!q) fail("A literal { must be escaped as \\{.");
        const lo = Number(q[1]);
        const hi = q[3] ? Number(q[3]) : lo;
        if (lo > MAX_REPEAT || hi > MAX_REPEAT)
          fail(`Repetition counts above ${MAX_REPEAT} are not supported.`);
        if (q[3] && hi < lo) fail(`Invalid repetition {${lo},${hi}}.`);
        out += q[0];
        i += q[0].length;
        continue;
      }
      case "}":
      case "]":
        out += `\\${c}`;
        i++;
        continue;
      default: {
        const cp = p.codePointAt(i)!;
        const ch = String.fromCodePoint(cp);
        out += ch;
        i += ch.length;
      }
    }
  }
  if (inClass) fail("Unclosed character class [.");

  // The line re-match runs on RE2 (line-matcher.ts), so RE2 is the validator.
  const flags = ignoreCase ? "i" : "";
  try {
    RE2JS.compile(`${ignoreCase ? "(?i)" : ""}${out}`);
  } catch (error) {
    fail(
      `Invalid regular expression: ${(error as Error).message.replace(/^error parsing regexp: /, "")}`,
    );
  }
  return { remote: `(?m)${ignoreCase ? "(?i)" : ""}${out}`, source: out, flags, ignoreCase };
}

/**
 * Translate a glob to a RegExp with turbopuffer's `Glob` semantics as observed live
 * (2026-11-22): `*` matches any run of characters INCLUDING `/` (so `*.md` matches
 * `docs/a.md`), `**\/` also matches zero directories, `?` is one character, `[...]` and
 * `{a,b}` as usual. Used by the in-memory test index.
 */
export function globToRegExp(glob: string, ignoreCase = false): RegExp {
  let out = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else out += ".*";
    } else if (c === "?") out += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end === -1) out += "\\[";
      else {
        let body = glob.slice(i + 1, end);
        if (body.startsWith("!")) body = `^${body.slice(1)}`;
        out += `[${body.replace(/\\/g, "\\\\")}]`;
        i = end;
      }
    } else if (c === "{") {
      depth++;
      out += "(?:";
    } else if (c === "}" && depth > 0) {
      depth--;
      out += ")";
    } else if (c === "," && depth > 0) out += "|";
    else if (c === "\\" && i + 1 < glob.length) {
      out += glob[++i]!.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    } else out += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, ignoreCase ? "i" : "");
}
