/**
 * D25: the one form names are compared in. Everything that decides whether two names are
 * the same, or whether a name ends in a tag, is derived from `nameKey`; these are its
 * promises.
 */
import { describe, expect, it } from "vitest";
import { nameKey, tagAtEnd, withoutBrackets } from "../src/names";

describe("nameKey", () => {
  it("is the same for names a reader cannot tell apart", () => {
    const same: Array<[string, string]> = [
      ["Acme/Notes", "acme/NOTES"],
      ["Acme/Notes", "Ａcme/Notes"], // a full-width A
      ["Acme  Notes", " Acme Notes "],
      ["Acme Notes", "Acme Notes"],
      ["❤️", "❤"], // a variation selector
      ["می‌خ", "میخ"], // a non-joiner
      ["\u{1F468}‍\u{1F469}", "\u{1F468}\u{1F469}"],
      ["office", "oﬃce"], // a ligature
      ["a", "a͏"], // combining grapheme joiner
      ["a", "a᠋"], // Mongolian free variation selector
      ["a", "a​⁠﻿­"],
      ["a", "a\u{E0041}\u{E0100}"], // a tag character, a variation selector supplement
      ["ab", "aㅤb"], // Hangul filler
      ["ab", "a⠀b"], // blank braille
      ["ab", "a\u0000‮b"], // control, override, private use
      ["[sp-1]", "［sp-1］"], // full-width brackets
      ["[sp-1]", "﹇sp-1﹈"], // presentation forms of the brackets
    ];
    for (const [a, b] of same) expect(nameKey(b), JSON.stringify(b)).toBe(nameKey(a));
  });

  it("differs for names that read differently", () => {
    expect(nameKey("Notes A")).not.toBe(nameKey("Notes B"));
    expect(nameKey("Notes")).not.toBe(nameKey("Notes [sp-1]"));
    expect(nameKey("می")).not.toBe(nameKey("میخ"));
    // Brackets of other shapes are other characters.
    expect(nameKey("【sp-1】")).not.toBe(nameKey("[sp-1]"));
    expect(nameKey("")).toBe("");
  });
});

describe("tagAtEnd", () => {
  it("finds a closing group in square brackets, in whatever form it was written", () => {
    for (const name of [
      "Meeting notes [sp-1]",
      "Meeting notes [SP-1]",
      "Meeting notes [ sp-1 ]  ",
      "Meeting notes ［sp-1］",
      "Meeting notes ﹇sp-1﹈",
      "Meeting notes [sp-1]️",
      "Meeting notes [sp-1]︀͏᠋",
      "Meeting notes [sp-1​]‍⁠",
      "Meeting notes [s­p-1] ",
      "Meeting notes [sp-1]\u{E007F}",
    ]) {
      expect(tagAtEnd(name), JSON.stringify(name)).toBe("sp-1");
    }
    expect(tagAtEnd("a [x] [y]")).toBe("y");
    expect(tagAtEnd("[]")).toBe("");
  });

  it("finds none where the name does not end in one", () => {
    for (const name of [
      "Meeting notes",
      "Notes (sp-1)",
      "Notes [sp-1] v2",
      "Notes sp-1]",
      "]",
      "",
    ]) {
      expect(tagAtEnd(name), name).toBeNull();
    }
  });

  it("agrees with nameKey: names with one key end in the same tag", () => {
    const variants = ["x [a]", "X ［A］", "x [a]️", " x  [a] "];
    expect(new Set(variants.map(nameKey)).size).toBe(1);
    expect(new Set(variants.map(tagAtEnd))).toEqual(new Set(["a"]));
  });
});

describe("withoutBrackets", () => {
  it("leaves no character that is a square bracket in the compared form", () => {
    expect(withoutBrackets("A] [sp-1")).toBe("A sp-1");
    expect(withoutBrackets("A］ ［sp-1")).toBe("A sp-1");
    expect(withoutBrackets("A﹈﹇b")).toBe("A b");
    expect(withoutBrackets("in Engineering")).toBe("in Engineering");
    expect(withoutBrackets("[]")).toBe("");
    for (const text of ["A] [sp-1", "［x］", "a﹇b"]) {
      expect(nameKey(withoutBrackets(text))).not.toMatch(/[[\]]/);
    }
  });
});
