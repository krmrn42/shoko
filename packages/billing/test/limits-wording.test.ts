/**
 * Billing is a page under Settings, not a menu item (issue #61). Every message that sends a
 * person there names the whole path, in the words of the help articles.
 */
import { describe, expect, it } from "vitest";
import {
  SUSPENDED_MESSAGE,
  WITHHELD_MESSAGE,
  ceilingMessage,
  ceilingTier,
  freeCapMessage,
} from "../src/limits";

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

describe("the free plan's full message (#350)", () => {
  it("offers the upgrade only while paid plans can be bought", () => {
    expect(freeCapMessage(2, false, true)).toBe(
      "The free plan's 100 MB of indexed text is full for your organization, so this sync did not add 2 new or grown documents. Everything already indexed stays searchable, and deletions and changes that fit are still applied. To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams, or upgrade to a paid plan. The next sync adds what fits.",
    );
    // As merged, paid plans are on sale (#350): the upgrade is offered.
    expect(freeCapMessage(1, true)).toBe(freeCapMessage(1, true, true));
    // Not on sale: the message offers only what can be done.
    expect(freeCapMessage(1, true, false)).toBe(
      "The free plan's 100 MB of indexed text is full across the free organizations created by the same person, so this sync did not add 1 new or grown document. Everything already indexed stays searchable, and deletions and changes that fit are still applied. To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams. The next sync adds what fits.",
    );
  });
});
