"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether the consent page is between an organization switch and the page being shown
 * again for it. The picker sets it; Allow and Deny wait for it, because pressing Allow
 * then would name the organization of a page that is about to be replaced, and leaving
 * while the new page is still arriving cuts its stream short (the server logs that as an
 * error). One page, one store: the two controls are siblings with server-rendered content
 * between them.
 */
let busy = false;
const listeners = new Set<() => void>();

export function setConsentBusy(next: boolean): void {
  if (busy === next) return;
  busy = next;
  for (const listener of listeners) listener();
}

export function useConsentBusy(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => busy,
    () => false,
  );
}
