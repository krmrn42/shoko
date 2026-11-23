import Link from "next/link";
import type { SourceDefinition, SourceType } from "@shoko/connectors";
import { cn } from "@shoko/ui";
import { ConnectorIcon } from "./connector-icon";

export interface GalleryTile {
  source: SourceDefinition;
  /** Where the tile goes: the provider's authorization, or the source's form. */
  href: string;
  /** Leaves Shoko for the provider (a plain link, not client navigation). */
  external: boolean;
  /** One muted line under the name: what is connected, or how it connects for now. */
  note: string;
}

/** The order connectors are shown in. */
export const GALLERY_ORDER: SourceType[] = ["github", "jira", "confluence", "notion", "linear"];

/**
 * D25: the connectors as tiles, each with its mark, its name and a plus. A tile is one
 * link; there are no tiles that do nothing.
 */
export function ConnectorGallery({ tiles }: { tiles: GalleryTile[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Connectors">
      {tiles.map((tile) => {
        const className = cn(
          "group flex h-full min-h-36 flex-col justify-between border border-line p-4 no-underline",
          "hover:bg-fg hover:text-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg",
        );
        const body = (
          <>
            <span className="flex items-start justify-between">
              <ConnectorIcon type={tile.source.type} className="size-9" />
              <span aria-hidden="true" className="font-mono text-xl leading-none">
                +
              </span>
            </span>
            <span className="mt-6 block">
              <span className="block text-base font-semibold">{tile.source.label}</span>
              <span className="mt-0.5 block text-xs text-muted group-hover:text-bg">
                {tile.note}
              </span>
            </span>
          </>
        );
        return (
          <li key={tile.source.type}>
            {tile.external ? (
              <a href={tile.href} className={className} aria-label={`Add ${tile.source.label}`}>
                {body}
              </a>
            ) : (
              <Link href={tile.href} className={className} aria-label={`Add ${tile.source.label}`}>
                {body}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
