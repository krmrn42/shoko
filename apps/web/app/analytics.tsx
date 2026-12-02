"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { AnalyticsClient } from "@/lib/analytics/client";

/**
 * Issue #259: a page view on each navigation. Rendered by the root layout only when web has
 * a PostHog project key; the SDK and everything that shapes its events are a separate chunk
 * of our own JS, loaded here, so a page without this component loads none of it.
 */
export function Analytics({ projectKey }: { projectKey: string }) {
  const pathname = usePathname();
  const started = useRef<Promise<AnalyticsClient | null> | null>(null);
  useEffect(() => {
    // The SDK is imported here, on the first page view, and nowhere else.
    started.current ??= import("@/lib/analytics/client").then(({ startAnalytics }) =>
      startAnalytics(projectKey),
    );
    void started.current.then((posthog) => posthog?.capture("$pageview"));
  }, [pathname, projectKey]);
  return null;
}
