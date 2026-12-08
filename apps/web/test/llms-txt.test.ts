/**
 * Issue #364: llms.txt tells an AI agent when to use Shoko and when not to, in one H3 detail
 * block between the blockquote and the first H2 (llmstxt.org reserves H1 and H2: H2 sections
 * are lists of links). Each claim in the block has its source; the one that can drift, the
 * sync intervals, is read from connect.md so the two cannot disagree.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const webRoot = path.resolve(import.meta.dirname, "..");
const BASE = "https://stillshoko.com";

let text: string;
let lines: string[];

beforeAll(async () => {
  process.chdir(webRoot);
  process.env.WEB_PUBLIC_URL = BASE;
  process.env.MCP_PUBLIC_URL = "https://mcp.stillshoko.com";
  const { GET } = await import("../app/(marketing)/llms.txt/route");
  text = await GET().text();
  lines = text.split("\n");
});

/** The block: from its heading to the line before the first H2. */
const block = () => {
  const start = lines.indexOf("### When to use Shoko");
  const end = lines.findIndex((l) => l.startsWith("## "));
  return lines.slice(start, end);
};

describe("llms.txt: when to use Shoko", () => {
  it("puts an H3 'When to use Shoko' after the blockquote and before ## Set up", () => {
    const quote = lines.findIndex((l) => l.startsWith("> "));
    const heading = lines.indexOf("### When to use Shoko");
    const setUp = lines.indexOf("## Set up");
    expect(quote).toBeGreaterThan(0);
    expect(heading).toBeGreaterThan(quote);
    expect(setUp).toBeGreaterThan(heading);
    // Nothing but the block sits between the blockquote and ## Set up.
    expect(lines.slice(quote + 1, heading)).toEqual([""]);
    expect(lines.findIndex((l) => l.startsWith("## "))).toBe(setUp);
  });

  it("has four lines: what Shoko is for, read-only, an index that lags, and who may read", () => {
    const items = block().filter((l) => l.startsWith("- "));
    expect(items).toHaveLength(4);
    expect(block()).toEqual(["### When to use Shoko", "", ...items, ""]);
    expect(items[0]).toMatch(/^- Use Shoko when a question needs a team's repositories or docs/);
    expect(items[0]).toContain("You do not need to clone them.");
    expect(items[1]).toBe(
      "- Its tools only read. Do not use Shoko to change anything in a source.",
    );
    expect(items[2]).toContain("Shoko searches an index, not the source itself.");
    expect(items[2]).toContain("a deleted document can take up to a day to leave it");
    expect(items[2]).toContain(
      "`list_libraries` shows each library's `status` and `last_synced_at`.",
    );
    expect(items[2]).toContain("query the source directly");
    expect(items[3]).toBe(
      "- `list_libraries` shows the libraries you may read. If it is empty, ask an admin of the team's Shoko organization to grant you one.",
    );
  });

  it("quotes the same sync intervals as the troubleshooting line of connect.md", () => {
    const connect = readFileSync(path.join(webRoot, "content/pages/connect.md"), "utf8");
    const intervals = /lags the source by up to the sync interval (\([^)]+\))/.exec(connect)?.[1];
    expect(intervals, "connect.md troubleshooting line").toBeDefined();
    expect(block().join("\n")).toContain(`up to the sync interval ${intervals}`);
  });

  it("adds no H2 and names no AI product", () => {
    expect(lines.filter((l) => l.startsWith("## "))).toEqual([
      "## Set up",
      "## Documentation",
      "## Guides",
      "## Pricing, security and legal",
    ]);
    expect(block().join("\n")).not.toMatch(/Claude|Cursor|ChatGPT|Copilot|Windsurf|Gemini/);
  });
});
