/**
 * Third-party marks (D21a, issue #86): the Google sign-in button follows
 * https://developers.google.com/identity/branding-guidelines (read 2026-11-26): the written
 * custom-button specification for the default state, and the page's own HTML and CSS snippet
 * (`gsi-material-button`) for the wide layout and the states. It is drawn from files in this
 * repository only. Its look in a browser is proven by the journey screenshots; this file
 * holds what must not drift: the element, its name, Google's values and the provenance of the
 * assets.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GOOGLE_SIGN_IN_LABELS, GoogleSignInButton } from "../src/components/third-party";

const src = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));
const sha256 = (path: string) =>
  createHash("sha256")
    .update(readFileSync(src(path)))
    .digest("hex");
const css = readFileSync(src("third-party.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the rule whose selector list is exactly `selector`, one per entry. */
function block(selector: string, from = rules): string[] {
  const at = from.indexOf(`${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  const open = at + selector.length + 2;
  return from
    .slice(open, from.indexOf("}", open))
    .split(";")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const DARK = [
  "--google-fill: #131314",
  "--google-stroke: #8e918f",
  "--google-text: #e3e3e3",
  "--google-state: #ffffff",
  "--google-disabled-fill: #13131461",
  "--google-disabled-stroke: #8e918f1f",
  "--google-disabled-state: #e3e3e31f",
];

describe("the Google sign-in button: the element", () => {
  it("is a real button named by its visible words, the mark hidden from the name", () => {
    expect(renderToStaticMarkup(createElement(GoogleSignInButton))).toBe(
      '<button type="button" class="google-button">' +
        '<span class="google-button-state"></span>' +
        '<span class="google-button-content">' +
        '<span class="google-button-g" aria-hidden="true"></span>' +
        '<span class="google-button-label">Continue with Google</span>' +
        "</span>" +
        "</button>",
    );
  });

  it("offers the wordings Google's page names, and no other", () => {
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

  it("passes on the caller's behaviour: disabled, aria-busy, theme, full width", () => {
    const html = renderToStaticMarkup(
      createElement(GoogleSignInButton, {
        disabled: true,
        "aria-busy": true,
        theme: "neutral",
        fill: true,
      }),
    );
    expect(html).toMatch(/^<button [^>]*disabled=""/);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-google-theme="neutral"');
    expect(html).toContain('data-google-width="fill"');
  });

  it("cannot be restyled or relabelled by a caller", () => {
    const html = renderToStaticMarkup(
      createElement(GoogleSignInButton, {
        // What a caller might try: none of it reaches the element.
        ...({ className: "bg-fg", style: { color: "red" }, children: "Google" } as object),
      }),
    );
    expect(html).toContain('class="google-button"');
    expect(html).not.toContain("bg-fg");
    expect(html).not.toContain("style=");
    expect(html).toContain(">Continue with Google</span>");
  });

  it("stays type=button whatever a caller passes, so it never submits the form beside it", () => {
    const html = renderToStaticMarkup(
      createElement(GoogleSignInButton, { ...({ type: "submit" } as object) }),
    );
    expect(html).toContain('type="button"');
    expect(html).not.toContain("submit");
  });

  it("cannot be renamed with aria-label or aria-labelledby: its name is its visible words", () => {
    const html = renderToStaticMarkup(
      createElement(GoogleSignInButton, {
        ...({ "aria-label": "Log in", "aria-labelledby": "elsewhere" } as object),
      }),
    );
    expect(html).not.toContain("aria-label");
    expect(html).not.toContain("Log in");
    expect(html).not.toContain("elsewhere");
  });
});

describe("the Google sign-in button: the written specification", () => {
  it("has Google's light theme: white fill, #747775 stroke 1px inside, #1F1F1F text", () => {
    const light = block(".google-button");
    expect(light).toEqual(
      expect.arrayContaining([
        "--google-fill: #ffffff",
        "--google-stroke: #747775",
        "--google-text: #1f1f1f",
        "background-color: var(--google-fill)",
        "border: 1px solid var(--google-stroke)",
        "color: var(--google-text)",
        "box-sizing: border-box",
      ]),
    );
  });

  it("has Google's dark theme, on a dark page and when asked for: #131314, #8E918F, #E3E3E3", () => {
    // Shoko's dark theme chosen by the person, and Google's dark theme chosen by the caller.
    expect(
      block(
        ':root[data-theme="dark"] .google-button:not([data-google-theme]),\n.google-button[data-google-theme="dark"]',
      ),
    ).toEqual(DARK);
    // Shoko's dark theme taken from the system.
    const system = rules.slice(rules.indexOf("@media (prefers-color-scheme: dark)"));
    expect(
      block(':root:not([data-theme="light"]) .google-button:not([data-google-theme])', system),
    ).toEqual(DARK);
  });

  it("has Google's neutral theme: #F2F2F2 fill, no stroke", () => {
    expect(block('.google-button[data-google-theme="neutral"]')).toEqual(
      expect.arrayContaining(["--google-fill: #f2f2f2", "border: 0", "padding: 0 12px"]),
    );
  });

  it("has Google's measures: 40 high, radius 4, 12 | logo 20 | 10 | text | 12, Google Sans Medium 14/20", () => {
    expect(block(".google-button")).toEqual(
      expect.arrayContaining([
        "height: 40px",
        "border-radius: 4px",
        // 12px from the outer edge: 11px of padding and the 1px stroke.
        "padding: 0 11px",
        'font-family: "Google Sans", Roboto, Arial, sans-serif',
        "font-size: 14px",
        "font-weight: 500",
        "line-height: 20px",
        "letter-spacing: 0",
      ]),
    );
    expect(block(".google-button-g")).toEqual(
      expect.arrayContaining([
        "width: 20px",
        "height: 20px",
        "margin-right: 10px",
        // Never stretched: the image keeps its own proportions inside the 20px box.
        'background: url("./third-party/google/g-logo.png") center / contain no-repeat',
      ]),
    );
  });
});

describe("the Google sign-in button: Google's snippet (gsi-material-button)", () => {
  it("has the wide layout: up to 400px, never narrower than its content, logo left, label centred", () => {
    expect(block(".google-button")).toEqual(
      expect.arrayContaining([
        "width: auto",
        "min-width: min-content",
        "max-width: 400px",
        "text-align: center",
        "overflow: hidden",
      ]),
    );
    expect(block('.google-button[data-google-width="fill"]')).toEqual(["width: 100%"]);
    expect(block(".google-button-content")).toEqual(
      expect.arrayContaining([
        "display: flex",
        "align-items: center",
        "justify-content: space-between",
        "width: 100%",
        "height: 100%",
      ]),
    );
    expect(block(".google-button-label")).toEqual(
      expect.arrayContaining(["flex-grow: 1", "overflow: hidden", "text-overflow: ellipsis"]),
    );
  });

  it("looks disabled when disabled: fill and stroke per theme, logo and label at 38%", () => {
    expect(block(".google-button")).toEqual(
      expect.arrayContaining([
        "--google-disabled-fill: #ffffff61",
        "--google-disabled-stroke: #1f1f1f1f",
      ]),
    );
    expect(block('.google-button[data-google-theme="neutral"]')).toEqual(
      expect.arrayContaining([
        "--google-disabled-fill: #ffffff61",
        "--google-disabled-state: #1f1f1f1f",
      ]),
    );
    expect(block(".google-button:disabled")).toEqual([
      "border-color: var(--google-disabled-stroke)",
      "background-color: var(--google-disabled-fill)",
      "cursor: default",
    ]);
    expect(block(".google-button:disabled .google-button-state")).toEqual([
      "background-color: var(--google-disabled-state)",
    ]);
    expect(
      block(
        ".google-button:disabled .google-button-g,\n.google-button:disabled .google-button-label",
      ),
    ).toEqual(["opacity: 38%"]);
  });

  it("tints by a state layer: 8% hovered, 12% pressed or focused, in the theme's state colour", () => {
    expect(block(".google-button")).toContain("--google-state: #303030");
    expect(block('.google-button[data-google-theme="neutral"]')).toContain(
      "--google-state: #001d35",
    );
    expect(block(".google-button-state")).toEqual(
      expect.arrayContaining(["position: absolute", "opacity: 0", "transition: opacity 0.218s"]),
    );
    expect(block(".google-button:not(:disabled):hover .google-button-state")).toEqual([
      "background-color: var(--google-state)",
      "opacity: 8%",
    ]);
    expect(
      block(
        ".google-button:not(:disabled):active .google-button-state,\n.google-button:not(:disabled):focus .google-button-state",
      ),
    ).toEqual(["background-color: var(--google-state)", "opacity: 12%"]);
    expect(block(".google-button:not(:disabled):hover")).toEqual([
      "box-shadow: 0 1px 2px 0 rgba(60, 64, 67, 0.3), 0 1px 3px 1px rgba(60, 64, 67, 0.15)",
    ]);
  });

  it("keeps Shoko's keyboard focus ring: the snippet's outline: none is not taken", () => {
    expect(rules).not.toMatch(/outline/);
  });
});

describe("the Google sign-in button: assets", () => {
  it("draws from files in the repository only", () => {
    const urls = [...rules.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1] ?? "");
    expect(urls).toEqual([
      '"./third-party/google/google-sans-medium-latin.woff2"',
      '"./third-party/google/g-logo.png"',
    ]);
    expect(rules).not.toMatch(/https?:|\/\/|@import/);
    for (const url of urls) expect(existsSync(src(url.slice(3, -1)))).toBe(true);
  });

  it("uses Google's own G, byte for byte", () => {
    // https://developers.google.com/static/identity/images/g-logo.png, fetched 2026-11-26.
    expect(sha256("third-party/google/g-logo.png")).toBe(
      "d1ce9c2af0b10a7333abc99bc706f9a6a199e5b65bf3e3009624f076b8638e6a",
    );
  });

  it("ships the font's licence and Google's trademark terms for it, as upstream has them", () => {
    expect(readFileSync(src("third-party/google/OFL.txt"), "utf8")).toContain(
      "The Google Sans Project Authors",
    );
    // github.com/google/fonts, ofl/googlesans/TRADEMARKS.md, fetched 2026-11-26.
    expect(sha256("third-party/google/TRADEMARKS.md")).toBe(
      "215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1",
    );
  });
});
