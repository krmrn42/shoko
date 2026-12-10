import { allDocSlugs, getDoc, getGuide, getPage, guideSlugs, pageSlugs } from "./content";
import { siteConfig } from "./site";

/** A public page search engines should list (issue #79). */
export interface MarketingPage {
  /** Canonical path, such as "/pricing". */
  path: string;
  /** The page's title, as its own metadata gives it; its share card shows it. */
  title: string;
  /**
   * The files its content comes from, relative to apps/web. When one changes, the page's
   * date in the sitemap changes (lastmod.ts).
   */
  sources: string[];
}

const marketing = (file: string) => `app/(marketing)/${file}`;

/**
 * Every page in the sitemap, in its order. A title here is the same as the page's own
 * metadata title (test/technical-seo.test.ts holds the pages written in TSX to it).
 */
export function marketingPages(): MarketingPage[] {
  const fromContent = (
    prefix: string,
    folder: string,
    slugs: string[],
    load: (slug: string) => { title: string } | null,
  ): MarketingPage[] =>
    slugs.map((slug) => ({
      path: `${prefix}/${slug}`,
      title: load(slug)?.title ?? slug,
      sources: [`content/${folder}/${slug}.md`],
    }));
  return [
    {
      path: "/",
      title: siteConfig.tagline,
      sources: [marketing("page.tsx"), "content/pages/index.md"],
    },
    {
      path: "/pricing",
      title: "Pricing",
      sources: [
        marketing("pricing/page.tsx"),
        marketing("_lib/pricing.ts"),
        "content/pages/pricing.md",
      ],
    },
    { path: "/changelog", title: "Changelog", sources: [marketing("_lib/changelog.ts")] },
    {
      path: "/connect",
      title: "Connect your agent",
      sources: [marketing("connect/page.tsx"), "content/pages/connect.md"],
    },
    ...fromContent("", "guides", guideSlugs, getGuide),
    ...fromContent("/docs", "docs", allDocSlugs, getDoc),
    ...fromContent("", "pages", pageSlugs, getPage),
  ];
}
