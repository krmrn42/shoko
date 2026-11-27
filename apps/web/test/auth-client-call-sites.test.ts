/**
 * Every call of the browser auth client in apps/web reads `error` before anything else
 * happens (kb/dev-guide.md, "A form never stays busy, and never reports a success it did
 * not get"). The client's calls do not reject when the server answers with an error or
 * cannot be reached: a caller that ignores the answer carries on as if it had succeeded
 * (third review of PR #94: Sign out went to the sign-in page with the session still good).
 *
 * This reads the source. The rules:
 *  1. `authClient` is imported under its own name, and from the client module only it and
 *     the module's constants are imported.
 *  2. `authClient` appears only as the start of a call, `authClient.a.b(...)`: not assigned
 *     to another name, not taken apart, not passed on, not cast, not reached with `?.` or
 *     `[...]`, and a method of it is not handed over uncalled.
 *  3. Each call is `const { ..., error } = await authClient.a.b(...)`, where the name bound
 *     to `error` does not start with an underscore (the linter lets such a name go unused)
 *     and is read at least once afterwards, a bare `void name;` not counting.
 *
 *  4. No file under `app/(auth)`, and no file anywhere that uses the client, reads a
 *     `message`: not `x.message`, not `x["message"]`, not `const { message } = x`. What a
 *     person is shown comes from `wordsFor` and `reasonFor` of the client module, so that
 *     neither a server's text for a failure that is not its answer ("Internal server error")
 *     nor Better Auth's developer wording ("Invalid request body.") is shown. This holds
 *     for a form that does its own `fetch` too.
 *
 * Allowed besides: the client's hooks (`authClient.useSession()`, any `authClient.useX()`),
 * which return state and not an answer to read, and types taken from it
 * (`typeof authClient.$Infer...`).
 *
 * What it does not see, so do not do it. About where the client is: a call reached through
 * a dynamic `import()`; the client re-exported from another module of ours under a new name
 * and imported from there; a client made with `createAuthClient` somewhere else; another
 * package's wrapper around it; anything outside apps/web, and inside it the top-level
 * folders `test` and `content`. About `error`: a variable of the same name in a nested
 * function that hides it (a read of that one counts); and whether what the code does with
 * `error` is right, which is the reviewer's and the component tests' part.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_MODULE = "@shoko/auth/client";
/** What a file may take from the client module: the client itself, and its constants. */
const ALLOWED_IMPORTS = [
  "authClient",
  "SERVER_UNREACHABLE",
  "SERVER_UNREACHABLE_MESSAGE",
  "isServerAnswer",
  "reasonFor",
  "wordsFor",
  "ClientError",
];

interface Finding {
  call: string;
  problem: string | null;
}

