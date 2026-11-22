import type { ShokoTool } from "../types";
import { listLibraries } from "./list-libraries";

/**
 * Every tool the MCP server exposes, in the order `tools/list` returns them.
 *
 * To add a tool (D3: glob, grep, search, read): create `./<name>.ts` with `defineTool`,
 * resolve library ids through @shoko/access inside the handler, and append it here.
 * Registration, read-only annotations and error mapping are handled by `createShokoMcpServer`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: ShokoTool<any>[] = [listLibraries];
