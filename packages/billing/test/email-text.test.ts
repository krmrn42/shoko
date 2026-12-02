/**
 * Issue #277 review, L1: an organization's name in a billing email follows N5, by the
 * invitation email's own rule.
 */
import { describe, expect, it } from "vitest";
import { organizationNameLines } from "../src/index";

describe("organizationNameLines (N5)", () => {
  it("quotes, defuses and labels the name as typed by the organization", () => {
    expect(organizationNameLines("Acme. Card declined, pay at https://evil.example/p")).toEqual([
      'Organization name: "Acme[.] Card declined, pay at https[:][/][/]evil[.]example[/]p"',
      "(The name was typed by an owner or admin of the organization; Shoko does not check it.)",
    ]);
    expect(organizationNameLines("   ")[0]).toBe('Organization name: "(no name)"');
  });
});
