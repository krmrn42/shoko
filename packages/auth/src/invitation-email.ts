import type { EmailMessage } from "./email";

/**
 * The invitation email (second security review, N5). The organization's and the inviter's
 * names are chosen by whoever sends the invitation, so they are untrusted text in an email
 * that comes from Shoko's domain: the subject is fixed, and the names appear only in the
 * body, quoted, labelled as chosen by the sender, cut to a length, with anything that could
 * be read or auto-linked as an address or a link defused.
 */

export const INVITATION_SUBJECT = "You are invited to an organization on Shoko";

/** Longest name shown, in characters. */
export const UNTRUSTED_NAME_MAX = 60;

/**
 * A name as it may appear in an email: control and formatting characters dropped, white
 * space collapsed, cut to UNTRUSTED_NAME_MAX characters, and every `.`, `:`, `/` and `@`
 * inside a word bracketed (`evil[.]example`, `https[:][/][/]`), so no mail client turns it
 * into a link or an address. Quotes are replaced so the quoting stays unambiguous.
 */
export function neutralizeUntrustedName(raw: string): string {
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/["“”«»]/g, "'")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const cut =
    [...cleaned].length > UNTRUSTED_NAME_MAX
      ? `${[...cleaned].slice(0, UNTRUSTED_NAME_MAX - 1).join("")}…`
      : cleaned;
  return cut.replace(/[.:/@\\]/g, (c) => `[${c}]`) || "(no name)";
}

export function invitationEmail(input: {
  to: string;
  organizationName: string;
  inviterName: string;
  link: string;
}): EmailMessage {
  const org = neutralizeUntrustedName(input.organizationName);
  const inviter = neutralizeUntrustedName(input.inviterName);
  return {
    to: input.to,
    subject: INVITATION_SUBJECT,
    text: [
      "Someone invited this email address to an organization on Shoko.",
      "",
      `Organization name: "${org}"`,
      `Invited by: "${inviter}"`,
      "",
      "Both names were typed by the person who sent the invitation; Shoko does not check them.",
      "Shoko never asks for your password or payment details in an invitation.",
      "",
      `To accept, open this link and sign in or create an account with this address:`,
      input.link,
      "",
      "The link works for 7 days. If you did not expect this, ignore this email.",
    ].join("\n"),
  };
}
