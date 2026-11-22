/**
 * Confluence storage format (XHTML with `ac:` macros) to markdown-ish text. Used only when
 * a page has no ADF body. Deliberately small: headings, lists, links, code macros, tables
 * as pipe rows, everything else as text. Macro parameters are dropped.
 */
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function storageToMarkdown(html: string): string {
  let s = html;
  // Code bodies are set aside so tag stripping cannot eat their angle brackets.
  const kept: string[] = [];
  const keep = (text: string) => `\u0000${kept.push(text) - 1}\u0000`;
  // Code macros: keep the body verbatim in a fence.
  s = s.replace(
    /<ac:structured-macro[^>]*ac:name="(?:code|noformat)"[^>]*>([\s\S]*?)<\/ac:structured-macro>/gi,
    (_m, inner: string) => {
      const lang =
        /<ac:parameter[^>]*ac:name="language"[^>]*>([^<]*)<\/ac:parameter>/i.exec(inner)?.[1] ?? "";
      const body =
        /<ac:plain-text-body>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/ac:plain-text-body>/i.exec(
          inner,
        )?.[1] ?? "";
      return `\n\n${keep(`\`\`\`${lang}\n${body.replace(/\]\]\]\]><!\[CDATA\[>/g, "]]>")}\n\`\`\``)}\n\n`;
    },
  );
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, t: string) => t);
  s = s.replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/gi, "");
  // Links to other pages keep their title.
  s = s.replace(/<ri:page[^>]*ri:content-title="([^"]*)"[^>]*\/>/gi, (_m, t: string) => t);
  s = s.replace(
    /<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, text: string) => {
      const label = text.replace(/<[^>]+>/g, "").trim();
      return label ? `[${label}](${href})` : href;
    },
  );
  s = s.replace(
    /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_m, n: string, t: string) => `\n\n${"#".repeat(Number(n))} ${t.trim()}\n\n`,
  );
  s = s.replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, "**$2**");
  s = s.replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, "*$2*");
  s = s.replace(/<code>([\s\S]*?)<\/code>/gi, "`$1`");
  s = s.replace(/<li[^>]*>/gi, "\n- ");
  s = s.replace(/<t[hd](\s[^>]*)?>/gi, " ");
  s = s.replace(/<\/(t[hd])>/gi, " |");
  s = s.replace(/<tr[^>]*>/gi, "\n|");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|ul|ol|table|blockquote|pre)>/gi, "\n\n");
  s = s.replace(/<hr\s*\/?>/gi, "\n\n---\n\n");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  // eslint-disable-next-line no-control-regex
  s = s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)] ?? "");
  return s
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
