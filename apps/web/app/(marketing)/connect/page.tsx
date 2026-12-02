import Link from "next/link";
import { CodeBlock } from "@shoko/ui";
import { pageMetadata } from "../_lib/metadata";
import { webUrl } from "../_lib/site";

export const metadata = pageMetadata({
  title: "Connect your agent",
  description: "Give your agent one link. It reads the instructions and sets itself up.",
  path: "/connect",
  markdownPath: "/connect.md",
});

const clients = [
  ["Claude (web and desktop)", "/docs/connect/claude"],
  ["Claude Code", "/docs/connect/claude-code"],
  ["ChatGPT", "/docs/connect/chatgpt"],
  ["Cursor", "/docs/connect/cursor"],
  ["VS Code", "/docs/connect/vscode"],
  ["Other clients and headless agents", "/docs/connect/other"],
] as const;

export default function ConnectPage() {
  const prompt = `Set up the Shoko MCP server for me by following ${webUrl()}/connect.md`;
  return (
    <div className="mx-auto max-w-page px-6 py-12 md:py-16">
      <h1 className="mb-6 max-w-text text-3xl font-semibold tracking-tight">
        Give your agent one link.
      </h1>
      <p className="mb-10 max-w-text text-lg text-muted">
        Paste this to your agent. It fetches the page, follows it, and asks you only for what it
        cannot do itself, such as signing in.
      </p>
      <div className="max-w-wide">
        <CodeBlock code={prompt} label="Prompt" wrap />
      </div>
      <p className="mt-6 text-sm">
        The page is plain markdown:{" "}
        <a href="/connect.md" className="underline">
          /connect.md
        </a>
        . You need a library first; see the{" "}
        <Link href="/docs/quickstart" className="underline">
          quickstart
        </Link>
        .
      </p>
      <h2 className="mt-16 mb-4 font-mono text-xs tracking-wider text-muted uppercase">
        Or set it up by hand
      </h2>
      <ul className="max-w-text border-b border-rule">
        {clients.map(([label, href]) => (
          <li key={href} className="border-t border-rule py-3">
            <Link href={href} className="underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
