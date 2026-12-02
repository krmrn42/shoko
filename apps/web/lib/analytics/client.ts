// Hooks window.onerror and onunhandledrejection for error tracking. PostHog loads this file
// from its CDN when it is missing; the no-external build never does, so without it no error was
// ever captured (review of PR #274, Low 2). Bundled here, it is our own JS like the rest.
import "posthog-js/dist/exception-autocapture";
import { ErrorTrackingExtensions } from "posthog-js/dist/extension-bundles";
import { posthog, type PostHog, type PostHogConfig } from "posthog-js/dist/module.slim.no-external";
import { scrubEvent } from "./pages";

/**
 * Issue #259, D31: PostHog in the browser. This module, and the SDK with it, is a chunk of our
 * own JS that only <Analytics> imports, and the root layout renders that only when web has a
 * project key: nothing is fetched from PostHog, and without a key nothing of this is loaded.
 */

/** Where the browser sends events: our own origin, forwarded by app/ingest to PostHog EU. */
export const ANALYTICS_PATH = "/ingest";

/** The SDK instance, as `startAnalytics` returns it. */
export type AnalyticsClient = PostHog;

interface PrivacySignals {
  globalPrivacyControl?: boolean;
  doNotTrack?: string | null;
}

/** Global Privacy Control or Do Not Track, from the navigator or the window: no analytics. */
export function analyticsAllowed(win: Window = window): boolean {
  const nav = win.navigator as Navigator & PrivacySignals;
  const legacy = (win as Window & PrivacySignals).doNotTrack;
  return !(nav.globalPrivacyControl === true || nav.doNotTrack === "1" || legacy === "1");
}

/** posthog-js reads `rewriteRequestPath` from its configuration (RequestRouter). */
interface SdkPathOption {
  rewriteRequestPath: (url: URL) => URL;
}

/**
 * Cookieless, no person profiles, nothing captured on its own but what `startAnalytics` and
 * error tracking capture, every event rewritten by `scrubEvent` before it is sent.
 */
export function analyticsConfig(win: Window): Partial<PostHogConfig> & SdkPathOption {
  return {
    api_host: `${win.location.origin}${ANALYTICS_PATH}`,
    // The SDK posts to `/ingest/e/`, and Next.js answers a path ending in a slash with a 308
    // to the one without: two requests per batch. Sent without the slash, it is one. (The
    // setting is the SDK's own, not in its types; test/analytics-client.test.ts holds the URL.)
    rewriteRequestPath: (url) => {
      url.pathname = url.pathname.replace(/(.)\/+$/, "$1");
      return url;
    },
    // Nothing in cookies, localStorage or sessionStorage; PostHog counts visitors with a
    // daily-salted hash it computes on its side.
    cookieless_mode: "always",
    person_profiles: "never",
    // Page views are captured by <Analytics> on each navigation, nothing else is.
    capture_pageview: false,
    capture_pageleave: false,
    autocapture: false,
    capture_dead_clicks: false,
    rageclick: false,
    capture_heatmaps: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    // No /flags or remote configuration request, and no script from anywhere.
    advanced_disable_flags: true,
    disable_external_dependency_loading: true,
    respect_dnt: true,
    // Uncaught errors and rejections, not console.error. `scrubEvent` sends each with no
    // message, a built-in name and only our bundle's frames.
    capture_exceptions: {
      capture_unhandled_errors: true,
      capture_unhandled_rejections: true,
      capture_console_errors: false,
    },
    before_send: (event) =>
      scrubEvent(
        event,
        { origin: win.location.origin, href: win.location.href },
        win.document.title,
      ),
  };
}

/**
 * Start PostHog with `projectKey`, or do nothing (null) when the visitor sends GPC or DNT.
 * The SDK is the slim build that never loads external code, with only error tracking added.
 */
export function startAnalytics(projectKey: string, win: Window = window): PostHog | null {
  if (!analyticsAllowed(win)) return null;
  posthog.init(projectKey, {
    ...analyticsConfig(win),
    // The extension bundle is typed against the slim build that may load external code; the
    // classes are the same (test/analytics-client.test.ts sends an exception through them).
    __extensionClasses: {
      ...ErrorTrackingExtensions,
    } as unknown as PostHogConfig["__extensionClasses"],
  });
  return posthog;
}
