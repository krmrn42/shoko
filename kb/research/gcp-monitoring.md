# Shoko: GCP monitoring and alerting for about $0

Date read: 2026-12-01. Question: what production monitoring and alerting can Shoko get from Google Cloud for close to $0 a month, and what does each piece cost. Headroom under D23: about $2.40 a month (run rate about $17.60 of $20). D23 says "No paid ... monitoring".

Labels: **[verified]** read on the primary page on 2026-12-01 (quote and URL). **[measured]** read from our own project, read-only. **[arithmetic]** computed here from verified prices, not a Google statement. **[not verified]** could not be confirmed; do not rely on it.

## Answer

1. Everything below costs **$0 today**. Alerting policies are free until at least 2027-09-01 (Google says "no sooner than"); uptime checks have 1 million free executions a month per project; Error Reporting is free; Cloud Run's own metrics are free; our Cloud Logging volume is about 0.04 GiB a month against 50 GiB free.
2. After alerting is charged (not before 2027-09-01) the recommended set costs about **$0.35 to $0.85 a month**, inside the headroom. Uptime-metric alerts stay free.
3. Needed code or infra changes are small: Terraform for about six resources (applied by hand with `infra/deploy.sh`, not by the Deploy workflow), one change to the logger so Error Reporting can see our errors, and the Error Reporting API enabled. Browser-side errors are the only piece with a privacy-policy consequence.

## 1. Pricing that applies to us

All from https://cloud.google.com/stackdriver/pricing unless another URL is given (read 2026-12-01).

