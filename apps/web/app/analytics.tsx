"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { AnalyticsClient } from "@/lib/analytics/client";

/**
 * Issue #259: one page view per page the visitor opens. Rendered by the root layout only when
 * web has a PostHog project key; the SDK and everything that shapes its events are a separate
 * chunk of our own JS, imported here on the first page view and nowhere else.
 */
export function Analytics({ projectKey }: { projectKey: string }) {
  const pathname = usePathname();
  const started = useRef<Promise<AnalyticsClient | null> | null>(null);
  // An effect that runs again for the same page (React's development double run) counts once.
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (counted.current === pathname) return;
    counted.current = pathname;
    started.current ??= import("@/lib/analytics/client").then(({ startAnalytics }) =>
      startAnalytics(projectKey),
    );
    void started.current.then((posthog) => posthog?.capture("$pageview"));
  }, [pathname, projectKey]);
  return null;
}
