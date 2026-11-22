import { handleStripeEvent, type WebhookDeps, type WebhookResult } from "@shoko/billing";
import { WebhookModeMismatchError, type Stripe } from "@shoko/billing/stripe";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";

export interface WebhookRequestDeps {
  db: Database;
  verify: (rawBody: string, signature: string) => Promise<Stripe.Event>;
  deps: WebhookDeps;
  logger: Logger;
  /**
   * Runs after every handled (or duplicate) event: sends the non-payment emails (N7). If
   * it fails the answer is 500, so Stripe retries and the retry sends them.
   */
  afterEvent?: () => Promise<void>;
}

/**
 * POST /api/stripe/webhook. 400 without a valid signature (nothing is read from an
 * unsigned body) or for an event from the other Stripe mode (a test event with a live key,
 * or the reverse: security review N9), 200 once the event is handled or recognised as a
 * duplicate, 500 when handling failed so Stripe retries.
 */
export async function handleWebhookRequest(
  request: Request,
  w: WebhookRequestDeps,
): Promise<Response> {
  const signature = request.headers.get("stripe-signature");
  if (!signature) return Response.json({ error: "missing_signature" }, { status: 400 });
  const body = await request.text();
  let event: Stripe.Event;
  try {
    event = await w.verify(body, signature);
  } catch (error) {
    if (error instanceof WebhookModeMismatchError) {
      w.logger.warn("stripe webhook from the other mode refused", {
        livemode: error.eventLivemode,
      });
      return Response.json({ error: "livemode_mismatch" }, { status: 400 });
    }
    w.logger.warn("stripe webhook with an invalid signature");
    return Response.json({ error: "invalid_signature" }, { status: 400 });
  }
  let result: WebhookResult;
  try {
    result = await handleStripeEvent(w.db, event, w.deps);
  } catch (error) {
    w.logger.error("stripe webhook failed", {
      eventId: event.id,
      type: event.type,
      error: error instanceof Error ? error.message : String(error),
    });
    return Response.json({ error: "handler_failed" }, { status: 500 });
  }
  if (w.afterEvent) {
    try {
      await w.afterEvent();
    } catch (error) {
      w.logger.error("stripe webhook follow-up failed", { eventId: event.id, error });
      return Response.json({ error: "follow_up_failed" }, { status: 500 });
    }
  }
  return Response.json({ received: true, outcome: result.outcome });
}