| Item | Rule (quoted) | Cost to us |
|---|---|---|
| Uptime checks | "Monitoring charges for each regional execution of an uptime check, beyond the free monthly allotment of 1 million executions. A check that executes in three regions counts as three executions." "The cost for uptime-check execution is $0.30/1,000 executions." Summary table: "1 million executions per Google Cloud project", effective 2022-10-01. | $0 |
| Uptime check interval and regions | REST reference (https://cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.uptimeCheckConfigs): "the only supported values are 60s (1 minute), 300s (5 minutes), 600s (10 minutes), and 900s (15 minutes)". Uptime-check guide (https://cloud.google.com/monitoring/uptime-checks): "Identify at least three checkers for your uptime check. The uptime-check region USA includes the USA_OREGON, USA_IOWA, and USA_VIRGINIA regions. Each of the USA_* regions has one checker". | A 5-minute check from the three USA checkers is 3 x 8,640 = 25,920 executions a month [arithmetic]; two such checks 51,840, 5% of the free allowance. Even 1-minute checks (about 259,000 for two) are free. |
| Alerting policies | "Starting no sooner than September 1, 2027, Cloud Monitoring will begin charging for alerting. ... $0.35 per month for each metric reference in an alerting policy. $0.50 per 1,000,000 points returned by the query of a metric alerting policy condition." "MSAs will be sent 90 days and 30 days before pricing is enabled." Summary table lists effective date "September 1, 2027". | $0 today. See section 2 for the later cost. |
| Alerting exemptions | "Metric alerting policies that use Billing, Quota, or Uptime metrics are not charged." "Log-based alerting policies use log-match conditions. Log-match conditions return no points." "Alerting policies with the following query types can have only a single condition: Log match". | Uptime alerts $0 even after 2027. A log-match alert is one metric reference, $0.35, no points. |
| Notification channels | No price on the pricing page; email and mobile are listed as channel types (https://cloud.google.com/monitoring/support/notification-options: "Email ... Mobile App: Use the Google Cloud console Mobile App to monitor your ..."). The same page says the Mobile App, PagerDuty, webhooks and Slack "are all" dependent on a third-party service and recommends email or Pub/Sub as the redundant channel (line 399 to 402 of the text form; wording not fully read). | $0 (no charge listed) |
| Cloud Run built-in metrics | "Metric data from Google Cloud and Knative isn't chargeable." ("Non-chargeable metrics".) `run.googleapis.com/request_count` has labels `response_code` and `response_code_class` (https://cloud.google.com/monitoring/api/metrics_gcp_p_z). | $0 |
| User-defined log-based metrics | "All user-defined log-based metrics are a class of Cloud Monitoring custom metrics and are chargeable." (https://cloud.google.com/logging/docs/logs-based-metrics). Pricing page: "For a scalar data type: 8 bytes for each data point written to a time series. User-defined logs-based counter metrics fall into this category." Bytes price $0.2580/MiB after "First 150 MiB per billing account". | One counter at 1 point a minute is 43,200 x 8 B = about 0.33 MiB a month [arithmetic], inside the 150 MiB free. **Not needed** by the set below, so skipped. |
| Log-based alerts | Need no metric (a log-match condition). "Log-based alerting policies don't operate on excluded logs." (https://cloud.google.com/logging/docs/alerting/log-based-alerts). You choose "the minimum time between notifications" (5 min in the example); "By default, the alert autoclose duration is set to 7 days." No per-notification price on the pricing page. | $0 today; $0.35 a month per policy after 2027-09-01 |
| Error Reporting | "There are no charges for using Error Reporting. However, you might incur Cloud Logging costs because log entries are generated and then stored by Cloud Logging." | $0 |
| Cloud Logging | "$0.50/GiB ... First 50 GiB/project/month". "Log Router: No additional charge". Retention beyond 30 days $0.01/GiB/month. | **[measured]** `logging.googleapis.com/billing/bytes_ingested` for project `stillshoko`, 2026-11-01 to 2026-12-01: 46,801,639 bytes, about 0.044 GiB, 0.09% of the free 50 GiB. |

Cloud Run cost of being probed (https://cloud.google.com/run/pricing): free tier for request-based billing "CPU - First 180,000 vCPU-seconds free per month; RAM - First 360,000 GiB-seconds free per month; Requests - 2 million requests free per month". "Idle instances that are not minimum instances are not charged." Our services are request-billed, min instances 0 (`infra/services.tf`, `min_instance_count = 0`, `cpu_idle = true`, web 1 vCPU / 512Mi).

## 2. Minimal set for Shoko, with monthly cost

| # | Piece | Detail | Now | After 2027-09-01 |
|---|---|---|---|---|
| 1 | Uptime check `web` | `GET https://stillshoko.com/api/health`, every 5 min, 3 USA checkers, content match `"status":"ok"`, TLS validated, timeout 10 s | $0 | $0 |
| 2 | Uptime check `mcp` | `GET https://mcp.stillshoko.com/health`, same settings | $0 | $0 |
| 3 | Alert policies on both uptime checks (metric `monitoring.googleapis.com/uptime_check/check_passed`), email channel | "Uptime metrics are not charged" | $0 | $0 |
| 4 | Log-match alert `severity>=ERROR` on `resource.type="cloud_run_revision"` (all three services) and `cloud_run_job` (migrate); rate limit 30 min; one policy | One metric reference, no points | $0 | $0.35 |
| 5 | Cloud Run 5xx alert: `run.googleapis.com/request_count`, `response_code_class="5xx"`, per `service_name` (web and mcp; worker too if wanted), one policy, one condition | Catches 5xx the app did not log as ERROR (platform 503, crash, out of memory) | $0 | $0.35 + points. Points: 30 s period = 86,400 a month per series; 3 series = 259,200 x $0.50/M = $0.13 [arithmetic; whether Google counts a point per series per period is not verified]. About $0.48 |
| 6 | Error Reporting new-error-group notification to the same email channel | Needs the logger change below | $0 | $0 (Error Reporting free; whether its notifications are billed as an alerting policy is **not verified**) |
| 7 | One email notification channel | | $0 | $0 |
| | **Total** | | **$0** | **about $0.35 (pieces 1-4, 7) to $0.85 (with 5)** |

Cloud Run cost of the probes: each execution is one request. 2 checks x 25,920 = 51,840 requests a month, 2.6% of the 2 million free requests [arithmetic]. At the 100 ms minimum billed time and 1 vCPU, if every probe were served by a warm instance: about 2,600 vCPU-s, 1.4% of the free 180,000 [arithmetic]. Worst case, every probe cold-starting for an assumed 3 s: about 78,000 vCPU-s, 43% of the free tier [arithmetic, the 3 s is an assumption; measure the cold start before relying on it]. Either way $0 at today's traffic, but the free tier is shared with real traffic.

**Does a check keep an instance warm?** A check is an ordinary request, so it starts an instance when none is running, and it costs Cloud Run money only as ordinary request time (not idle time, "Idle instances that are not minimum instances are not charged"). How long Cloud Run keeps an idle instance after a request is **not verified** (the min-instances page says only "Cloud Run removes instances that are not processing requests (idle)"). So a 5-minute probe may often keep one instance alive and hide cold starts from the check, and the three checkers may start more than one instance at once. Consequence for the design: the uptime check answers "is it up", not "is a cold start fast"; the 10 s cold-start target in `kb/reliability.md` still needs the `watch` measurement.

The worker has `INGRESS_TRAFFIC_INTERNAL_ONLY`; public uptime checkers cannot reach it (private checks need a VPC; not pursued). Cover it by piece 4 (its ERROR logs) and 5. A Cloud Tasks or Scheduler failure signal: the sync failures the worker logs as ERROR are caught by piece 4; a Cloud Tasks queue or Scheduler metric alert was **not verified** (metric names not read), so none is proposed.

**Neon (outside GCP).** The health paths do not touch the database: `apps/web/app/api/health/route.ts` returns `{status:"ok",service:"web"}`; mcp `/health` likewise (`apps/mcp/src/app.ts`). Do **not** make a probe touch the DB: Neon (https://neon.com/docs/introduction/scale-to-zero) "automatically scales to zero after 5 minutes" and "For Neon Free plan users, this setting is fixed"; the free plan has "100 CU-hrs monthly per project" (https://neon.com/pricing). A DB-touching probe every 5 minutes (or even 15) would keep the compute running around the clock; at 730 hours a month that is above 100 CU-hours for any compute size of 0.14 CU or more [arithmetic; the free plan's compute size is not verified]. Coverage instead: database failures reach the logs as ERROR lines (the pool logs a `db` WARN on a dropped connection, `kb/infra.md`), so piece 4 sees a sustained fault; the daily smoke test (the deployer's `scripts/smoke-prod.sh`) exercises the DB end to end. A DB-touching health path called by the `watch` agent a few times a day is possible but is a code change, not a monitoring piece.

### Error Reporting needs a logger change (not verified end to end)

Quote (https://cloud.google.com/error-reporting/docs/formatting-error-messages): "the LogEntry object must contain a stack trace or a formatted ReportedErrorEvent object." A message-only ERROR line is not captured: it needs `"@type": "type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent"`, after which "Error Reporting always evaluates the log entry as though all required fields are present" (text-message format shows `severity`, `message` and the `@type`). Alternatively "the `message` ... field of the jsonPayload contains a stack trace" is captured automatically, and "Error Reporting searches all fields in a jsonPayload for stack traces".

What our logs do (`packages/config/src/logger.ts`): one JSON line with `severity`, `time`, `service`, `message` (short text, no stack) and fields; an `Error` passed in a field is sanitised to `name`, redacted `message` and `stack` ("stack frames (never the message lines)"). So our ERROR lines have a message without a stack at top level; whether Error Reporting finds the nested `error.stack` is **not verified**. Cheapest sure path: in `createLogger`, for `severity === "ERROR"` add the `@type` above and `serviceContext: { service }`. Grouping (https://cloud.google.com/error-reporting/docs/grouping-errors): events "without a stack trace but with a message" are "Grouped by message and (if present) function name. Only the first three literal tokens of the message are considered." Our messages carry variable parts after the first words, so groups may be coarse; with a stack trace, by "exception type and the five topmost frames".

New-group email (https://cloud.google.com/error-reporting/docs/notifications): "Error Reporting triggers notifications ... When an error event can't be grouped with existing errors, indicating a new issue. When an error event occurs in an error group marked as Resolved, indicating a regression." Channels: "email, mobile, Slack, and webhooks". Setup is in the console ("Configure notifications"); whether Terraform can set it is **not verified** (no resource found in the registry docs read). Needs the Error Reporting API on: it is not in `infra/apis.tf` and `gcloud services list` shows no `clouderrorreporting.googleapis.com` [measured]; the stackdriver-errors-js README tells you to enable it, and for log-based capture it is **not verified** whether it is required.

Piece 6 overlaps piece 4 (each new ERROR also trips piece 4). Value of 6 over 4: it says "new" vs "again", and groups by cause. If the owner wants one email source, choose 4 (works today, no code change) and add 6 later.

### What exists today [measured, read-only, 2026-12-01]

`gcloud monitoring uptime list-configs`, `gcloud monitoring policies list`, `gcloud logging metrics list`: all "Listed 0 items". `gcloud beta monitoring channels list` was not run (beta component absent). Enabled: `logging`, `monitoring`, `cloudtrace`. Nothing to import.

## 3. Browser-side errors (no RUM in GCP)

| Option | Mechanism | Cost | Facts |
|---|---|---|---|
| (a) First-party endpoint `POST /api/client-error` on web that logs a sanitised line at ERROR (or WARN) | A tiny script in our pages posts message, stack, page path to our own endpoint; the logger writes it; piece 4 or 6 sees it. | $0 + a few bytes of log | No new subprocessor, no third-party request: the privacy policy today says "no analytics scripts. The public pages of this site make no requests to third parties" (`apps/web/content/pages/privacy.md`). Abuse: an unauthenticated write endpoint needs a rate limit and a body-size cap, and should log client errors at WARN (not ERROR) so a visitor cannot page us. Our logger's sanitiser and the request-URL exclusion in `infra/logging.tf` must cover the page URL (query strings carry tokens: `?token=`). Source maps are not available to Cloud Logging. |
| (b) Error Reporting client-side (`stackdriver-errors-js`) | Browser calls Error Reporting API `report` | $0 | https://cloud.google.com/error-reporting/docs/formatting-error-messages: "If you require API key-based authentication, then you must use the Error Reporting API." README (read 2026-12-01, `raw.githubusercontent.com/GoogleCloudPlatform/stackdriver-errors-js/master/README.md`): create "a browser API key" and "We highly recommend to restrict the usage of the key to your website URL only using an 'HTTP referrer' restriction"; "If API keys are not an option ... you can configure the endpoint" to a custom URL (that is option a). So yes, a key is in the page; anyone can copy it and post fake errors until the quota is hit (referrer restriction is spoofable outside a browser; I did not verify quotas). Repo not archived, last push 2026-06-30 (GitHub API). Writes produce `reported_errors` log entries, "you might incur Cloud Logging ingestion costs". Reports go to Google, who is already our processor. |
| (c) Sentry Developer plan | Browser SDK sends to Sentry | $0 on Developer: https://sentry.io/pricing/ lists Developer "Free, $0, Limited to one user", "5k errors" a month, "Alerts and notifications via email". Team is $26/mo (over our headroom) | New subprocessor: Functional Software, Inc. d/b/a Sentry (DPA https://sentry.io/legal/dpa/). Data location: "Sentry supports data storage in both the US and the EU ... once selected, your data storage location can't be changed" (https://docs.sentry.io/organization/data-storage-location/). Browser requests to a third party change the "no requests to third parties" statement and the subprocessors page (`apps/web/content/pages/subprocessors.md`). One user only. Training use of data and retention terms: **not read**. |

Recommendation: (a), later, behind a rate limit; not (b) (public key) and not (c) (new subprocessor, breaks a current privacy statement, for 5k errors).

## 4. Terraform and IAM

Pinned provider: `~> 6.0`, locked at **6.50.0** (`infra/.terraform.lock.hcl`). Registry docs read at tag v6.50.0 (`website/docs/r/<name>.html.markdown`, github.com/hashicorp/terraform-provider-google).

| Piece | Resource | Notes (from the v6.50.0 docs) |
|---|---|---|
| 1, 2 | `google_monitoring_uptime_check_config` | `period`, `timeout`, `http_check { path, port, use_ssl, validate_ssl }`, `monitored_resource { type = "uptime_url", labels }`, `content_matchers`, `selected_regions` (e.g. `["USA_OREGON","USA_IOWA","USA_VIRGINIA"]`), `checker_type` (the docs examples set `STATIC_IP_CHECKERS`; do not copy it blindly, check what the default is) |
| 3, 4, 5 | `google_monitoring_alert_policy` | Log match: `conditions { condition_matched_log { filter = "severity>=ERROR AND ..." } }` with `alert_strategy { notification_rate_limit { period = "1800s" } auto_close = "..." }` (required for log-match policies). Uptime: `condition_threshold` on `check_passed` with `resource.type="uptime_url"`. 5xx: `condition_threshold` on `run.googleapis.com/request_count` with `response_code_class="5xx"`, aligner `ALIGN_RATE` or `ALIGN_SUM`. |
| 7 | `google_monitoring_notification_channel` | `type = "email"`, `labels = { email_address = ... }`. A mobile (Cloud Console app) channel is tied to a registered device; creating it from Terraform is **not verified**; add it in the console and reference it by id if wanted. An email address in Terraform lands in the repo and state: use a variable (the owner's address is already used by the budget). |
| (log metric, not used) | `google_logging_metric` | Only if a metric is wanted |
| 6 | none found | Error Reporting notification settings are set in the console; no Terraform resource found in the docs read |
| API | `google_project_service` | add `clouderrorreporting.googleapis.com` to `infra/apis.tf` if piece 6 is chosen |

**Who applies them.** The Deploy workflow runs only targeted applies (`-target=google_cloud_run_v2_job.migrate`, `-target=google_cloud_run_v2_service.svc`, `-refresh=false`) and its comment says "It cannot change IAM, so first-time creation, IAM, Scheduler and domain changes go through infra/deploy.sh run by the owner". New monitoring resources are therefore never touched by a merge: they reach production only through `infra/deploy.sh` (full plan and apply) by hand, the same path as the logging exclusion (`kb/infra.md`: "the deployer has no logging role: a change to `infra/logging.tf` reaches production only through a targeted apply by hand"). CI (`ci.yml`, job `terraform`) only runs `fmt` and `validate`.

**Roles** (https://cloud.google.com/monitoring/uptime-checks, "To get the permissions ... API users"): `roles/monitoring.uptimeCheckConfigEditor`, `roles/monitoring.alertPolicyEditor`, `roles/monitoring.notificationChannelEditor`; console users `roles/monitoring.editor`. "If you plan to create an uptime check on a Cloud Run service, then you must also have the run.routes.invoke permission on that service." (That sentence is about the creating user; whether it matters for a Terraform apply by the owner is not verified; the owner already administers the project.) Log-based alerts: the policy is a Monitoring resource; creating a `google_logging_metric` would need `roles/logging.configWriter` (not read here). The deployer today has only `run.developer`, `serviceusage.serviceUsageConsumer`, Artifact Registry writer, state-bucket `objectAdmin`, the `act-as` bindings and one secret accessor (`infra/iam.tf`). **Recommendation: grant the deployer none of the monitoring roles**; the owner applies with their own credentials. That keeps the deployer's blast radius as it is (D28 and the comment in `deploy.yml`).

Quota project: the provider sets `user_project_override`, so API calls are billed to `stillshoko` and need `serviceUsageConsumer` (owner has it).

## 5. Privacy-policy and customer-data facts

- Uptime checks send an HTTP GET from Google's checkers to our public health paths. They carry no customer data and need no entry. They appear in our request logs (path, status, Google user agent); the policy's "Technical logs: Request metadata, such as time, path and status" already covers this.
- Alert and Error Reporting emails are sent by Google to the owner, with log text (messages are already redacted by the sanitiser, `kb/infra.md` "Logs"). The email body can include the message of an ERROR line: never log customer content in an error message (already a rule).
- Browser error capture (option a) collects page path (and URL if not stripped), user agent and error text from visitors, stored in Cloud Logging (already a processor). Add one line to `privacy.md` under Technical logs; strip the query string client-side (tokens). No cookie, no third party. Option c would also add Sentry to `subprocessors.md`, change "no requests to third parties" and need a DPA; option b sends visitors' error data to Google's API with a public key.
- Error Reporting stores error groups and sample messages in `stillshoko`, in Google's data (same processor as logs); retention not read.
- Data location: Logging, Monitoring and Error Reporting data locations were **not verified** here (Error Reporting's grouping page mentions "Data regionality" for Assured Workloads only; not read in full).

## 6. Recommendation

Do now (all $0): pieces 1, 2, 3, 4, 7 (two uptime checks, their alerts, one ERROR log alert, one email channel) in a new `infra/monitoring.tf`, applied by the owner with `infra/deploy.sh`. Then 5 (Cloud Run 5xx). This takes detection from "within 24 h" to about 5 to 10 minutes (5-minute period, failure needs more than one location, plus alert evaluation delay not measured). Update D23's "No paid monitoring" with: "free-tier Cloud Monitoring and Error Reporting are allowed; alerting is billed from 2027-09-01 at about $0.35 per policy". Set a reminder to re-read the alerting price before 2027-09-01.

Skip:
- User-defined log metrics: chargeable class, nothing in the set needs one.
- DB-touching uptime check: would defeat Neon's scale to zero and may exhaust the free 100 CU-hours.
- Private uptime check for the worker: needs a VPC, which D23's idle cap does not allow without cost (no VPC connector exists, `infra/services.tf`); the worker is covered by log alerts.
- Synthetic Monitors ($1.20 per 1,000 executions, 100 free) and any custom dashboard: not needed.
- Sentry (c) and Error Reporting browser key (b): see section 3.
- Mobile push channel via Terraform: not verifiable; use email, add the app in the console if the owner wants push.
- 1-minute uptime period: free but multiplies probe requests 5x and cold-start churn for no gain over 5 minutes.

## Open questions

1. Owner: which email address receives alerts (a personal mailbox is a single point of failure; the Google docs recommend a second channel type).
2. Owner: does the owner want the logger change (`@type` ReportedErrorEvent on ERROR) for piece 6, or is piece 4 enough?
3. Not verified: how long Cloud Run keeps an idle instance warm; whether the three checkers start up to three instances at once on a cold service; the real cold-start time (measure before deciding the interval).
4. Not verified: whether Error Reporting notifications count as billed alerting after 2027-09-01; whether Terraform can configure them; whether Error Reporting finds our nested `error.stack`.
5. Not verified: the alert evaluation delay for log-match alerts (docs promise none; measure with one test ERROR line after applying).
6. Not verified: Logging, Monitoring and Error Reporting data location and retention; Sentry's training-use terms.
7. A Cloud Tasks or Scheduler failure metric alert: metric names not read; propose only after reading the Cloud Tasks metrics page.

## Sources read (2026-12-01)

- https://cloud.google.com/stackdriver/pricing
- https://cloud.google.com/monitoring/uptime-checks
- https://cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.uptimeCheckConfigs
- https://cloud.google.com/monitoring/support/notification-options
- https://cloud.google.com/monitoring/api/metrics_gcp_p_z
- https://cloud.google.com/logging/docs/alerting/log-based-alerts
- https://cloud.google.com/logging/docs/logs-based-metrics
- https://cloud.google.com/error-reporting/docs/notifications, `/formatting-error-messages`, `/grouping-errors`
- https://cloud.google.com/run/pricing, https://cloud.google.com/run/docs/configuring/min-instances
- https://cloud.google.com/monitoring/access-control
- https://raw.githubusercontent.com/hashicorp/terraform-provider-google/v6.50.0/website/docs/r/{monitoring_uptime_check_config,monitoring_alert_policy,monitoring_notification_channel,logging_metric}.html.markdown
- https://raw.githubusercontent.com/GoogleCloudPlatform/stackdriver-errors-js/master/README.md
- https://sentry.io/pricing/, https://docs.sentry.io/organization/data-storage-location/, https://sentry.io/legal/dpa/
- https://neon.com/pricing, https://neon.com/docs/introduction/scale-to-zero
- Repo: `infra/{versions,apis,iam,wif,logging,budget,services}.tf`, `.github/workflows/deploy.yml`, `packages/config/src/logger.ts`, `apps/web/app/api/health/route.ts`, `apps/mcp/src/app.ts`, `kb/infra.md`, `kb/decisions.md` D23
