/**
 * Markdown content: docs and legal pages live in apps/web/content as plain markdown files
 * with a small frontmatter block. The same file is rendered to HTML for people and served
 * as-is (placeholders filled in) for agents.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { Marked, type Tokens } from "marked";
import { PAID_PLANS_ON_SALE } from "@shoko/config/paid-plans";
import { frequencies, pricing } from "./pricing";
import {
  paidPlansCanBeBought,
  legalIsDraft,
  mcpEndpoint,
  mcpOrigin,
  siteConfig,
  webUrl,
} from "./site";

export interface Doc {
  slug: string;
  title: string;
  description: string;
  /** Markdown with placeholders already filled in. */
  markdown: string;
}

export interface NavGroup {
  title: string;
  items: { title: string; href: string }[];
}

const contentRoot = () => path.join(process.cwd(), "content");

/**
 * Fill `{{name}}` placeholders. Unknown names are left visible so mistakes show up.
 * `onSale` is `PAID_PLANS_ON_SALE` (#350); tests pass the other value.
 */
export function fill(text: string, onSale: boolean = PAID_PLANS_ON_SALE): string {
  const values: Record<string, string> = {
    web: webUrl(),
    mcp: mcpEndpoint(),
    mcpOrigin: mcpOrigin(),
    rateDaily: String(frequencies[0].rate),
    rateHourly: String(frequencies[1].rate),
    rateLive: String(frequencies[2].rate),
    minimum: String(pricing.minimumMonthly),
    freeMb: String(pricing.freeMegabytes),
    freeLibraries: String(pricing.freeLibraries),
    freeDailyMb: String(pricing.freeDailyIndexMegabytes),
    freeAddsPerDay: String(pricing.freeLibraryAddsPerDay),
    minHourlyMb: String(pricing.minHourlyMegabytes),
    minLiveMb: String(pricing.minLiveMegabytes),
    hello: siteConfig.contact.hello,
    support: siteConfig.contact.support,
    security: siteConfig.contact.security,
    entityName: siteConfig.legal.entityName,
    entityType: siteConfig.legal.entityType,
    address: siteConfig.legal.address,
    country: siteConfig.legal.country,
    governingLaw: siteConfig.legal.governingLaw,
    privacyContact: siteConfig.legal.privacyContact,
    lastUpdated: siteConfig.legal.lastUpdated,
    noticeDays: String(siteConfig.legal.subprocessorNoticeDays),
    // Request-time configuration: use only in content served per request (pricing.md).
    billingNote: paidPlansCanBeBought(onSale)
      ? "Start the paid plan in the dashboard, under Settings, Billing."
      : "Paid plans cannot be purchased yet. Everyone is on the free plan for now.",
    draftNote: legalIsDraft() ? "Draft. Not reviewed by a lawyer." : "",
    // #350: help offers Upgrade only while paid plans are on sale. Docs are prerendered, so
    // these follow the constant alone, not the deployment's Stripe configuration.
    paidPlansNote: onSale
      ? ""
      : "**Paid plans cannot be purchased yet.** Everyone is on the free plan for now, and **Settings**, **Billing** has no **Upgrade**. What this page says about the paid plan applies once it can be bought.",
    orUpgrade: onSale ? ", or upgrade" : "",
    upgradeStep: onSale
      ? "the owner presses **Upgrade** in **Settings**, **Billing** and enters a card on Stripe's page. The plan changes as soon as Stripe confirms."
      : "not yet. Paid plans cannot be purchased, so **Settings**, **Billing** has no **Upgrade**.",
  };
  return text.replace(/\{\{(\w+)\}\}/g, (m, k: string) => values[k] ?? m);
}

function parse(raw: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: raw.slice(m[0].length) };
}

function loadFile(relative: string, slug: string): Doc | null {
  let raw: string;
  try {
    raw = readFileSync(path.join(contentRoot(), relative), "utf8");
  } catch {
    return null;
  }
  const { meta, body } = parse(raw);
  return {
    slug,
    title: meta.title ?? slug,
    description: meta.description ?? "",
    markdown: fill(body).trim() + "\n",
  };
}

// --- Docs ---------------------------------------------------------------------------

