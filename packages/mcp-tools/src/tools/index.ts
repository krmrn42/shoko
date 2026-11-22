import type { ShokoTool } from "../types";
import { glob } from "./glob";
import { grep } from "./grep";
import { listLibraries } from "./list-libraries";
import { read } from "./read";
import { search } from "./search";

/**
 * Every tool the MCP server exposes (D3), in the order `tools/list` returns them.
 *
 * To add a tool: create `./<name>.ts` with `defineTool`, resolve library ids through
 * `resolveLibraries` (which goes through @shoko/access) inside the handler, and append it
 * here. Registration, read-only annotations, rate limiting and error mapping are handled
 * by `createShokoMcpServer`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tools: ShokoTool<any>[] = [listLibraries, search, grep, glob, read];
