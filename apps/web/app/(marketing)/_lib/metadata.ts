import type { Metadata } from "next";
import { getGuide } from "./content";
import { siteConfig } from "./site";

/** The home page's Open Graph image, served by app/(marketing)/og.png. */
export const ogImage = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "Shoko. Let your agent search your docs.",
};

/**
 * The share card of the page at `path` (issue #79): /og.png for the home page, else
 * /og/<path>.png, served by app/(marketing)/og/[...path] and showing the page's title.
 */
export function ogImageFor(path: string, title: string) {
  if (path === "/") return ogImage;
  return { url: `/og${path}.png`, width: 1200, height: 630, alt: title };
}

/**
 * Per-page metadata. `path` is the canonical path ("/pricing"); Next resolves it against
 * `metadataBase`, which the marketing layout takes from WEB_PUBLIC_URL.
 */
export function pageMetadata({
  title,
  description,
  path,
  markdownPath,
}: {
  title: string;
  description?: string;
  path: string;
  markdownPath?: string;
}): Metadata {
  const desc = description || siteConfig.description;
  const image = ogImageFor(path, title);
  return {
    title,
    description: desc,
    alternates: {
      canonical: path,
      ...(markdownPath ? { types: { "text/markdown": markdownPath } } : {}),
    },
    openGraph: {
      title,
      description: desc,
      url: path,
      siteName: siteConfig.name,
      type: "website",
      images: [image],
    },
    twitter: { card: "summary_large_image", title, description: desc, images: [image.url] },
  };
}

/** Metadata of a guide (problem page) from its content file: canonical `/<slug>`, twin `.md`. */
export function guideMetadata(slug: string): Metadata {
  const guide = getGuide(slug);
  if (!guide) throw new Error(`Unknown guide: ${slug}`);
  return pageMetadata({
    title: guide.title,
    description: guide.description,
    path: `/${slug}`,
    markdownPath: `/${slug}.md`,
  });
}
