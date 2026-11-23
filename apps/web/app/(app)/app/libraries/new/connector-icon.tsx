import type { SourceType } from "@shoko/connectors";

/**
 * The mark on a connector's tile (D21: one colour, the text colour).
 *
 * GitHub's is its Invertocat, unmodified and in black or white, which GitHub permits "to
 * inform others that your project integrates with GitHub"
 * (https://brand.github.com/foundations/logo). The others are neutral glyphs, not the
 * providers' logos: Atlassian's terms allow its marks only "without any modification
 * (aside from re-sizing)", which rules out a black and white Jira or Confluence mark
 * (https://www.atlassian.com/legal/trademark); Linear's and Notion's terms for an
 * integrations list are not confirmed (issues #34, #35). The name beside the glyph says
 * which product it is.
 */
export function ConnectorIcon({ type, className }: { type: SourceType; className?: string }) {
  if (type === "github") {
    return (
      <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden="true">
        <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      aria-hidden="true"
    >
      {GLYPHS[type]}
    </svg>
  );
}

const GLYPHS: Record<Exclude<SourceType, "github">, React.ReactNode> = {
  // Issues: a ticked card.
  jira: (
    <>
      <rect x="3" y="4" width="18" height="16" />
      <path d="M8 12.5l2.5 2.5L16 9.5" />
    </>
  ),
  // Pages: a sheet with a folded corner and lines of text.
  confluence: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </>
  ),
  // Notes: stacked blocks of different widths.
  notion: (
    <>
      <rect x="3" y="3" width="18" height="18" />
      <path d="M7 8h10M7 12h10M7 16h6" />
    </>
  ),
  // A tracker: a status circle beside each line.
  linear: (
    <>
      <circle cx="6" cy="7" r="2" />
      <circle cx="6" cy="17" r="2" />
      <path d="M12 7h8M12 17h8" />
    </>
  ),
  // The fake provider of the local stack (issue #30): a dashed box, plainly a stand-in.
  fake: <rect x="3" y="3" width="18" height="18" strokeDasharray="3 3" />,
};
