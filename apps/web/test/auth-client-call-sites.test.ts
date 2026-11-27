/**
 * Every call of the browser auth client in apps/web reads `error` before anything else
 * happens (kb/dev-guide.md, "A form never stays busy, and never reports a success it did
 * not get"). The client's calls do not reject when the server answers with an error or
 * cannot be reached: a caller that ignores the answer carries on as if it had succeeded
 * (third review of PR #94: Sign out went to the sign-in page with the session still good).
 *
 * This reads the source: each call must be `const { ..., error } = await authClient.x(...)`.
 * That `error` is then used is the linter's part (an unused variable is an error).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_MODULE = "@shoko/auth/client";
/** What a file may take from the client module: the client itself, and its constants. */
const ALLOWED_IMPORTS = ["authClient", "SERVER_UNREACHABLE", "SERVER_UNREACHABLE_MESSAGE"];

interface Finding {
  call: string;
  problem: string | null;
}

/** The auth-client calls in one source text, each with what is wrong with it, if anything. */
function clientCalls(source: string, fileName = "x.tsx"): Finding[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: Finding[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === CLIENT_MODULE
    ) {
      const bindings = node.importClause?.namedBindings;
      const names =
        bindings && ts.isNamedImports(bindings)
          ? bindings.elements.map((e) => (e.propertyName ?? e.name).text)
          : ["(not a named import)"];
      for (const name of names) {
        if (!ALLOWED_IMPORTS.includes(name)) {
          found.push({
            call: `import { ${name} }`,
            problem: "call the client as authClient.x(), so this check sees it",
          });
        }
      }
    }
    if (ts.isCallExpression(node) && /^authClient\./.test(node.expression.getText(file))) {
      const call = node.expression.getText(file);
      const awaited = ts.isAwaitExpression(node.parent) ? node.parent : null;
      const declaration =
        awaited && ts.isVariableDeclaration(awaited.parent) ? awaited.parent : null;
      const reads =
        declaration &&
        ts.isObjectBindingPattern(declaration.name) &&
        declaration.name.elements.some(
          (e) => (e.propertyName ?? e.name).getText(file) === "error" && !e.dotDotDotToken,
        );
      found.push({
        call,
        problem: reads
          ? null
          : !awaited
            ? "is not awaited where it is called"
            : "its answer is not read: write const { error } = await ...",
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (["node_modules", ".next", "test", "content"].includes(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("the check itself", () => {
  const good = `const { data, error } = await authClient.signIn.email({ email });`;
  it("accepts a call whose answer is taken apart with error in it", () => {
    expect(clientCalls(good)).toEqual([{ call: "authClient.signIn.email", problem: null }]);
    expect(clientCalls(`const { error: failed } = await authClient.signOut();`)[0]?.problem).toBe(
      null,
    );
  });

  it.each([
    ["the answer is thrown away", `await authClient.signOut(); router.replace("/sign-in");`],
    ["only data is read", `const { data } = await authClient.oauth2.consent({ accept });`],
    ["the answer is kept whole", `const answer = await authClient.signOut();`],
    ["error hides in a rest", `const { data, ...rest } = await authClient.signOut();`],
    ["it is not awaited", `authClient.signOut().then(() => router.replace("/sign-in"));`],
    ["it is returned", `function f() { return authClient.signOut(); }`],
    ["it is passed on", `await Promise.all([authClient.signOut()]);`],
  ])("refuses a call when %s", (_, source) => {
    const [finding] = clientCalls(source);
    expect(finding?.call).toMatch(/^authClient\./);
    expect(finding?.problem).not.toBeNull();
  });

  it("refuses taking the client's functions out of it, where the check could not follow", () => {
    const source = `import { signOut } from "@shoko/auth/client"; await signOut();`;
    expect(clientCalls(source)).toEqual([
      { call: "import { signOut }", problem: expect.stringContaining("authClient.x()") },
    ]);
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

  it("reads error at every call of the auth client", () => {
    expect(sites.filter((site) => site.problem !== null)).toEqual([]);
  });

  it("is looking at the call sites that exist", () => {
    // Not a list to keep in step by hand: only proof that the scan finds the calls.
    const calls = sites.map((site) => `${site.file}: ${site.call}`);
    expect(calls).toEqual(
      expect.arrayContaining([
        "app/(auth)/sign-out/sign-out-button.tsx: authClient.signOut",
        "app/(auth)/accept-invitation/[id]/invitation-actions.tsx: authClient.organization.rejectInvitation",
        "app/(auth)/accept-invitation/[id]/invitation-actions.tsx: authClient.organization.setActive",
        "app/(auth)/consent/organization-picker.tsx: authClient.organization.setActive",
        "app/(auth)/google-button.tsx: authClient.signIn.social",
        "app/(auth)/sign-in/sign-in-form.tsx: authClient.signIn.email",
      ]),
    );
    expect(calls.length).toBeGreaterThanOrEqual(13);
  });
});
