import Link from "next/link";
import type { ReactNode } from "react";
import {
  CodeBlock,
  CopyField,
  List,
  ListItem,
  PageHeader,
  Section,
  Tabs,
  buttonClass,
} from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listConnections } from "@/lib/dashboard/connections";
import { librariesReadableBy } from "@/lib/dashboard/groups";
import { requireMember } from "@/lib/dashboard/roles";
import {
  KEY_VAR,
  claudeCodeCommand,
  cursorInstallLink,
  cursorJson,
  genericJson,
  mcpJsonHeadless,
  setupPrompt,
  vscodeCommand,
  vscodeInstallLink,
} from "@/lib/connect";
import { formatDate } from "@/lib/format";
import { hostOf } from "@/lib/oauth";
import { ActionButton } from "../_components/action";
import { revokeConnectionAction } from "./actions";

export const metadata = { title: "Connect" };

function Steps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal space-y-2 pl-5 text-sm marker:text-muted">{children}</ol>;
}

export default async function ConnectPage() {
  const ctx = await getDashboardContext("/app/connect");
  const me = await requireMember(ctx);
  const mcpUrl = ctx.config.mcp.resource;
  const webUrl = ctx.config.web.publicUrl;
  const [connections, readable] = await Promise.all([
    listConnections(ctx),
    librariesReadableBy(ctx, { type: "user", id: ctx.actor.userId }),
  ]);

  const signIn = "It opens a browser window: sign in to Shoko and choose Allow.";
  const clients = [
    {
      id: "claude",
      label: "Claude",
      content: (
        <Steps>
          <li>In Claude (web or desktop), open Customize, then Connectors.</li>
          <li>Choose Add custom connector, name it Shoko, and paste the URL above.</li>
          <li>Choose Connect. {signIn}</li>
        </Steps>
      ),
    },
    {
      id: "claude-code",
      label: "Claude Code",
      content: (
        <div className="space-y-4">
          <CodeBlock label="terminal" code={claudeCodeCommand(mcpUrl)} />
          <p className="text-sm">
            Then type <code className="font-mono">/mcp</code> in Claude Code and pick shoko.{" "}
            {signIn}
          </p>
        </div>
      ),
    },
    {
      id: "chatgpt",
      label: "ChatGPT",
      content: (
        <Steps>
          <li>
            In ChatGPT, open Settings, then Apps and connectors. Turn on developer mode under
            Advanced if asked.
          </li>
          <li>Create a connector, name it Shoko, paste the URL above, and choose OAuth.</li>
          <li>Save, then connect. {signIn}</li>
        </Steps>
      ),
    },
    {
      id: "cursor",
      label: "Cursor",
      content: (
        <div className="space-y-4">
          <a href={cursorInstallLink(mcpUrl)} className={buttonClass("secondary")}>
            Add to Cursor
          </a>
          <p className="text-sm text-muted">Or add this to ~/.cursor/mcp.json:</p>
          <CodeBlock label="mcp.json" code={cursorJson(mcpUrl)} />
          <p className="text-sm">Cursor asks you to sign in the first time it uses Shoko.</p>
        </div>
      ),
    },
    {
      id: "vscode",
      label: "VS Code",
      content: (
        <div className="space-y-4">
          <a href={vscodeInstallLink(mcpUrl)} className={buttonClass("secondary")}>
            Install in VS Code
          </a>
          <p className="text-sm text-muted">Or run:</p>
          <CodeBlock label="terminal" code={vscodeCommand(mcpUrl)} />
          <p className="text-sm">VS Code asks you to sign in the first time it uses Shoko.</p>
        </div>
      ),
    },
    {
      id: "other",
      label: "Other",
      content: (
        <div className="space-y-4">
          <p className="text-sm">Add the URL above. Many clients accept this JSON.</p>
          <CodeBlock label="json" code={genericJson(mcpUrl)} />
          <p className="text-sm">
            Sign-in works for a client that returns to a program on your computer or to an app on
            your device. If yours stops with <code className="font-mono">invalid_redirect_uri</code>
            ,{" "}
            {me.isAdmin
              ? "connect it with an agent key instead"
              : "ask an owner or admin of this organization for an agent key, and connect it with that instead"}
            : see <a href="#headless">Agents without a browser</a> below.
          </p>
          <p className="text-sm">
            <Link href="/docs/connect/other">Which clients can sign in</Link>
          </p>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Connect your agent"
        description="Give your AI client this one address. It asks you to sign in once, then it can search the libraries you can read. Read-only."
      />

      <div className="space-y-12">
        <div className="space-y-3">
          <CopyField value={mcpUrl} label="Shoko MCP server URL" size="lg" copyLabel="Copy URL" />
          <p className="text-sm text-muted">
            {readable.length === 0 ? (
              me.isAdmin ? (
                <>
                  You have no libraries yet. <Link href="/app/libraries/new">Add one</Link> first.
                </>
              ) : (
                "Nothing is shared with you yet, so your agent would see no libraries. Ask an owner or admin to add you to a group."
              )
            ) : (
              <>
                Your agent will see{" "}
                {readable.length === 1 ? "1 library" : `${readable.length} libraries`}:{" "}
                {readable.map((l) => l.name).join(", ")}.
              </>
            )}
          </p>
        </div>

        <Section
          id="prompt"
          title="Let your agent set itself up"
          description="Paste this into your agent. It reads the setup page and follows the steps for itself."
        >
          <CodeBlock label="prompt" code={setupPrompt(webUrl)} wrap />
          <p className="text-sm">
            <a href={`${webUrl}/connect.md`}>Read the setup page</a>
          </p>
        </Section>

        <Section id="clients" title="Or add it yourself">
          <Tabs label="AI clients" items={clients} />
        </Section>

        <Section
          id="headless"
          title="Agents without a browser"
          description={`CI jobs, servers and bots cannot sign in. Create an agent, give it a key, and send the key as a header. Keep the key in ${KEY_VAR}.`}
        >
          <CodeBlock label=".mcp.json" code={mcpJsonHeadless(mcpUrl)} />
          <Link href="/app/agents" className={buttonClass("secondary")}>
            {me.isAdmin ? "Create an agent" : "See agents"}
          </Link>
        </Section>

        <Section
          id="connections"
          title="Your connected clients"
          description="AI clients you allowed in this organization. Disconnecting one stops its access at once."
        >
          {connections.length === 0 ? (
            <p className="text-sm text-muted">None yet. They appear here after you choose Allow.</p>
          ) : (
            <List>
              {connections.map((c) => {
                const host = hostOf(c.clientId) ?? hostOf(c.clientUri ?? undefined);
                return (
                  <ListItem
                    key={c.id}
                    aside={
                      <ActionButton
                        action={revokeConnectionAction.bind(null, c.id)}
                        variant="ghost"
                        size="sm"
                        confirm={{
                          title: `Disconnect ${c.clientName ?? host ?? "this client"}?`,
                          description:
                            "It cannot get new access. To use it again, connect it again and choose Allow.",
                          confirmLabel: "Disconnect",
                        }}
                      >
                        Disconnect
                      </ActionButton>
                    }
                  >
                    <span className="block text-sm font-medium">
                      {c.clientName ?? "Unnamed client"}
                    </span>
                    <span className="block text-xs text-muted">
                      {host ? `${host}, ` : ""}allowed {formatDate(c.createdAt)}
                    </span>
                  </ListItem>
                );
              })}
            </List>
          )}
        </Section>
      </div>
    </>
  );
}