/** Whether `name` is read inside `scope` after `from`, other than as a bare `void name`. */
function isRead(scope: ts.Node, name: string, from: number, file: ts.SourceFile): boolean {
  let read = false;
  const visit = (node: ts.Node) => {
    if (read) return;
    if (ts.isIdentifier(node) && node.text === name && node.getStart(file) > from) {
      const parent = node.parent;
      const isName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) ||
        (ts.isVariableDeclaration(parent) && parent.name === node) ||
        (ts.isParameter(parent) && parent.name === node);
      // Mentions that decide nothing: `void error`, `typeof error`, a bare `error;`, and
      // `error = ...` (writing to it).
      const idle =
        ts.isVoidExpression(parent) ||
        ts.isTypeOfExpression(parent) ||
        ts.isExpressionStatement(parent) ||
        (ts.isBinaryExpression(parent) &&
          parent.left === node &&
          parent.operatorToken.kind === ts.SyntaxKind.EqualsToken);
      if (!isName && !idle) read = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return read;
}

/** The auth-client uses in one source text, each with what is wrong with it, if anything. */
function clientCalls(source: string, fileName = "x.tsx"): Finding[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: Finding[] = [];
  /** Where rule 4 holds: the auth pages, and any file that uses the client. */
  const showsToPeople =
    /[\\/]app[\\/]\(auth\)[\\/]/.test(fileName) ||
    /from\s+["']@shoko\/auth\/client["']/.test(source);
  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === CLIENT_MODULE
    ) {
      const bindings = node.importClause?.namedBindings;
      const elements = bindings && ts.isNamedImports(bindings) ? [...bindings.elements] : null;
      if (!elements || node.importClause?.name) {
        found.push({ call: "import", problem: "import the client by name: { authClient }" });
      }
      for (const element of elements ?? []) {
        const imported = (element.propertyName ?? element.name).text;
        if (!ALLOWED_IMPORTS.includes(imported)) {
          found.push({
            call: `import { ${imported} }`,
            problem: "call the client as authClient.x(), so this check sees it",
          });
        } else if (element.propertyName) {
          found.push({
            call: `import { ${imported} as ${element.name.text} }`,
            problem: "import it under its own name, so this check sees its calls",
          });
        }
      }
      return;
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === CLIENT_MODULE
    ) {
      found.push({ call: "export from", problem: "do not pass the client module on" });
      return;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require" &&
      node.arguments.some((a) => ts.isStringLiteral(a) && a.text === CLIENT_MODULE)
    ) {
      found.push({ call: "require", problem: "import the client by name: { authClient }" });
      return;
    }
    const readsMessage =
      (ts.isPropertyAccessExpression(node) && node.name.text === "message") ||
      (ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "message") ||
      (ts.isBindingElement(node) &&
        ts.isObjectBindingPattern(node.parent) &&
        (node.propertyName ?? node.name).getText(file) === "message");
    if (readsMessage && showsToPeople) {
      found.push({
        call: node.getText(file),
        problem: "do not show a raw message: use wordsFor or reasonFor of the client module",
      });
    }
    if (ts.isIdentifier(node) && node.text === "authClient") {
      // A type taken from the client is not a call.
      if (ts.isTypeQueryNode(node.parent) || ts.isQualifiedName(node.parent)) return;
      // The whole chain authClient.a.b, and what is done with it.
      let chain: ts.Expression = node;
      let plain = true;
      while (ts.isPropertyAccessExpression(chain.parent) && chain.parent.expression === chain) {
        if (chain.parent.questionDotToken) plain = false;
        chain = chain.parent;
      }
      const call =
        ts.isCallExpression(chain.parent) && chain.parent.expression === chain
          ? chain.parent
          : null;
      const text = chain.getText(file);
      // A hook returns state to render, not an answer to read.
      if (
        plain &&
        call &&
        ts.isPropertyAccessExpression(chain) &&
        /^use[A-Z]/.test(chain.name.text)
      ) {
        found.push({ call: text, problem: null });
        return;
      }
      if (!plain || chain === node || !call || call.questionDotToken) {
        found.push({
          call: chain === node ? `authClient in ${node.parent.getText(file).slice(0, 60)}` : text,
          problem: "use the client only as authClient.a.b(...): this check follows nothing else",
        });
        return;
      }
      const awaited = ts.isAwaitExpression(call.parent) ? call.parent : null;
      const declaration =
        awaited && ts.isVariableDeclaration(awaited.parent) ? awaited.parent : null;
      const binding =
        declaration && ts.isObjectBindingPattern(declaration.name)
          ? declaration.name.elements.find(
              (e) => (e.propertyName ?? e.name).getText(file) === "error" && !e.dotDotDotToken,
            )
          : undefined;
      let problem: string | null = null;
      if (!awaited) problem = "is not awaited where it is called";
      else if (!binding || !declaration || !ts.isIdentifier(binding.name)) {
        problem = "its answer is not read: write const { error } = await ...";
      } else if (binding.name.text.startsWith("_")) {
        problem = "error is bound to a name the linter lets go unused: give it a real name";
      } else {
        let scope: ts.Node = declaration;
        while (scope.parent && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) {
          scope = scope.parent;
        }
        if (!isRead(scope, binding.name.text, declaration.getEnd(), file)) {
          problem = "error is never read after the call: decide on it before carrying on";
        }
      }
      found.push({ call: text, problem });
      return;
    }
    ts.forEachChild(node, visit);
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

describe("the check itself", () => {
  it("accepts a call whose answer is taken apart with error in it, and error read", () => {
    expect(
      clientCalls(
        `const { data, error } = await authClient.signIn.email({ email }); if (error) return; use(data);`,
      ),
    ).toEqual([{ call: "authClient.signIn.email", problem: null }]);
    expect(
      clientCalls(
        `const { error: failed } = await authClient.signOut(); setFailed(Boolean(failed));`,
      )[0]?.problem,
    ).toBe(null);
    expect(
      clientCalls(`const { error } = await authClient.signOut(); return error?.message ?? null;`)[0]
        ?.problem,
    ).toBe(null);
  });

  it.each([
    ["the answer is thrown away", `await authClient.signOut(); router.replace("/sign-in");`],
    [
      "only data is read",
      `const { data } = await authClient.oauth2.consent({ accept }); go(data);`,
    ],
    ["the answer is kept whole", `const answer = await authClient.signOut(); go(answer);`],
    ["error hides in a rest", `const { data, ...rest } = await authClient.signOut(); go(rest);`],
    ["it is not awaited", `authClient.signOut().then(() => router.replace("/sign-in"));`],
    ["it is returned", `function f() { return authClient.signOut(); }`],
    ["it is passed on", `await Promise.all([authClient.signOut()]);`],
    // The linter's unused-variable rule lets these two through (fourth review, R4-3).
    [
      "error is bound to an underscore name",
      `const { error: _error } = await authClient.signOut(); go();`,
    ],
    ["error is only voided", `const { error } = await authClient.signOut(); void error; go();`],
    ["error is bound and never read", `const { error } = await authClient.signOut(); go();`],
    [
      "error is only named in a statement",
      `const { error } = await authClient.signOut(); error; go();`,
    ],
    [
      "error is only asked its type",
      `const { error } = await authClient.signOut(); typeof error; go();`,
    ],
    ["error is only written to", `let { error } = await authClient.signOut(); error = null; go();`],
    [
      "error is read only by another function's own variable of that name",
      `async function a() { const { error } = await authClient.signOut(); go(); }
       function b(error: string) { return error; }`,
    ],
  ])("refuses a call when %s", (_, source) => {
    const [finding] = clientCalls(source);
    expect(finding?.call).toMatch(/^authClient\./);
    expect(finding?.problem).not.toBeNull();
  });

  it.each([
    ["it is given another name", `const client = authClient; await client.signOut();`],
    ["its methods are taken out of it", `const { signOut } = authClient; await signOut();`],
    ["it is passed on", `await run(authClient);`],
    ["it is cast", `await (authClient as any).signOut();`],
    ["it is reached with ?.", `const { error } = await authClient?.signOut(); if (error) stop();`],
    [
      "a call is made with ?.",
      `const { error } = await authClient.signOut?.(); if (error) stop();`,
    ],
    [
      "it is reached with [...]",
      `const { error } = await authClient["signOut"](); if (error) stop();`,
    ],
    ["a method is handed over uncalled", `<button onClick={authClient.signOut} />`],
  ])("refuses the client when %s", (_, source) => {
    const findings = clientCalls(source);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.problem !== null)).toBe(true);
  });

  it("allows the client's hooks and types taken from it", () => {
    expect(clientCalls(`const session = authClient.useSession();`)).toEqual([
      { call: "authClient.useSession", problem: null },
    ]);
    expect(clientCalls(`const org = authClient.useActiveOrganization();`)[0]?.problem).toBeNull();
    expect(clientCalls(`type Session = typeof authClient.$Infer.Session;`)).toEqual([]);
    // Not everything that starts with "use" is a hook.
    expect(clientCalls(`authClient.user.update({ name });`)[0]?.problem).not.toBeNull();
  });

  it("refuses a raw message in a file that uses the client", () => {
    const head = `import { authClient } from "@shoko/auth/client";\n`;
    const shown = `const { error } = await authClient.signOut(); if (error) show(error.message ?? "x");`;
    expect(clientCalls(head + shown).map((finding) => finding.problem)).toEqual([
      null,
      expect.stringContaining("wordsFor"),
    ]);
    expect(
      clientCalls(
        `import { authClient, wordsFor } from "@shoko/auth/client";
         const { error } = await authClient.signOut(); if (error) show(wordsFor(error, "x"));`,
      ).every((finding) => finding.problem === null),
    ).toBe(true);
    // The other ways of reading it.
    for (const read of [
      `const { message } = error; show(message);`,
      `const { message: words } = error; show(words);`,
      `show(error["message"]);`,
      `show(error?.message);`,
    ]) {
      expect(clientCalls(head + read).map((finding) => finding.problem)).toEqual([
        expect.stringContaining("wordsFor"),
      ]);
    }
    // A form under the auth pages that does its own fetch, without the client.
    const ownFetch = `const body = await res.json(); setError(body.message ?? "x");`;
    expect(
      clientCalls(ownFetch, "/repo/apps/web/app/(auth)/choose-password/form.tsx").map(
        (finding) => finding.problem,
      ),
    ).toEqual([expect.stringContaining("wordsFor")]);
    // Elsewhere `.message` is none of this check's business.
    expect(clientCalls(`show(problem.message);`)).toEqual([]);
    expect(clientCalls(ownFetch, "/repo/apps/web/lib/x.ts")).toEqual([]);
  });

  it("refuses imports the check could not follow", () => {
    const refused = (source: string) => clientCalls(source).map((finding) => finding.problem);
    expect(clientCalls(`import { signOut } from "@shoko/auth/client"; await signOut();`)).toEqual([
      { call: "import { signOut }", problem: expect.stringContaining("authClient.x()") },
    ]);
    expect(refused(`import { authClient as client } from "@shoko/auth/client";`)).toEqual([
      expect.stringContaining("under its own name"),
    ]);
    expect(refused(`import * as client from "@shoko/auth/client";`)).toEqual([
      expect.stringContaining("by name"),
    ]);
    expect(refused(`import client from "@shoko/auth/client";`)).toEqual([
      expect.stringContaining("by name"),
    ]);
    expect(refused(`export * from "@shoko/auth/client";`)).toEqual([
      expect.stringContaining("pass the client module on"),
    ]);
    expect(refused(`export { authClient as client } from "@shoko/auth/client";`)).toEqual([
      expect.stringContaining("pass the client module on"),
    ]);
    expect(refused(`const { authClient } = require("@shoko/auth/client");`)).toContainEqual(
      expect.stringContaining("by name"),
    );
    expect(
      clientCalls(`import { authClient, SERVER_UNREACHABLE } from "@shoko/auth/client";`),
    ).toEqual([]);
  });
});

