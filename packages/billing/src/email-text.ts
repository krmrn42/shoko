/**
 * Second security review N5, for billing emails (issue #277 review, L1). An organization's
 * name is typed by its owners and admins, and admins cannot see or change billing. So in
 * an email from Shoko's domain to the owners it is untrusted text: never in the subject,
 * and in the body only quoted, labelled, cut to a length and defused.
 *
 * The same rule as `neutralizeUntrustedName` in @shoko/auth (`invitation-email.ts`), which
 * that package does not export to others; `test/email-text.test.ts` keeps the two identical.
 */

/** Longest name shown, in characters (N5). */
export const EMAIL_NAME_MAX = 60;

/**
 * A name as it may appear in an email: control and formatting characters dropped, white
 * space collapsed, cut to EMAIL_NAME_MAX characters, and every `.`, `:`, `/`, `@` and `\`
 * bracketed (`evil[.]example`, `https[:][/][/]`), so no mail client makes a link or an
 * address of it. Quotes are replaced so the quoting stays unambiguous.
 */
export function emailSafeName(raw: string): string {
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/["“”«»]/g, "'")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const cut =
    [...cleaned].length > EMAIL_NAME_MAX
      ? `${[...cleaned].slice(0, EMAIL_NAME_MAX - 1).join("")}…`
      : cleaned;
  return cut.replace(/[.:/@\\]/g, (c) => `[${c}]`) || "(no name)";
}

/** The two lines that name an organization in a billing email to its owners. */
export function organizationNameLines(name: string): string[] {
  return [
    `Organization name: "${emailSafeName(name)}"`,
    "(The name was typed by an owner or admin of the organization; Shoko does not check it.)",
  ];
}
