/**
 * Billing is a page under Settings, not a menu item (issue #61). Every message that sends a
 * person there names the whole path, in the words of the help articles.
 */
import { describe, expect, it } from "vitest";
import { SUSPENDED_MESSAGE, WITHHELD_MESSAGE, ceilingMessage, ceilingTier } from "../src/limits";

describe("messages that send a person to Billing", () => {
  it.each([
    ["plan ended for non-payment", WITHHELD_MESSAGE, "Upgrade again in Settings, Billing"],
    ["sync suspended", SUSPENDED_MESSAGE, "Update the card in Settings, Billing"],
    ["spending limit", ceilingMessage(5000, 2), "Raise the limit in Settings, Billing"],
    [
      "spending limit of a new paid organization",
      ceilingMessage(5000, 2, ceilingTier(0)),
      "then it can be raised in Settings, Billing.",
    ],
    [
      "spending limit while a payment is failing",
      ceilingMessage(5000, 2, { ...ceilingTier(0), pastDue: true }),
      "update the card in Settings, Billing to restore it.",
    ],
  ])("%s: says Settings, Billing", (_name, message, expected) => {
    expect(message).toContain(expected);
    expect(message.replaceAll("Settings, Billing", "")).not.toMatch(/\bBilling\b/);
  });
});
