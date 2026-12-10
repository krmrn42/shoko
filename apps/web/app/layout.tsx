import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { getConfig } from "@shoko/config";
import { Analytics } from "./analytics";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Shoko", template: "%s · Shoko" },
  description: "Let your agent search your docs.",
  // Issue #515: the Shoko mark, from public/. The SVG switches to white bars in dark mode
  // itself; the .ico is for browsers without SVG favicons; iOS takes the opaque PNG.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Security review L2: reading the request makes every page render per request, so the
  // nonce proxy.ts puts in the Content-Security-Policy reaches Next.js's own scripts.
  await headers();
  // Issue #259: no PostHog project key, no analytics code on the page at all.
  const analytics = getConfig().analytics;
  return (
    <html lang="en">
      <body>
        {children}
        {analytics ? <Analytics projectKey={analytics.projectKey} /> : null}
      </body>
    </html>
  );
}
