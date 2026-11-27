/**
 * Third-party marks (D21a, issue #86): the Google sign-in button is Google's standard
 * button, to the numbers of https://developers.google.com/identity/branding-guidelines
 * (read 2026-11-26), drawn from files in this repository only. Its look in a browser is
 * proven by the journey screenshots; this file holds what must not drift: the element, its
 * name, the specification's values and the provenance of the assets.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GOOGLE_SIGN_IN_LABELS, GoogleSignInButton } from "../src/components/third-party";

const src = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));
const css = readFileSync(src("third-party.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the rule whose selector list is exactly `selector`. */
function block(selector: string): string {
  const at = rules.indexOf(`${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return rules.slice(at, rules.indexOf("}", at));
}

describe("the Google sign-in button", () => {
  it("is a real button named by its visible words, the mark hidden from the name", () => {
    const html = renderToStaticMarkup(createElement(GoogleSignInButton));
    expect(html).toBe(
      '<button type="button" class="google-button">' +
        '<span class="google-button-g" aria-hidden="true"></span>' +
        '<span class="google-button-label">Continue with Google</span>' +
        "</button>",
    );
  });

  it("offers only the wordings Google allows", () => {
    expect([...GOOGLE_SIGN_IN_LABELS]).toEqual([
      "Continue with Google",
      "Sign in with Google",
      "Sign up with Google",
    ]);
    for (const label of GOOGLE_SIGN_IN_LABELS) {
      expect(renderToStaticMarkup(createElement(GoogleSignInButton, { label }))).toContain(
        `>${label}</span>`,
      );
    }
  });

  it("cannot be restyled or relabelled by a caller, and keeps the caller's behaviour", () => {
    const html = renderToStaticMarkup(
      createElement(GoogleSignInButton, {
        disabled: true,
        theme: "neutral",
        // What a caller might try: none of it reaches the element.
        ...({ className: "bg-fg", style: { color: "red" }, children: "Google" } as object),
      }),
    );
    expect(html).toContain('class="google-button"');
    expect(html).toContain('data-google-theme="neutral"');
    expect(html).toContain("disabled");
    expect(html).not.toContain("bg-fg");
    expect(html).not.toContain("style=");
    expect(html).toContain(">Continue with Google</span>");
  });

  it("has Google's light theme: white fill, #747775 stroke 1px inside, #1F1F1F text", () => {
    const light = block(".google-button");
    expect(light).toContain("background: #ffffff;");
    expect(light).toContain("border: 1px solid #747775;");
    expect(light).toContain("color: #1f1f1f;");
    expect(light).toContain("box-sizing: border-box;");
  });

  it("has Google's dark theme, on a dark page and when asked for: #131314, #8E918F, #E3E3E3", () => {
    const dark = "border-color: #8e918f;\n  background: #131314;\n  color: #e3e3e3;";
    // Shoko's dark theme chosen by the person, and Google's dark theme chosen by the caller.
    expect(
      block(
        ':root[data-theme="dark"] .google-button:not([data-google-theme]),\n.google-button[data-google-theme="dark"]',
      ),
    ).toContain(dark);
    // Shoko's dark theme taken from the system.
    const system = rules.slice(rules.indexOf("@media (prefers-color-scheme: dark)"));
    expect(system).toContain(
      ':root:not([data-theme="light"]) .google-button:not([data-google-theme]) {',
    );
    expect(system.slice(0, system.indexOf("}"))).toContain(dark.replaceAll("\n  ", "\n    "));
  });

  it("has Google's neutral theme: #F2F2F2 fill, no stroke", () => {
    const neutral = block('.google-button[data-google-theme="neutral"]');
    expect(neutral).toContain("background: #f2f2f2;");
    expect(neutral).toContain("border: 0;");
    expect(neutral).toContain("padding: 0 12px;");
  });

  it("has Google's measures: 40 high, radius 4, 12 | logo 20 | 10 | text | 12, Google Sans Medium 14/20", () => {
    const button = block(".google-button");
    expect(button).toContain("height: 40px;");
    expect(button).toContain("border-radius: 4px;");
    // 12px from the outer edge: 11px of padding and the 1px stroke.
    expect(button).toContain("padding: 0 11px;");
    expect(button).toContain("gap: 10px;");
    expect(button).toContain('font-family: "Google Sans"');
    expect(button).toContain("font-size: 14px;");
    expect(button).toContain("font-weight: 500;");
    expect(button).toContain("line-height: 20px;");
    const logo = block(".google-button-g");
    expect(logo).toContain("width: 20px;");
    expect(logo).toContain("height: 20px;");
    // Never stretched: the image keeps its own proportions inside the 20px box.
    expect(logo).toContain("center / contain no-repeat");
  });

  it("looks the same while waiting, hovered or pressed: no state restyles the mark", () => {
    expect(block(".google-button:disabled").trim().split("\n").slice(1).join("").trim()).toBe(
      "cursor: progress;",
    );
    expect(rules).not.toMatch(/\.google-button[^,{]*:(hover|active)/);
  });

  it("draws from files in the repository only", () => {
    const urls = [...rules.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1] ?? "");
    expect(urls).toEqual([
      '"./third-party/google/google-sans-medium-latin.woff2"',
      '"./third-party/google/g-logo.png"',
    ]);
    expect(rules).not.toMatch(/https?:|\/\/|@import/);
    for (const url of urls) expect(existsSync(src(url.slice(3, -1)))).toBe(true);
  });

  it("uses Google's own G, byte for byte, and ships the font's licence", () => {
    // https://developers.google.com/static/identity/images/g-logo.png, fetched 2026-11-26.
    const logo = readFileSync(src("third-party/google/g-logo.png"));
    expect(createHash("sha256").update(logo).digest("hex")).toBe(
      "d1ce9c2af0b10a7333abc99bc706f9a6a199e5b65bf3e3009624f076b8638e6a",
    );
    expect(readFileSync(src("third-party/google/OFL.txt"), "utf8")).toContain(
      "The Google Sans Project Authors",
    );
  });
});
