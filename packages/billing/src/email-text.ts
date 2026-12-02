import { neutralizeUntrustedName } from "@shoko/auth/invitation-email";

/**
 * Second security review N5, for billing emails (issue #277 review, L1). An organization's
 * name is typed by its owners and admins, and admins cannot see or change billing. So in
 * an email from Shoko's domain to the owners it is untrusted text: never in the subject,
 * and in the body only quoted, labelled, cut to a length and defused, by the invitation
 * email's rule (`neutralizeUntrustedName`).
 */
export function organizationNameLines(name: string): string[] {
  return [
    `Organization name: "${neutralizeUntrustedName(name)}"`,
    "(The name was typed by an owner or admin of the organization; Shoko does not check it.)",
  ];
}
