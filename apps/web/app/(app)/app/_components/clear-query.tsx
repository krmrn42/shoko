"use client";

import { useEffect } from "react";

/**
 * Removes one-time message parameters from the address bar once the page has shown their
 * message, so a reload or a copied link does not repeat "cancelled" or "reconnected".
 */
export function ClearQuery({ names }: { names: string[] }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    let changed = false;
    for (const name of names) {
      if (url.searchParams.has(name)) {
        url.searchParams.delete(name);
        changed = true;
      }
    }
    if (changed) window.history.replaceState(window.history.state, "", url);
  }, [names]);
  return null;
}
