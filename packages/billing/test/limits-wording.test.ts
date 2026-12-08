/**
 * Billing is a page under Settings, not a menu item (issue #61). Every message that sends a
 * person there names the whole path, in the words of the help articles.
 */
import { describe, expect, it } from "vitest";
import {
  CANCELLED_WITHHELD_MESSAGE,
  SUSPENDED_MESSAGE,
  WITHHELD_MESSAGE,
  freeCapMessage,
} from "../src/limits";

describe("messages that send a person to Billing", () => {
  it.each([
    ["plan ended for non-payment", WITHHELD_MESSAGE, "Upgrade again in Settings, Billing"],
    ["sync suspended", SUSPENDED_MESSAGE, "Update the card in Settings, Billing"],
    [
      "a cancelled team's library over the free plan (D33, once switched on)",
      CANCELLED_WITHHELD_MESSAGE,
      "Subscribe again in Settings, Billing",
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
    // As merged, paid plans are not on sale: the message offers only what can be done.
    expect(freeCapMessage(1, true)).toBe(
      "The free plan's 100 MB of indexed text is full across the free organizations created by the same person, so this sync did not add 1 new or grown document. Everything already indexed stays searchable, and deletions and changes that fit are still applied. To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams. The next sync adds what fits.",
    );
  });
});