describe("apps/web", () => {
  const sites = sourceFiles(WEB).flatMap((path) =>
    clientCalls(readFileSync(path, "utf8"), path).map((finding) => ({
      file: relative(WEB, path),
      ...finding,
    })),
  );

  it("reads error at every call of the auth client, and uses the client no other way", () => {
    expect(sites.filter((site) => site.problem !== null)).toEqual([]);
  });

  it("is looking at the call sites that exist", () => {
    // Not a list to keep in step by hand: only proof that the scan finds the calls.
    const calls = sites.map((site) => `${site.file}: ${site.call}`);
    expect(calls).toEqual(
      expect.arrayContaining([
        "app/(auth)/sign-out/sign-out-button.tsx: authClient.signOut",
        "app/(auth)/sign-out/sign-out-button.tsx: authClient.getSession",
        "app/(auth)/accept-invitation/[id]/invitation-actions.tsx: authClient.organization.rejectInvitation",
        "app/(auth)/accept-invitation/[id]/invitation-actions.tsx: authClient.organization.acceptInvitation",
        "app/(auth)/accept-invitation/[id]/invitation-actions.tsx: authClient.organization.setActive",
        "app/(auth)/consent/organization-picker.tsx: authClient.organization.setActive",
        "app/(auth)/consent/consent-form.tsx: authClient.oauth2.consent",
        "app/(auth)/google-button.tsx: authClient.signIn.social",
        "app/(app)/app/settings/sign-in-methods-forms.tsx: authClient.signIn.social",
        "app/(auth)/sign-in/sign-in-form.tsx: authClient.signIn.email",
      ]),
    );
    expect(calls.length).toBeGreaterThanOrEqual(15);
  });
});
