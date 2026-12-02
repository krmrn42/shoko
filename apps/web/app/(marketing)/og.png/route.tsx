import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";

const size = { width: 1200, height: 630 };

// Static: generated once at build. Ink on dark paper (D21), IBM Plex, no external requests.
export const dynamic = "force-static";

export async function GET() {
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
          fontSize: 92,
          lineHeight: 1.05,
          letterSpacing: -2,
          display: "flex",
          maxWidth: 960,
        }}
      >
        Let your agent search your docs.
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
        GitHub, Confluence, Jira, Notion, Linear. Read-only. One link.
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: "Plex Sans", data: sans, weight: 600, style: "normal" },
        { name: "Plex Mono", data: mono, weight: 400, style: "normal" },
      ],
    },
  );
}
