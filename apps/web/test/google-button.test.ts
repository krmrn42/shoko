/**
 * "Continue with Google" while it waits for the trip to Google (issue #86): what the person
 * and a screen reader are told, and that a second activation sends nothing. The view is
 * rendered as the server renders it; the click itself is driven in the journey.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GoogleButtonView } from "../app/(auth)/google-button-view";
import { singleFlight } from "../lib/google-sign-in";

const view = (props: { pending: boolean; error: string | null }) =>
  renderToStaticMarkup(createElement(GoogleButtonView, { ...props, onClick: () => {} }));
const button = (html: string) => /<button[^>]*>/.exec(html)?.[0] ?? "";
const status = (html: string) => /<p role="status"[^>]*>(.*?)<\/p>/.exec(html)?.[1];

describe("Continue with Google, waiting", () => {
  it("at rest: enabled, not busy, an empty status line already on the page", () => {
    const html = view({ pending: false, error: null });
    expect(button(html)).not.toContain("disabled");
    expect(button(html)).toContain('aria-busy="false"');
    // A live region is announced only if it was there before its text arrived.
    expect(status(html)).toBe("");
    expect(html).toContain(">Continue with Google</span>");
  });

  it("on the way to Google: disabled, busy, the same words, and the status line says so", () => {
    const html = view({ pending: true, error: null });
    expect(button(html)).toContain('disabled=""');
    expect(button(html)).toContain('aria-busy="true"');
    expect(html).toContain(">Continue with Google</span>");
    expect(status(html)).toBe("Going to Google");
  });

  it("the status line is laid over the gap under the button, so the form does not move", () => {
    const html = view({ pending: true, error: null });
    expect(html).toMatch(/<p role="status" class="[^"]*\babsolute\b[^"]*\btop-full\b/);
    expect(html).toMatch(/<div class="relative [^"]*">\s*<button/);
  });

  it("spans the form up to Google's width, in the page's theme", () => {
    const html = view({ pending: false, error: null });
    expect(button(html)).toContain('data-google-width="fill"');
    expect(button(html)).not.toContain("data-google-theme");
  });

  it("when Google could not be reached: the error above, the button usable again", () => {
    const html = view({ pending: false, error: "Could not reach Google. Try again." });
    expect(html.indexOf("Could not reach Google. Try again.")).toBeGreaterThan(-1);
    expect(html.indexOf("Could not reach Google. Try again.")).toBeLessThan(
      html.indexOf("<button"),
    );
    expect(button(html)).not.toContain("disabled");
    expect(status(html)).toBe("");
  });
});

describe("one trip to Google at a time", () => {
  it("a second activation while the first is under way does not start", () => {
    const flight = singleFlight();
    expect(flight.start()).toBe(true);
    expect(flight.start()).toBe(false);
    expect(flight.start()).toBe(false);
  });

  it("after a failure the person can try again, once", () => {
    const flight = singleFlight();
    expect(flight.start()).toBe(true);
    flight.finish();
    expect(flight.start()).toBe(true);
    expect(flight.start()).toBe(false);
  });

  it("two buttons do not block each other", () => {
    const [a, b] = [singleFlight(), singleFlight()];
    expect(a.start()).toBe(true);
    expect(b.start()).toBe(true);
  });
});
