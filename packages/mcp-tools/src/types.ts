import type { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Principal } from "@shoko/access";
import type { Database } from "@shoko/db";
import type { SearchService } from "@shoko/search";
import type { QueryEmbeddingLimiter } from "./query-embeddings";

/** Everything a tool handler may use. Built once per request by the MCP service. */
export interface ToolContext {
  db: Database;
  /** The authenticated caller. Never derive organization or library ids from tool args. */
  principal: Principal;
  via: "oauth" | "api_key";
  /** OAuth client id or API key id, for audit records. */
  clientId: string;
  /** turbopuffer-backed search; null when this deployment has none configured. */
  search: SearchService | null;
  /** Every query embedding goes through this (issue #354). One per process. */
  queryEmbeddings: QueryEmbeddingLimiter;
  /** Report an unexpected error (logged by the MCP service; never shown to the agent). */
  onError?: (error: unknown, context: Record<string, unknown>) => void;
}

export type ToolResult = CallToolResult;

/**
 * A Shoko tool. D3: every tool is read-only. Handlers MUST obtain library ids through
 * @shoko/access (readableLibraryIds / assertCanRead) before touching search.
 */
export interface ShokoTool<Input extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  inputSchema: Input;
  outputSchema?: z.ZodObject;
  handler: (args: z.output<Input>, ctx: ToolContext) => Promise<ToolResult>;
}

export function defineTool<Input extends z.ZodObject>(tool: ShokoTool<Input>): ShokoTool<Input> {
  return tool;
}

/** A successful result with both a text rendering and structured content. */
export function jsonResult(data: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

/** A successful result as compact text for the model (no structured duplicate). */
export function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

/** A tool error (HTTP 200, `isError: true`). D11: access denials are tool errors, never 403. */
export function toolError(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
