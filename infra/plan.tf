# The identity that plans (issue #330, part 1 of #326): `.github/workflows/terraform-plan.yml`
# runs `terraform plan` of a pull request's head against production as `terraform-planner`, so
# a change to infra/ is reviewed with what it would do. It can read what infra/ manages and the
# state, and change nothing.
#
# Any branch of this repository can use it: a pull request runs its own copy of the workflow
# (and of infra/), so what the planner may read is exactly what a branch author may read. It
# therefore has:
# - no write permission anywhere, the state bucket included (the plan runs with -lock=false and
#   never writes the lock object);
# - no secretmanager.versions.access: secret names and who reads them, never a value;
# - no logging.logEntries.*: the log exclusion's filter, never a log entry.
# The precondition on the role below enforces the first and the last two on every plan.
#
# Nothing here touches the deployer: its account, roles, pool, provider and binding are in
# iam.tf and wif.tf. The planner has a pool of its own, so no token it accepts can match the
# deployer's binding, which names a subject in the `github` pool.

resource "google_service_account" "planner" {
  account_id   = "terraform-planner"
  display_name = "Shoko Terraform plan (read only)"

  depends_on = [google_project_service.api]
}

locals {
  planner_email = google_service_account.planner.email

  # What a refresh of every resource in infra/ reads, each with the resources that need it.
  # Cloud Run is the predefined roles/run.viewer below instead: its domain mappings have no
  # permission of their own to list here.
  planner_permissions = [
    "resourcemanager.projects.get",                         # the provider's project lookups
    "resourcemanager.projects.getIamPolicy",                # google_project_iam_member (deployer, planner)
    "serviceusage.services.get",                            # google_project_service
    "serviceusage.services.list",                           # google_project_service
    "serviceusage.services.use",                            # user_project_override (versions.tf): API calls billed to the project
    "iam.serviceAccounts.get",                              # google_service_account
    "iam.serviceAccounts.getIamPolicy",                     # google_service_account_iam_member
    "iam.roles.get",                                        # google_project_iam_custom_role.planner (this role)
    "iam.googleapis.com/workloadIdentityPools.get",         # google_iam_workload_identity_pool
    "iam.googleapis.com/workloadIdentityPoolProviders.get", # google_iam_workload_identity_pool_provider
    "artifactregistry.repositories.get",                    # google_artifact_registry_repository
    "artifactregistry.repositories.getIamPolicy",
    "cloudtasks.queues.get", # google_cloud_tasks_queue
    "cloudtasks.queues.getIamPolicy",
    "cloudscheduler.jobs.get",      # google_cloud_scheduler_job
    "cloudscheduler.jobs.fullView", # the job as configured (its HTTP target), not a redacted view
    "secretmanager.secrets.get",    # google_secret_manager_secret: name and replication, no value
    "secretmanager.secrets.getIamPolicy",
    "storage.buckets.get",          # the state bucket's metadata
    "storage.buckets.getIamPolicy", # google_storage_bucket_iam_member
    "logging.exclusions.get",       # google_logging_project_exclusion
  ]

  # Read only: a get, a getIamPolicy, or one of these. Never a log entry or a secret version.
  planner_reads = ["serviceusage.services.list", "serviceusage.services.use", "cloudscheduler.jobs.fullView"]
}

resource "google_project_iam_custom_role" "planner" {
  role_id     = "terraformPlanner"
  title       = "Shoko Terraform plan"
  description = "Read what infra/ manages, for terraform plan. No write, no secret value, no log entry (infra/plan.tf)."
  permissions = local.planner_permissions

  lifecycle {
    precondition {
      condition = alltrue([
        for p in local.planner_permissions :
        (can(regex("\\.(get|getIamPolicy)$", p)) || contains(local.planner_reads, p))
        && !can(regex("^(logging\\.logEntries|logging\\.views|secretmanager\\.versions)\\.", p))
      ])
      error_message = "terraform-planner may only read: each permission is a get, a getIamPolicy or one listed in local.planner_reads, and none reads log entries or secret versions (issue #330)."
    }
  }
}

resource "google_project_iam_member" "planner" {
  for_each = {
    custom = google_project_iam_custom_role.planner.id
    # Cloud Run services, jobs, their IAM, and the domain mappings. Read only: get, list and
    # getIamPolicy of Cloud Run resources, and their recommendations.
    run = "roles/run.viewer"
  }
  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${local.planner_email}"
}

# The state: objects.get and objects.list on this bucket only, no write.
resource "google_storage_bucket_iam_member" "planner_state" {
  bucket = "stillshoko-tfstate"
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${local.planner_email}"
}

# google_billing_budget.monthly (budget.tf) lives on the billing account, outside the project.
# Billing Account Viewer is the narrowest role that reads a budget (billing.budgets.get). It
# also shows the account's spend, prices and payment details; it changes nothing. Applying
# this needs a billing account administrator (issue #330, owner actions).
resource "google_billing_account_iam_member" "planner" {
  billing_account_id = var.billing_account
  role               = "roles/billing.viewer"
  member             = "serviceAccount:${local.planner_email}"
}

# ---- Workload Identity Federation: the plan workflow, for a pull request of this repository ----

resource "google_iam_workload_identity_pool" "github_plan" {
  workload_identity_pool_id = "github-plan"
  display_name              = "GitHub Actions: Terraform plan"

  depends_on = [google_project_service.api]
}

locals {
  plan_workflow = "${var.github_repository}/.github/workflows/terraform-plan.yml"
  # GitHub's immutable subject (see wif.tf) for a job of a pull_request event with no
  # environment: repo:<owner>@<owner_id>/<name>@<repo_id>:pull_request.
  plan_subject = format(
    "repo:%s@%s/%s@%s:pull_request",
    split("/", var.github_repository)[0], var.github_owner_id,
    split("/", var.github_repository)[1], var.github_repository_id,
  )
}

resource "google_iam_workload_identity_pool_provider" "github_plan" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_plan.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-plan"
  display_name                       = "GitHub OIDC, plan workflow"

  attribute_mapping = {
    "google.subject"             = "assertion.sub"
    "attribute.repository"       = "assertion.repository"
    "attribute.repository_id"    = "assertion.repository_id"
    "attribute.event_name"       = "assertion.event_name"
    "attribute.job_workflow_ref" = "assertion.job_workflow_ref"
  }

  # Only the plan workflow, run for a pull request of this repository (name and numeric id,
  # as in wif.tf). A pull request runs the workflow at refs/pull/<n>/merge.
  attribute_condition = join(" && ", [
    "assertion.repository == \"${var.github_repository}\"",
    "assertion.repository_id == \"${var.github_repository_id}\"",
    "assertion.event_name == \"pull_request\"",
    "assertion.ref.startsWith(\"refs/pull/\")",
    "assertion.job_workflow_ref.startsWith(\"${local.plan_workflow}@refs/pull/\")",
  ])

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github_impersonates_planner" {
  service_account_id = google_service_account.planner.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github_plan.name}/subject/${local.plan_subject}"
}

# The workflow names these two; keep them in step (terraform-plan.yml, env).
output "plan_wif_provider" {
  value = google_iam_workload_identity_pool_provider.github_plan.name
}

output "planner_email" {
  value = local.planner_email
}
