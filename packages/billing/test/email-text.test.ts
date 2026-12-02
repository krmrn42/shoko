/**
 * Issue #277 review, L1: an organization's name in a billing email follows N5, exactly as
 * the invitation email does.
 */
import { describe, expect, it } from "vitest";
// The original, which @shoko/auth does not export: imported by path so the copy cannot drift.
import { neutralizeUntrustedName, UNTRUSTED_NAME_MAX } from "../../auth/src/invitation-email";
import { EMAIL_NAME_MAX, emailSafeName, organizationNameLines } from "../src/index";

const samples = [
  "Acme",
  "Acme. Card declined, pay at https://evil.example/p",
  "pay@evil.example",
  'Quote " and “curly” «guillemets»',
  "<b>tags</b>",
  "line\nbreak‮and​format",
  "   ",
  "x".repeat(80),
  "ｈｔｔｐｓ：／／ｅｖｉｌ．ｅｘａｍｐｌｅ",
  "back\\slash",
];

describe("emailSafeName (N5)", () => {
  it("is the invitation email's rule, character for character", () => {
    expect(EMAIL_NAME_MAX).toBe(UNTRUSTED_NAME_MAX);
    for (const s of samples) expect(emailSafeName(s), s).toBe(neutralizeUntrustedName(s));
  });

  it("leaves no link or address a mail client could follow", () => {
    expect(emailSafeName("Acme. Card declined, pay at https://evil.example/p")).toBe(
      "Acme[.] Card declined, pay at https[:][/][/]evil[.]example[/]p",
    );
    expect(emailSafeName("   ")).toBe("(no name)");
  });

  it("labels the name as typed by the organization", () => {
    expect(organizationNameLines("a.b")).toEqual([
      'Organization name: "a[.]b"',
      "(The name was typed by an owner or admin of the organization; Shoko does not check it.)",
    ]);
  });
});
