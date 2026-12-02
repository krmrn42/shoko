import { randomUUID } from "node:crypto";
import type { Logger } from "./logger";

/**
 * D31: PostHog Cloud, EU region. The only host Shoko sends analytics to: web forwards the
 * browser's events here (apps/web/app/ingest) and `serverAnalytics` posts here. Never taken
 * from a request or from configuration.
 */
export const POSTHOG_EU_INGEST_HOST = "https://eu.i.posthog.com";

/**
 * A property of a server event: a word or a number that describes the event, never one that
 * identifies a person, an organization or their data (kb/dev-guide.md, "Analytics events").
 */
export type ServerEventProperties = Record<string, string | number | boolean>;

export interface ServerAnalytics {
  /** False without a project key: `capture` then sends nothing. */
  readonly enabled: boolean;
  /**
   * Send one event. Resolves when PostHog answered or the send failed; never throws. D31
   * accepts that a failed send loses the event, so a caller never waits on it to do its work.
   */
  capture(event: string, properties?: ServerEventProperties): Promise<void>;
}

export interface ServerAnalyticsOptions {
  fetch?: typeof fetch;
  logger?: Logger;
  /** Give up on PostHog after this long. Default 3 seconds. */
  timeoutMs?: number;
}

/**
 * The server-side sender for milestone events (issue #78), off without a key. Each event
 * gets a random `distinct_id` and no person profile, so no two events can be joined to one
 * person; the database stays the record of who did what. PostHog sees the calling service's
 * address, not a visitor's: GeoIP is turned off for these events.
 */
export function serverAnalytics(
  projectKey: string | null | undefined,
  options: ServerAnalyticsOptions = {},
): ServerAnalytics {
  if (!projectKey) return { enabled: false, capture: async () => {} };
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3000;
  return {
    enabled: true,
    async capture(event, properties = {}) {
      try {
        const response = await send(`${POSTHOG_EU_INGEST_HOST}/i/v0/e/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: projectKey,
            event,
            distinct_id: randomUUID(),
            timestamp: new Date().toISOString(),
            properties: {
              ...properties,
              $process_person_profile: false,
              $geoip_disable: true,
              $lib: "shoko-server",
            },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          options.logger?.warn("analytics event not accepted", { event, status: response.status });
        }
      } catch (error) {
        options.logger?.warn("analytics event not sent", { event, error });
      }
    },
  };
}
