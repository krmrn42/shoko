# Stripe test mode: what it can and cannot show

Read on 2026-11-23 for issue #46 (`scripts/e2e-stripe-test.sh`). Each fact has its source; "observed" means seen in the test account `acct_1UeTgzD6tyGJigzU` on that day with the SDK's pinned API version `2026-10-28.endive`, by the run itself or while building it.

## Test clocks

| Question | Finding | Source |
|---|---|---|
| How many customers | "You can simulate up to: Three customers; Three subscriptions, including scheduled subscriptions, per customer" | https://docs.stripe.com/billing/testing/test-clocks/api-advanced-usage ("Limitations") |
| Attaching a customer | Only at creation: `test_clock` on `customers.create`. An existing customer can get a new clock, but "the initial `frozen_time` can't be in the past" and the account must have no Automations | same page ("Existing customers") |
| How far one advance goes | "Advance time in intervals of up to two. The length of the interval is based on the shortest service period associated with the subscription"; for a monthly subscription, two months | same page ("Advance the simulated time") |
| Knowing an advance is done | "it takes a few seconds to advance"; poll the clock's `status` (`advancing`, `ready`, `internal_failure`) or listen to `test_helpers.test_clock.ready` | same page ("Monitor and handle changes") |
| A renewal invoice | Created as a draft at the period end, "finalized and paid automatically" about one hour later | same page ("Test subscription renewals") |
| Deleting | "Deleting the simulation also deletes the test customers associated with the clock and cancels their subscriptions." Clocks are "automatically deleted 30 days after you create them" | same page ("Delete a simulation") |
| Listing | "The List all customers endpoint doesn't return customers associated with test clocks unless you specify a test clock ID"; the same holds for invoices without a customer or subscription filter | same page |
| Rate limits | "10 new invoices per subscription, per minute; 20 new invoices per subscription, per day", counted in the clock's frozen time; "advance the simulated time of the clock by a few minutes" to get past them | same page ("Rate limit errors") |
| Bank debits | "Test clock advancement currently doesn't support collecting payments through bank debits (for example, `us_bank_account` payment method types)." The subscription stays `active` and the payment is collected after the advance | same page ("Caveats with payment processing") |
| Wall-clock cost | Observed: an advance with two customers on the clock took 10 to 50 seconds, longer when it crosses a renewal or a payment retry | observed |

Consequence: one clock for the whole lifecycle scenario (two customers), the apps' clock moved to the same time after each advance, and the bank-debit case in real time on customers without a clock.

## Billing meters

| Question | Finding | Source |
|---|---|---|
| Timestamps | "Make sure the timestamp is within the past 35 calendar days and isn't more than 5 minutes in the future." | https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api ("Event timestamps") |
| Which clock judges them | Observed: for a customer on a test clock, the clock's time. A day reported ahead of the clock is refused ("The event timestamp cannot be in future"), so Stripe's clock is advanced first and the apps report afterwards | observed (also kb/infra.md, "Verified in Stripe test mode") |
| When usage shows | "Stripe processes meter events asynchronously, so aggregated usage in meter event summaries and on upcoming invoices might not immediately reflect recently received meter events." Observed: the summary matched 20 to 60 seconds after 30 events | same page; observed |
| Late usage | "Stripe might accept an event after finalization and include it in meter summaries without updating the finalized invoice or adding the usage to the next invoice." | same page |
| Rate limits | In a sandbox "calls to the Meter Events endpoint count toward your global rate limit"; live mode has its own 1000 per second and "one concurrent call per customer per meter" | same page ("Rate limits") |

Consequence: the run waits for the meter's summary to equal what Shoko reported before it lets the renewal happen, by asking again, not by a fixed pause.

## Events without a webhook endpoint

Stripe cannot reach a local stack, and the Stripe CLI is not installed on the build machine. The run lists events (`GET /v1/events`, filtered to the eight handled types) and posts each to `/api/stripe/webhook` with a `Stripe-Signature` made by the SDK (`webhooks.generateTestHeaderString`) from a secret the stack invented. Chosen over `stripe listen` because it needs nothing installed or logged in, creates nothing in Stripe, and lets a step decide the order and repeat a delivery.

What this does not show: Stripe's own delivery (retries, timing, the endpoint's `api_version`). An event read from the API is rendered in the account's default version (`2026-11-18.endive` in the test account), a production endpoint made by `pnpm stripe:setup` gets `2026-10-28.endive`. The handler reads only ids from an event and re-reads the objects, so the difference does not reach it. The live endpoint is checked once per deploy by the `release` agent.

## Bank debit (issue #43)

| Question | Finding | Source |
|---|---|---|
| Test bank accounts | `pm_usBankAccount_success`, `pm_usBankAccount_insufficientFunds`, `pm_usBankAccount_accountClosed`, `pm_usBankAccount_noAccount`, `pm_usBankAccount_debitNotAuthorized`, `pm_usBankAccount_processing` (stays in processing) and others | https://docs.stripe.com/payments/ach-direct-debit/accept-a-payment?payment-ui=direct-api ("Test account numbers") |
| Timing in test mode | "Test transactions settle instantly". Observed: the first invoice of a subscription was `open` for 10 to 20 seconds, then paid or failed | same page ("Test settlement behavior"); observed |
| Naming the method | The pinned API version refuses `payment_method_types` ("no longer supported. Payment methods are now managed from your Dashboard settings"), and the test account has bank debit off, as production does. A SetupIntent sent with `Stripe-Version: 2025-08-27.basil` still takes it; the subscription is then created normally with that payment method as its default | observed |
| A first debit that fails | Documented: "If the payment fails later, Stripe voids the invoice but the subscription remains `active`." **Observed instead:** the subscription went `active` at once, then `past_due` with the first invoice still `open`, and `invoice.payment_failed` was sent. Shoko then shows `paid/past_due`: the paid plan with the grace period running, for an organization that never paid | https://docs.stripe.com/billing/subscriptions/overview ("Payment methods with delayed payment confirmation"); observed in every run |

The difference between the documented and the observed outcome matters for issue #43: its fix must hold for both (`active` with a voided invoice, and `past_due` with an open one). The run's step "After the failed first debit the organization is on the free plan" is marked as a known failure for #43 and turns into a required step when it starts passing.
