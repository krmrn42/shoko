/**
 * Issue #279: no form can send what was typed into it in a URL, even when it is submitted
 * before the page has loaded its scripts. React's `onSubmit` handler, which sends the
 * values with `fetch`, runs only once the page has hydrated; before that (a slow
 * connection, a slow or blocked script) the browser submits the form itself, and a form
 * with no `method` submits by GET to the current URL with every named field in the query:
 * `GET /sign-in?email=...&password=...`. That puts a password, or a customer's API token
 * for a source, in the address bar, the history, a referrer and Cloud Run's request log.
 * With `method="post"` the browser sends the values in the body of a POST to the same
 * URL, and the page renders again with the fields empty.
 *
 * This reads the source of apps/web (its tests and written pages aside) and of @shoko/ui.
 * The rules:
 *  1. Every `<form>` declares `method="post"`, as a literal, and takes no spread props
 *     (`{...props}` could set the method). A form that has no named field at all, so
 *     that a native submit sends nothing, may instead be listed in NOTHING_TO_SEND with
 *     its reason; the check holds it to having no `name` anywhere inside.
 *  2. No element sets `formMethod` to anything but a literal post: it overrides the form's
 *     method for the submit it makes. Any element, not only `<button>` and `<input>`:
 *     @shoko/ui's `Button` and `Input`, and `SubmitButton`, pass it on to the DOM.
 *  3. Nothing imports `next/form`: its `<Form action="/path">` navigates by GET with the
 *     fields in the query, by design.
 *
 * What it does not see, so do not do it: a form made with `createElement("form", ...)`,
 * a form rendered by another package than @shoko/ui, and a field added to a form listed
 * in NOTHING_TO_SEND through a component it renders (only `name` written in the form's
 * own JSX is seen).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const UI = fileURLToPath(new URL("../../../packages/ui/src", import.meta.url));

/**
 * Forms with no named field, by file under apps/web: a native submit of one sends no value,
 * whatever its method. Each needs its reason.
 */
const NOTHING_TO_SEND: Record<string, string> = {
  // The pricing calculator: its inputs are controlled and unnamed, and it holds no personal
  // data or secret (#279, out of scope by triage).
  "app/(marketing)/pricing/calculator.tsx": "controlled, unnamed inputs; nothing personal",
};

/**
 * The forms of #279: every form that takes a password, an address or a source's API token.
 * ActionForm is the dashboard's one form, under change password, the password proof in
 * "Ways to sign in" and a source's credential.
 */
const IN_SCOPE = [
  "app/(auth)/sign-in/sign-in-form.tsx",
  "app/(auth)/sign-up/sign-up-form.tsx",
  "app/(auth)/forgot-password/forgot-password-form.tsx",
  "app/(auth)/reset-password/reset-password-form.tsx",
  "app/(auth)/choose-password/choose-password-form.tsx",
  "app/(app)/app/_components/action.tsx",
];

interface Finding {
  /** The element, as `form` or `button`, with its line. */
  at: string;
  /** Null when the element keeps to the rules. */
  problem: string | null;
}

type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

/** The literal text of an attribute's value: `"x"`, `{"x"}`, `{`x`}`; else undefined. */
function literal(attribute: ts.JsxAttribute): string | undefined {
  const value = attribute.initializer;
  if (!value) return undefined;
  if (ts.isStringLiteral(value)) return value.text;
  if (ts.isJsxExpression(value) && value.expression) {
    const expression = value.expression;
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      return expression.text;
    }
  }
  return undefined;
}

function attribute(element: Element, name: string): ts.JsxAttribute | undefined {
  return element.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name,
  );
}

/** Whether any element inside `node` (the form's own JSX) has a `name` attribute. */
function hasNamedField(node: ts.Node): boolean {
  let found = false;
  const visit = (child: ts.Node) => {
    if (found) return;
    if ((ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) && child !== node) {
      if (attribute(child, "name")) found = true;
    }
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node.parent && ts.isJsxElement(node.parent) ? node.parent : node, visit);
  return found;
}

