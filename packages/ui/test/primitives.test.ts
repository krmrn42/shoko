/**
 * Controls that state a choice do not let the browser put a remembered choice back into
 * them (journey test of PR #94, F2): a page shown again from history showed the old
 * organization in its select while the rest of the page, and what Allow sent, named the new
 * one.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Checkbox, Select } from "../src/components/primitives";

describe("form restoration", () => {
  it("is off for a select, unless the caller asks for it", () => {
    expect(renderToStaticMarkup(createElement(Select, { name: "role" }))).toContain(
      '<select class="',
    );
    expect(renderToStaticMarkup(createElement(Select, { name: "role" }))).toContain(
      'autoComplete="off"',
    );
    expect(
      renderToStaticMarkup(createElement(Select, { name: "country", autoComplete: "country" })),
    ).toContain('autoComplete="country"');
  });

  it("is off for a checkbox", () => {
    expect(renderToStaticMarkup(createElement(Checkbox, { name: "everyone" }))).toContain(
      'autoComplete="off"',
    );
  });
});
