/**
 * Atlassian Document Format (Jira v3 descriptions and comments, Confluence
 * `atlas_doc_format` bodies) to markdown. Unknown nodes fall back to their children's text,
 * so new node types degrade to plain text rather than disappearing. Media and macros
 * without a body have no text and are dropped.
 */
export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: AdfNode[];
}

/** Accepts an ADF node, a JSON string of one, or a plain string (older Jira fields). */
export function adfToMarkdown(input: unknown): string {
  let doc: unknown = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed.startsWith("{")) return trimmed;
    try {
      doc = JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  if (!doc || typeof doc !== "object") return "";
  return tidy(blocks([doc as AdfNode]));
}

function tidy(s: string): string {
  return s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

function inline(nodes: AdfNode[] | undefined): string {
  return (nodes ?? []).map(inlineNode).join("");
}

function inlineNode(n: AdfNode): string {
  switch (n.type) {
    case "text":
      return applyMarks(n.text ?? "", n.marks);
    case "hardBreak":
      return "\n";
    case "mention":
      return str(n.attrs?.text) || "@someone";
    case "emoji":
      return str(n.attrs?.text) || str(n.attrs?.shortName);
    case "date": {
      const ts = Number(n.attrs?.timestamp);
      return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : "";
    }
    case "status":
      return `[${str(n.attrs?.text)}]`;
    case "inlineCard":
    case "blockCard":
    case "embedCard": {
      const url = str(n.attrs?.url);
      return url ? `<${url}>` : "";
    }
    case "placeholder":
    case "media":
    case "mediaInline":
      return "";
    default:
      return n.text ?? inline(n.content);
  }
}

function applyMarks(text: string, marks: AdfNode["marks"]): string {
  if (!text || !marks?.length) return text;
  let out = text;
  let link: string | undefined;
  for (const m of marks) {
    if (m.type === "code") out = "`" + out.replace(/`/g, "\\`") + "`";
    else if (m.type === "strong") out = `**${out}**`;
    else if (m.type === "em") out = `*${out}*`;
    else if (m.type === "strike") out = `~~${out}~~`;
    else if (m.type === "link") link = str(m.attrs?.href);
  }
  return link ? `[${out}](${link})` : out;
}

function prefixLines(text: string, first: string, rest: string): string {
  return text
    .split("\n")
    .map((line, i) => (i === 0 ? first : line ? rest : "") + line)
    .join("\n");
}

function blocks(nodes: AdfNode[] | undefined): string {
  return (nodes ?? [])
    .map((n) => block(n))
    .filter((s) => s !== "")
    .join("\n\n");
}

function block(n: AdfNode): string {
  switch (n.type) {
    case "doc":
    case "layoutSection":
    case "layoutColumn":
    case "bodiedExtension":
    case "extensionFrame":
    case "multiBodiedExtension":
      return blocks(n.content);
    case "paragraph":
      return inline(n.content);
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level) || 1));
      return `${"#".repeat(level)} ${inline(n.content).replace(/\n/g, " ")}`;
    }
    case "bulletList":
      return list(n, () => "- ");
    case "orderedList": {
      const start = Number(n.attrs?.order) || 1;
      return list(n, (i) => `${start + i}. `);
    }
    case "taskList":
      return list(n, (_i, item) => (item.attrs?.state === "DONE" ? "- [x] " : "- [ ] "));
    case "decisionList":
      return list(n, () => "- Decision: ");
    case "listItem":
    case "taskItem":
    case "decisionItem":
      return blocksOrInline(n);
    case "codeBlock": {
      const lang = str(n.attrs?.language);
      const code = (n.content ?? []).map((c) => c.text ?? "").join("");
      const fence = code.includes("```") ? "~~~~" : "```";
      return `${fence}${lang}\n${code}\n${fence}`;
    }
    case "blockquote":
      return prefixLines(blocks(n.content), "> ", "> ");
    case "panel": {
      const kind = str(n.attrs?.panelType);
      const body = blocks(n.content);
      return prefixLines(kind ? `**${capitalize(kind)}:** ${body}` : body, "> ", "> ");
    }
    case "expand":
    case "nestedExpand": {
      const title = str(n.attrs?.title);
      const body = blocks(n.content);
      return title ? `**${title}**\n\n${body}` : body;
    }
    case "rule":
      return "---";
    case "table":
      return table(n);
    case "mediaSingle":
    case "mediaGroup":
    case "media":
    case "extension":
    case "inlineExtension":
      return "";
    case "blockCard":
    case "embedCard":
      return inlineNode(n);
    default:
      if (n.text !== undefined) return applyMarks(n.text, n.marks);
      return blocksOrInline(n);
  }
}

/** List items hold paragraphs (blocks) in ADF, but task items hold inline text directly. */
function blocksOrInline(n: AdfNode): string {
  const kids = n.content ?? [];
  const isInline = kids.every((k) => INLINE_TYPES.has(k.type));
  return isInline ? inline(kids) : blocks(kids);
}

const INLINE_TYPES = new Set([
  "text",
  "hardBreak",
  "mention",
  "emoji",
  "date",
  "status",
  "inlineCard",
  "placeholder",
  "mediaInline",
]);

function list(n: AdfNode, marker: (i: number, item: AdfNode) => string): string {
  return (n.content ?? [])
    .map((item, i) => {
      const m = marker(i, item);
      const kids = item.content ?? [];
      const body = kids.every((k) => INLINE_TYPES.has(k.type))
        ? inline(kids)
        : kids
            .map((k) => (INLINE_TYPES.has(k.type) ? inlineNode(k) : block(k)))
            .filter(Boolean)
            .join("\n");
      return prefixLines(body, m, " ".repeat(m.length));
    })
    .join("\n");
}

function table(n: AdfNode): string {
  const rows = (n.content ?? []).map((row) =>
    (row.content ?? []).map((cell) =>
      blocks(cell.content).replace(/\n+/g, " ").replace(/\|/g, "\\|").trim(),
    ),
  );
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
  const line = (r: string[]) => `| ${pad(r).join(" | ")} |`;
  const [head, ...body] = rows;
  return [line(head!), `|${" --- |".repeat(width)}`, ...body.map(line)].join("\n");
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
