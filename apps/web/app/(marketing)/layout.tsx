import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteChrome } from "./_components/chrome";
import { SourceCapture } from "./_components/source-capture";
import { ogImage } from "./_lib/metadata";
import { siteConfig, webUrl } from "./_lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(webUrl()),
  title: { default: `${siteConfig.name}. ${siteConfig.tagline}`, template: "%s · Shoko" },
  description: siteConfig.description,
  alternates: { canonical: "/" },
  openGraph: {
    siteName: siteConfig.name,
    type: "website",
    title: `${siteConfig.name}. ${siteConfig.tagline}`,
    description: siteConfig.description,
    url: "/",
    images: [ogImage],
  },
  twitter: { card: "summary_large_image", images: [ogImage.url] },
};

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <SiteChrome>
      <SourceCapture />
      {children}
    </SiteChrome>
  );
}
