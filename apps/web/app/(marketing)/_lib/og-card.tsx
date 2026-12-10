import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { siteConfig } from "./site";

export const ogSize = { width: 1200, height: 630 };

/**
 * A share card (Open Graph and Twitter image): the page's title in ink on dark paper (D21),
 * IBM Plex from local files, no external request. The home page's card is the tagline.
 */
export async function ogCard(title: string): Promise<ImageResponse> {
  const dir = path.join(process.cwd(), "app", "(marketing)", "_assets");
  const [sans, mono] = await Promise.all([
    readFile(path.join(dir, "ibm-plex-sans-latin-600-normal.woff")),
    readFile(path.join(dir, "ibm-plex-mono-latin-400-normal.woff")),
  ]);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "#151412",
        color: "#edebe6",
        padding: 72,
      }}
    >
      <div style={{ fontFamily: "Plex Mono", fontSize: 36, display: "flex" }}>shoko</div>
      <div
        style={{
          fontFamily: "Plex Sans",
          // The longest title (41 characters) still fits in three lines.
          fontSize: title.length > 32 ? 76 : 92,
          lineHeight: 1.05,
          letterSpacing: -2,
          display: "flex",
          maxWidth: 960,
        }}
      >
        {title}
      </div>
      <div
        style={{
          fontFamily: "Plex Mono",
          fontSize: 28,
          display: "flex",
          borderTop: "2px solid #edebe6",
          paddingTop: 24,
        }}
      >
        {siteConfig.subhead}
      </div>
    </div>,
    {
      ...ogSize,
      fonts: [
        { name: "Plex Sans", data: sans, weight: 600, style: "normal" },
        { name: "Plex Mono", data: mono, weight: 400, style: "normal" },
      ],
    },
  );
}
