# Cloud Run: a new revision that exits at start-up, under `terraform apply`

Read on 2026-12-07 for issue #326 (risk accepted by the owner the same day, PR #433 M1 (c)). Read only: nothing was run against GCP or production. "Read" means a sentence in the cited page or source; "inferred" means our reasoning from those; "not verified" is not found in any primary source.

Our code (commit `463a67b`): `infra/services.tf` `google_cloud_run_v2_service.svc` (web, mcp, worker) sets no `traffic` block, so the provider's default applies. The provider is `~> 6.0` (`infra/versions.tf`). `infra/migrate.tf` and `infra/counts.tf` define `google_cloud_run_v2_job` and set neither `start_execution_token` nor `run_execution_token`.

## 1. Traffic: the ready revision keeps serving

Answer: yes, the previous ready revision keeps 100%, with `traffic` unset and also with `TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST`. Customers are served.

| Claim | Quote | Source |
|---|---|---|
| A revision that fails its start-up check gets no traffic | "By default, Cloud Run checks that your deployment is healthy by starting an instance and waiting for its startup probe to pass. If the health check fails, the revision will be marked as unhealthy and the traffic won't be routed to it." | https://cloud.google.com/run/docs/deploying ("Disable the deployment health check") |
| After a failed update the serving state is the old one | "If reconciliation failed, trafficStatuses, observedGeneration, and latestReadyRevision will have the state of the last serving revision, or empty for newly created Services." | https://cloud.google.com/run/docs/reference/rest/v2/projects.locations.services (field `reconciling`) |
| `LATEST` means latest *ready*, not latest created | "Allocates instances to the Service's latest ready Revision." | https://cloud.google.com/run/docs/reference/rest/v2/projects.locations.services (`TrafficTargetAllocationType`) |
| Unset `traffic` is `LATEST` at 100% | "If traffic is empty or not provided, defaults to 100% traffic to the latest Ready Revision." | https://github.com/GoogleCloudPlatform/magic-modules/blob/main/mmv1/products/cloudrunv2/Service.yaml (`traffic`) |

So the two settings behave the same: `LATEST` names the latest revision that became ready. A container that exits at start never becomes ready.

Not verified: that exiting at start (rather than failing to listen on `PORT`) is judged by the start-up probe in the same way. Inferred: the instance never passes its probe, which is the case the docs describe ("Container failed to start", https://cloud.google.com/run/docs/troubleshooting). Not tested live.

Caveat from the docs: after a rollback or a split, "all subsequent deployments use that traffic split pattern going forward" (https://cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration). Terraform with no `traffic` block does not pin traffic, so an owner's console change would persist.

## 2. What `terraform apply` reports, what state records, whether the next apply retries

Answer: apply reports an error (not a timeout, not success). The state records the new configuration anyway. The next apply does not retry: it plans no change. This is an open, unfixed provider bug.

| Claim | Evidence | Source |
|---|---|---|
| Apply waits for the operation and returns its error | Update sends PATCH, then `CloudRunV2OperationWaitTime(... "Updating Service" ...)`, and `if err != nil { return err }`; on success it calls Read. The wait ends by the operation's own result; the 20-minute update timeout is only the upper bound. | `google/services/cloudrunv2/resource_cloud_run_v2_service.go` (hashicorp/terraform-provider-google, main); timeouts in `mmv1/products/cloudrunv2/Service.yaml` (`update_minutes: 20`) |
| The failed update still writes the new config into state | "it has been discovered that during an update when an error is returned, the proposed config is set into state, even without any calls to d.Set." The service's update path does not call `d.Partial(true)` (searched the file for `Partial`: no match). | https://github.com/hashicorp/terraform-plugin-sdk/blob/main/helper/schema/resource_data.go (comment on `Partial`) |
| The next plan shows no change | Reported and confirmed by a maintainer: "Run apply again. Notice the apply says no changes are needed. Checking the cloud run console confirms the current running revision is the previous `nginx` revision." Maintainer: "Confirmed issue ... subsequent terraform apply shows no changes or errors as if no error had occurred." Later: "it becomes impossible to trigger a new deployment with the same service configuration from Terraform (because no change is detected)." Issue open, last updated 2025-10-31. Related open issue for the create case: #16765 (updated 2026-05-08). | https://github.com/hashicorp/terraform-provider-google/issues/22565 and /16765, read 2026-12-07 |

What the reports show: provider 6.27.0 and 6.33.0. Our lock file (`infra/.terraform.lock.hcl`) pins provider 6.50.0. Not verified: that 6.50.0 still behaves so (the issue is open and the code read is `main`, but the reports are on 6.27.0 and 6.33.0), and the exact error text and time to failure (not stated in the sources; the reports say "errors out").

Consequence (inferred): after a failed rollout the pipeline goes red once, then a re-run of the same apply reports success and changes nothing, while the old revision still serves. The way to retry is a change that alters the template (the repo's `secret_generation` label, an image tag) or `terraform apply -replace=...`. Whether `-replace` is wanted for a service is not assessed here.

## 3. A `google_cloud_run_v2_job` whose template changes

Answer: nothing runs at apply time. A job has revisions neither in the traffic sense nor in a rollout; the change only updates the stored template, which the next execution uses. A broken container shows only when the job is executed.

| Claim | Evidence | Source |
|---|---|---|
| Apply does not run the job unless a token is set | Fields `start_execution_token` / `run_execution_token`: "A unique string used as a suffix creating a new execution upon job create or update. The Job will become ready when the execution is successfully started [or: completed]." We set neither. | https://github.com/GoogleCloudPlatform/magic-modules/blob/main/mmv1/products/cloudrunv2/Job.yaml; `infra/migrate.tf`, `infra/counts.tf` (grep for `execution_token`: no match) |
| Create and update are separate from execute | "After you create or update a job, you can do the following: Execute the job as a one-off, on a schedule, or as part of a workflow." | https://cloud.google.com/run/docs/create-jobs |

So `infra/deploy.sh` step 3 (`terraform apply -target=...migrate`, then `gcloud run jobs execute migrate --wait`) is where a bad migrate image fails, at the `execute` step and not at apply. Not verified: whether the API rejects a template at update (for example a missing secret version, which `infra/variables.tf` says fails a service deploy); the docs read do not say for jobs.

## Recommendation

Accept the risk as recorded, with its true shape: customers keep being served on the previous revision (1), but the failure is visible once (red apply) and then hidden (2): a re-run is green and changes nothing. Whatever watches a deploy must check that the service's `latestReadyRevision` equals `latestCreatedRevision` (REST fields above) rather than trust a second green apply. Jobs (3) fail only when executed.

## Open

- Not tested live (no GCP access by design): the case of a container exiting at start, the error text, and the time to failure.
- Behaviour on our locked provider 6.50.0 was not tested; the source read is `main`.
