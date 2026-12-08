import { describe, expect, it } from "vitest";
import { changelog } from "../app/(marketing)/_lib/changelog";

// /changelog renders each entry's date as <time dateTime>, its title as a heading and each
// body string as a plain paragraph (apps/web/app/(marketing)/changelog/page.tsx).

describe("changelog", () => {
  it("dates every entry with a real UTC calendar day", () => {
    for (const { date } of changelog) {
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(date);
    }
  });

  it("lists entries newest first", () => {
    const dates = changelog.map((e) => e.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("gives each entry a distinct date and title, the page's key", () => {
    const keys = changelog.map((e) => `${e.date} ${e.title}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("writes each paragraph as plain text, since the page renders no markdown", () => {
    for (const { title, body } of changelog) {
      expect(title.trim()).not.toBe("");
      expect(body.length).toBeGreaterThan(0);
      for (const p of body) {
        expect(p.trim()).not.toBe("");
        expect(p).not.toMatch(/`|\*\*|\]\(/);
      }
    }
  });

  it("types no price: prices live on the pricing page", () => {
    for (const { title, body } of changelog) {
      for (const text of [title, ...body]) expect(text).not.toMatch(/[$€£]\s?\d/);
    }
  });
});