/** Order and grouping of the docs navigation. The slug is the path under /docs. */
export const docsNav: { title: string; slugs: string[] }[] = [
  { title: "Start", slugs: ["quickstart"] },
  {
    title: "Connect your agent",
    slugs: [
      "connect/claude",
      "connect/claude-code",
      "connect/chatgpt",
      "connect/cursor",
      "connect/vscode",
      "connect/other",
    ],
  },
  {
    title: "Sources",
    slugs: [
      "sources/github",
      "sources/linear",
      "sources/notion",
      "sources/jira",
      "sources/confluence",
    ],
  },
  {
    title: "Reference",
    slugs: ["tools", "teams-and-access", "sync-and-limits", "billing", "troubleshooting"],
  },
];

export const allDocSlugs = docsNav.flatMap((g) => g.slugs);

export function getDoc(slug: string): Doc | null {
  if (!allDocSlugs.includes(slug)) return null;
  return loadFile(`docs/${slug}.md`, slug);
}

export function docsNavigation(): NavGroup[] {
  return [
    ...docsNav.map((g) => ({
      title: g.title,
      items: g.slugs.map((s) => ({
        title: getDoc(s)?.title ?? s,
        href: `/docs/${s}`,
      })),
    })),
    {
      title: "Trust",
      items: [
        { title: "Security and data handling", href: "/security" },
        { title: "Subprocessors", href: "/subprocessors" },
      ],
    },
  ];
}

// --- Legal and trust pages ---------------------------------------------------------

export const pageSlugs = ["terms", "privacy", "subprocessors", "security", "data-processing"];

export function getPage(slug: string): Doc | null {
  if (!pageSlugs.includes(slug)) return null;
  return loadFile(`pages/${slug}.md`, slug);
}

// --- Guides: problem pages --------------------------------------------------------

/**
 * Pages that answer one problem a reader searches for (issue #138). Each is served at
 * `/<slug>` by its own route folder and at `/<slug>.md` (next.config.ts lists the slugs).
 */
export const guideSlugs = ["claude-code-multiple-repos"];

export function getGuide(slug: string): Doc | null {
  if (!guideSlugs.includes(slug)) return null;
  return loadFile(`guides/${slug}.md`, slug);
}

/**
 * A guide's call to action is a line of its own, `[Start free](<web>/sign-up)`: the markdown
 * twin keeps it as a link, the page shows it as the primary button. Returns the text around
 * that line, or null when there is no such line.
 */
export function splitCallToAction(markdown: string): { before: string; after: string } | null {
  const m = /^\[Start free\]\((?:https?:\/\/[^)\s/]+)?\/sign-up\)$/m.exec(markdown);
  if (!m) return null;
  return {
    before: markdown.slice(0, m.index).trimEnd(),
    after: markdown.slice(m.index + m[0].length).trim(),
  };
}

/**
 * Static text pages that also exist as .md: the home page's twin (/index.md), the pricing
 * summary and the agent page.
 */
export function getText(name: "index" | "pricing" | "connect"): Doc | null {
  return loadFile(`pages/${name}.md`, name);
}

// --- Rendering ----------------------------------------------------------------------

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const marked = new Marked({
  gfm: true,
  renderer: {
    heading(this, token: Tokens.Heading) {
      const inner = this.parser.parseInline(token.tokens);
      if (token.depth < 2 || token.depth > 3)
        return `<h${token.depth}>${inner}</h${token.depth}>\n`;
      const id = slugify(token.text);
      return `<h${token.depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${token.depth}>\n`;
    },
    code({ text }: Tokens.Code) {
      return `<pre tabindex="0"><code>${escapeHtml(text)}</code></pre>\n`;
    },
    table(this, token: Tokens.Table) {
      const head = token.header
        .map((c) => `<th scope="col">${this.parser.parseInline(c.tokens)}</th>`)
        .join("");
      const rows = token.rows
        .map(
          (r) =>
            `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join("")}</tr>`,
        )
        .join("");
      return `<div class="table-wrap" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
    },
  },
});

export function renderMarkdown(markdown: string): string {
  return marked.parse(markdown, { async: false });
}

/** Headings (h2) of a document, for a short "on this page" list. */
export function outline(markdown: string): { id: string; title: string }[] {
  const out: { id: string; title: string }[] = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const m = !fenced && /^## (.+)$/.exec(line);
    if (m) out.push({ id: slugify(m[1]!), title: m[1]!.replace(/[`*]/g, "") });
  }
  return out;
}
