import type { Metadata } from "next";
import { siteConfig } from "./site";

/** The shared Open Graph image, served by app/(marketing)/og.png. */
export const ogImage = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "Shoko. Let your agent search your docs.",
};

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
      images: [ogImage],
    },
    twitter: { card: "summary_large_image", title, description: desc, images: [ogImage.url] },
  };
}
