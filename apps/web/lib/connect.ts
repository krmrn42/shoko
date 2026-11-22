/**
 * Ready-to-paste client configuration (research 6.2). Keys never appear in snippets: they
 * read `SHOKO_API_KEY` from the environment, so a snippet can be shared or committed.
 */

export const KEY_VAR = "SHOKO_API_KEY";
export const SERVER_NAME = "shoko";

export function setupPrompt(webUrl: string): string {
  return `Set up the Shoko MCP server for me by following ${webUrl}/connect.md`;
}

export function claudeCodeCommand(mcpUrl: string): string {
  return `claude mcp add --transport http ${SERVER_NAME} ${mcpUrl}`;
}

export function claudeCodeHeadlessCommand(mcpUrl: string): string {
  return `claude mcp add --transport http ${SERVER_NAME} ${mcpUrl} \\\n  --header "Authorization: Bearer \${${KEY_VAR}}"`;
}

export function mcpJsonHeadless(mcpUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [SERVER_NAME]: {
          type: "http",
          url: mcpUrl,
          headers: { Authorization: `Bearer \${${KEY_VAR}}` },
        },
      },
    },
    null,
    2,
  );
}

export function cursorJson(mcpUrl: string): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: { url: mcpUrl } } }, null, 2);
}

export function cursorInstallLink(mcpUrl: string): string {
  const config = btoa(JSON.stringify({ url: mcpUrl }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(config)}`;
}

export function vscodeInstallLink(mcpUrl: string): string {
  const config = encodeURIComponent(JSON.stringify({ type: "http", url: mcpUrl }));
  return `https://vscode.dev/redirect/mcp/install?name=${SERVER_NAME}&config=${config}`;
}

export function vscodeCommand(mcpUrl: string): string {
  return `code --add-mcp '${JSON.stringify({ name: SERVER_NAME, type: "http", url: mcpUrl })}'`;
}

export function genericJson(mcpUrl: string): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "http", url: mcpUrl } } }, null, 2);
}