/** Every form, `formMethod` and `next/form` import in one file's source, judged. */
function formsIn(source: string, fileName = "x.tsx", nothingToSend = false): Finding[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: Finding[] = [];
  const line = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === "next/form"
    ) {
      found.push({
        at: `import of next/form:${line(node)}`,
        problem: 'next/form submits by GET with the fields in the URL; use <form method="post">',
      });
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file);
      if (tag === "form") found.push({ at: `form:${line(node)}`, problem: judgeForm(node) });
      // Any element, ours or the DOM's: Button, SubmitButton and Input pass it on.
      const override = node.attributes.properties.find(
        (property): property is ts.JsxAttribute =>
          ts.isJsxAttribute(property) && property.name.getText(file).toLowerCase() === "formmethod",
      );
      if (override) {
        found.push({
          at: `${tag}:${line(node)}`,
          problem:
            literal(override)?.toLowerCase() === "post"
              ? null
              : 'formMethod other than a literal "post" can submit this form by GET',
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  const judgeForm = (form: Element): string | null => {
    if (form.attributes.properties.some(ts.isJsxSpreadAttribute)) {
      return 'spread props on a form can set its method; write method="post" and the props out';
    }
    const method = attribute(form, "method");
    if (method && literal(method)?.toLowerCase() === "post") return null;
    if (nothingToSend && !method && !hasNamedField(form)) return null;
    if (nothingToSend && hasNamedField(form)) {
      return 'listed in NOTHING_TO_SEND but a field inside has a name: declare method="post"';
    }
    return method
      ? 'method is not a literal "post": a native submit could put the fields in the URL'
      : "no method: submitted before hydration it is a GET with every named field in the URL";
  };

  visit(file);
  return found;
}

function sourceFiles(dir: string, top = true): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (["node_modules", ".next"].includes(entry.name)) return [];
    // The tests and the written pages, at the top of the app only.
    if (top && ["test", "content"].includes(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, false);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

/** Every finding in apps/web and @shoko/ui, by file relative to apps/web. */
function scan(): Map<string, Finding[]> {
  const all = new Map<string, Finding[]>();
  for (const path of [...sourceFiles(WEB), ...sourceFiles(UI, false)]) {
    const name = relative(WEB, path);
    const findings = formsIn(readFileSync(path, "utf8"), path, name in NOTHING_TO_SEND);
    if (findings.length > 0) all.set(name, findings);
  }
  return all;
}

describe("the check itself", () => {
  it.each([
    ["no method", `<form onSubmit={submit}><input name="password" /></form>`],
    ["method get", `<form method="get"><input name="password" /></form>`],
    ["method GET", `<form method="GET"><input name="password" /></form>`],
    ["a method from an expression", `<form method={method}><input name="password" /></form>`],
    ["spread props", `<form {...props} method="post"><input name="password" /></form>`],
    ["a self-closing form", `<form onSubmit={submit} />`],
    [
      "a button that overrides the method",
      `<form method="post"><input name="token" /><button formMethod="get">Go</button></form>`,
    ],
    [
      "an input that overrides the method",
      `<form method="post"><input type="submit" formMethod={m} /></form>`,
    ],
    // Review of PR #281: @shoko/ui's Button and Input, and SubmitButton, pass formMethod on
    // to the DOM, and Chromium without JavaScript then sent GET ...?password=.
    [
      "a Button that overrides the method",
      `<form method="post"><Input name="password" /><Button type="submit" formMethod="get">Go</Button></form>`,
    ],
    [
      "a SubmitButton that overrides the method",
      `<form method="post"><TextField name="credential" /><SubmitButton pending={false} formMethod="get">Go</SubmitButton></form>`,
    ],
    [
      "an Input that overrides the method",
      `<form method="post"><Input name="password" /><Input type="submit" formMethod="get" /></form>`,
    ],
    [
      "formmethod written in lower case",
      `<form method="post"><input name="password" /><button formmethod="get">Go</button></form>`,
    ],
    ["next/form", `import Form from "next/form"; <Form action="/search"><input name="q" /></Form>`],
    [
      "a new credential form wrapped like ActionForm",
      `function TokenForm({ children }) { return <form onSubmit={run}>{children}</form>; }`,
    ],
  ])("refuses %s", (_, source) => {
    const findings = formsIn(source);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.some((finding) => finding.problem !== null)).toBe(true);
  });

  it.each([
    ["method post", `<form method="post" onSubmit={submit}><input name="password" /></form>`],
    ["method POST", `<form method="POST"><input name="password" /></form>`],
    ['method {"post"}', `<form method={"post"}><input name="password" /></form>`],
    [
      "a post override",
      `<form method="post"><input name="token" /><button formMethod="post">Go</button></form>`,
    ],
    [
      "a post override on a Button",
      `<form method="post"><Input name="token" /><Button formMethod="post">Go</Button></form>`,
    ],
  ])("accepts %s", (_, source) => {
    const findings = formsIn(source);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.problem === null)).toBe(true);
  });

  it("lets a form listed as having nothing to send go without a method, while nothing inside has a name", () => {
    expect(
      formsIn(`<form onSubmit={stop}><Input value={n} onChange={set} /></form>`, "x.tsx", true),
    ).toEqual([{ at: "form:1", problem: null }]);
    expect(
      formsIn(`<form onSubmit={stop}><Input name="seats" value={n} /></form>`, "x.tsx", true)[0]
        ?.problem,
    ).toContain("NOTHING_TO_SEND");
    expect(formsIn(`<form {...props}></form>`, "x.tsx", true)[0]?.problem).toContain("spread");
  });

  it("ignores components named like a form and elements without formMethod", () => {
    expect(formsIn(`<FormField name="x" /><button type="submit">Go</button>`)).toEqual([]);
  });
});

describe("forms in apps/web and @shoko/ui", () => {
  const found = scan();

  it.each(IN_SCOPE)("%s submits by POST, never with its fields in the URL", (file) => {
    const findings = found.get(file) ?? [];
    expect(findings.filter((finding) => finding.at.startsWith("form:")).length).toBeGreaterThan(0);
    expect(findings.filter((finding) => finding.problem !== null)).toEqual([]);
  });

  it("no form anywhere can be submitted natively by GET", () => {
    const problems = [...found].flatMap(([file, findings]) =>
      findings
        .filter((finding) => finding.problem !== null)
        .map((finding) => `${file} ${finding.at}: ${finding.problem}`),
    );
    expect(problems).toEqual([]);
  });

  it("every form listed as having nothing to send is still there", () => {
    for (const file of Object.keys(NOTHING_TO_SEND)) {
      expect(found.get(file)?.some((finding) => finding.at.startsWith("form:"))).toBe(true);
    }
  });

  it("finds the forms it is meant to (the scan reads the app)", () => {
    const forms = [...found.values()].flat().filter((finding) => finding.at.startsWith("form:"));
    expect(forms.length).toBeGreaterThanOrEqual(
      IN_SCOPE.length + Object.keys(NOTHING_TO_SEND).length,
    );
  });
});
