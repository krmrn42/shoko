import { describe, expect, it } from "vitest";
import { adfToMarkdown } from "../src/adf";
import { storageToMarkdown } from "../src/storage-html";
import { pathSegment } from "../src/util";

const text = (t: string, marks?: Array<{ type: string; attrs?: Record<string, unknown> }>) => ({
  type: "text",
  text: t,
  ...(marks ? { marks } : {}),
});
const p = (...content: unknown[]) => ({ type: "paragraph", content });

describe("ADF to markdown", () => {
  it("converts the common block and inline nodes", () => {
    const doc = {
      type: "doc",
      version: 1,
      content: [
        { type: "heading", attrs: { level: 2 }, content: [text("Overview")] },
        p(
          text("Bold", [{ type: "strong" }]),
          text(" and "),
          text("docs", [{ type: "link", attrs: { href: "https://x.test" } }]),
          text(" "),
          { type: "mention", attrs: { text: "@Ada" } },
          { type: "hardBreak" },
          text("code", [{ type: "code" }]),
        ),
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [p(text("one"))] },
            {
              type: "listItem",
              content: [
                p(text("two")),
                {
                  type: "orderedList",
                  content: [{ type: "listItem", content: [p(text("nested"))] }],
                },
              ],
            },
          ],
        },
        { type: "codeBlock", attrs: { language: "ts" }, content: [text("const a = 1;")] },
        { type: "blockquote", content: [p(text("quoted"))] },
        {
          type: "taskList",
          content: [
            { type: "taskItem", attrs: { state: "DONE" }, content: [text("shipped")] },
            { type: "taskItem", attrs: { state: "TODO" }, content: [text("later")] },
          ],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [p(text("A"))] },
                { type: "tableHeader", content: [p(text("B"))] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", content: [p(text("1"))] },
                { type: "tableCell", content: [p(text("x|y"))] },
              ],
            },
          ],
        },
        { type: "panel", attrs: { panelType: "warning" }, content: [p(text("careful"))] },
        { type: "mediaSingle", content: [{ type: "media", attrs: { id: "x" } }] },
        { type: "rule" },
        { type: "someFutureNode", content: [p(text("still text"))] },
      ],
    };
    expect(adfToMarkdown(doc)).toBe(
      [
        "## Overview",
        "**Bold** and [docs](https://x.test) @Ada\n`code`",
        "- one\n- two\n  1. nested",
        "```ts\nconst a = 1;\n```",
        "> quoted",
        "- [x] shipped\n- [ ] later",
        "| A | B |\n| --- | --- |\n| 1 | x\\|y |",
        "> **Warning:** careful",
        "---",
        "still text",
      ].join("\n\n"),
    );
  });

  it("accepts a JSON string (Confluence atlas_doc_format) and plain strings", () => {
    expect(adfToMarkdown(JSON.stringify({ type: "doc", content: [p(text("hi"))] }))).toBe("hi");
    expect(adfToMarkdown("plain wiki text")).toBe("plain wiki text");
    expect(adfToMarkdown(null)).toBe("");
  });
});

describe("Confluence storage to markdown", () => {
  it("keeps headings, lists, links, code macros and table cells", () => {
    const html = `<h1>Title</h1><p>Hello <strong>world</strong> &amp; <a href="https://x.test">link</a></p>
<ul><li>one</li><li>two</li></ul>
<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">sql</ac:parameter><ac:plain-text-body><![CDATA[SELECT 1 < 2;]]></ac:plain-text-body></ac:structured-macro>
<table><tbody><tr><th>K</th><th>V</th></tr><tr><td>a</td><td>b</td></tr></tbody></table>
<p>See <ac:link><ri:page ri:content-title="Other page" /></ac:link>&nbsp;now</p>`;
    const md = storageToMarkdown(html);
    expect(md).toContain("# Title");
    expect(md).toContain("Hello **world** & [link](https://x.test)");
    expect(md).toContain("- one\n- two");
    expect(md).toContain("```sql\nSELECT 1 < 2;\n```");
    expect(md).toContain("| K | V |\n| a | b |");
    expect(md).toContain("See Other page now");
  });
});

describe("pathSegment", () => {
  it("makes a title safe as one glob-able path segment", () => {
    expect(pathSegment("Q3 / Q4 plan")).toBe("Q3 - Q4 plan");
    expect(pathSegment("  ...hidden*?[x]  ")).toBe("hiddenx");
    expect(pathSegment("")).toBe("Untitled");
    expect(pathSegment("a".repeat(300))).toHaveLength(100);
  });
});
