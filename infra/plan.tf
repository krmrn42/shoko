# The identity that plans (issue #330, part 1 of #326): `.github/workflows/terraform-plan.yml`
# runs `terraform plan` of a pull request's head against production as `terraform-planner`, so
# a change to infra/ is reviewed with what it would do. It can read what infra/ manages and the
# state, and change nothing.
#
# A pull request runs its own copy of the workflow (and of infra/), so whoever opens or pushes
# to one can do with the planner whatever it may read. Only the people who may change infra/
# get it: the provider below admits a run only when its actor is the owner or the lead's app
# (var.plan_actor_ids), never the marketer's app. And the planner itself has:
# - no write permission anywhere, the state bucket included (the plan runs with -lock=false and
#   never writes the lock object);
# - no secret value: secret names and who reads them, never a version;
# - no log entry: the log exclusion's filter, never what it filters;
# - no object data but the state's.
# The preconditions below check the custom role's permissions and the predefined roles on
# every plan (what each checks is in its error message).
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
    "iam.roles.get",                                        # google_project_iam_custom_role (this role, the applier's three)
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

  # The custom role's rule: a get, a getIamPolicy, or one of these reads; and never one on a
  # resource that holds data rather than configuration (objects, secret versions, service
  # account keys, log entries and views, queued tasks, builds).
  planner_reads = ["serviceusage.services.list", "serviceusage.services.use", "cloudscheduler.jobs.fullView"]
  # Only the services infra/ manages: a permission of any other service needs this list changed.
  planner_services = "^(resourcemanager|serviceusage|iam|artifactregistry|cloudtasks|cloudscheduler|secretmanager|storage|logging)\\."
  planner_data     = "^(storage\\.objects|secretmanager\\.versions|iam\\.serviceAccountKeys|logging\\.(logEntries|privateLogEntries|views|buckets|links)|cloudtasks\\.tasks|cloudbuild\\.)"

  # The only predefined roles the planner may hold, each read from `gcloud iam roles describe`
  # on 2026-12-03: get, list and getIamPolicy only, no secret version, no log entry.
  # roles/storage.objectViewer reads object data, so it is granted on the state bucket only.
  planner_predefined_roles = ["roles/run.viewer", "roles/storage.objectViewer", "roles/billing.viewer"]

  # The predefined roles granted below.
  planner_project_roles = {
    # Cloud Run services, jobs, their IAM, and the domain mappings. Read only: get, list and
    # getIamPolicy of Cloud Run resources, and their recommendations.
    run = "roles/run.viewer"
  }
  planner_state_role   = "roles/storage.objectViewer"
  planner_billing_role = "roles/billing.viewer"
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
        && can(regex(local.planner_services, p))
        && !can(regex(local.planner_data, p))
      ])
      error_message = "Each permission of terraform-planner's custom role must end in .get or .getIamPolicy, or be listed in local.planner_reads; belong to a service in local.planner_services; and none may match local.planner_data (object data, secret versions, service account keys, log entries, queued tasks, builds). Issue #330."
    }
    precondition {
      condition = alltrue(concat(
        [for r in values(local.planner_project_roles) : contains(local.planner_predefined_roles, r) && r != "roles/storage.objectViewer"],
        [contains(local.planner_predefined_roles, local.planner_state_role), contains(local.planner_predefined_roles, local.planner_billing_role)],
      ))
      error_message = "terraform-planner may hold only the predefined roles in local.planner_predefined_roles, and roles/storage.objectViewer (object data) on the state bucket only, never on the project. Issue #330."
    }
  }
}

resource "google_project_iam_member" "planner" {
  for_each = merge({ custom = google_project_iam_custom_role.planner.id }, local.planner_project_roles)
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${local.planner_email}"
}

# The state: objects.get and objects.list on this bucket only, no write.
resource "google_storage_bucket_iam_member" "planner_state" {
  bucket = "stillshoko-tfstate"
  role   = local.planner_state_role
  member = "serviceAccount:${local.planner_email}"
}

# google_billing_budget.monthly (budget.tf) lives on the billing account, outside the project.
# Billing Account Viewer is the narrowest role that reads a budget (billing.budgets.get). It
# also shows the account's spend, prices and payment details; it changes nothing. Applying
# this needs a billing account administrator (issue #330, owner actions).
resource "google_billing_account_iam_member" "planner" {
  billing_account_id = var.billing_account
  role               = local.planner_billing_role
  member             = "serviceAccount:${local.planner_email}"
}

# ---- Workload Identity Federation: the plan workflow, for a pull request of this repository ----

variable "plan_actor_ids" {
  description = "Numeric GitHub user ids whose pull request runs may plan as terraform-planner: those who may change infra/. The owner (krmrn42) and the lead's app (shoko-team-lead[bot]), from gh api users/<login> --jq .id. Never the marketer's app (D27)."
  type        = list(string)
  default     = ["4686460", "362194033"]
}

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
    "attribute.actor_id"         = "assertion.actor_id"
    "attribute.job_workflow_ref" = "assertion.job_workflow_ref"
  }

  # Only the plan workflow, run for a pull request of this repository (name and numeric id,
  # as in wif.tf), started by someone who may change infra/ (var.plan_actor_ids: the actor is
  # who opened or pushed to the pull request). A pull request runs the workflow at
  # refs/pull/<n>/merge.
  attribute_condition = join(" && ", [
    "assertion.actor_id in ${jsonencode(var.plan_actor_ids)}",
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
