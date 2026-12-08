# The identity that applies (defined by #330, used since #326 part 2). A merge to main runs a
# full `terraform apply` of infra/ as `terraform-applier` (infra/ci-apply.sh), in the job of the
# reusable workflow `.github/workflows/terraform-apply.yml` that `deploy.yml` calls on
# refs/heads/main in the `production` environment, and from nowhere else.
#
# It exists before part 2 because an identity cannot create itself: release creates it, and
# the planner (plan.tf), in one bootstrap from the head merge-gate judged (the owner's
# decision of 2026-12-07 on #330). From then on infra/ is applied only by Actions.
#
# Its roles are what a full apply of infra/ needs to create, change and delete every resource
# here, and no more:
# - no secret value: secret containers and who reads them, never a version;
# - no log entry, and no log sink (a sink would copy entries out);
# - no object data but the state bucket's, no queued task;
# - no image upload, and image download on the `shoko` repository only (applier_image_read
#   below: Cloud Run refuses to create or change a service or job whose image its caller
#   cannot read);
# - no billing-account IAM: a change to google_billing_account_iam_member stays the billing
#   administrator's (the owner's) step.
# It can change any IAM in the project, so it can grant itself more. That is inherent in a
# full apply from CD (#326, triage). Who can get its token is limited: only a job defined in
# terraform-apply.yml (the provider below), a file under .github/, which merges only with
# the owner's approval (.github/CODEOWNERS). A job of deploy.yml itself, which builds images
# from paths outside CODEOWNERS, cannot (PR #340, merge-gate F2).
# What it acts on is limited the same way (PR #340, reviewer M1; closed by #326 part 2, way 1).
# A full apply follows the state, and destroys any entry the configuration lacks, so the state
# and its lock are writable only by this account (applier_state below) and the owner's own
# login: the deployer, whose token the image builds can reach, only reads them (iam.tf,
# deployer_state), and the planner only reads them (plan.tf). The apply job restores no cache,
# downloads no artifact, reads no repository variable and takes no value from another job
# (terraform-apply.yml).
#
# Nothing here touches the deployer (iam.tf, wif.tf) or the planner (plan.tf). The applier has
# a pool of its own, so no token it accepts can match either one's binding.

resource "google_service_account" "applier" {
  account_id   = "terraform-applier"
  display_name = "Shoko Terraform apply (main only)"

  depends_on = [google_project_service.api]
}

locals {
  applier_email = google_service_account.applier.email

  # Exact permissions where the predefined admin role reads data, copies it out, or does more
  # than Terraform asks; each with the resources that need it. All are supported in custom
  # roles (`gcloud iam list-testable-permissions`, 2026-12-06).
  applier_permissions = [
    "serviceusage.services.enable",         # google_project_service (disable_on_destroy = false: no disable)
    "serviceusage.services.get",            # google_project_service
    "serviceusage.services.list",           # google_project_service
    "serviceusage.services.use",            # user_project_override (versions.tf): API calls billed to the project
    "artifactregistry.repositories.create", # google_artifact_registry_repository
    "artifactregistry.repositories.get",
    "artifactregistry.repositories.update",
    "artifactregistry.repositories.delete",
    "artifactregistry.repositories.getIamPolicy", # google_artifact_registry_repository_iam_member
    "artifactregistry.repositories.setIamPolicy",
    "secretmanager.secrets.create", # google_secret_manager_secret: the container, never a version
    "secretmanager.secrets.get",
    "secretmanager.secrets.update",
    "secretmanager.secrets.delete",
    "secretmanager.secrets.getIamPolicy", # google_secret_manager_secret_iam_member
    "secretmanager.secrets.setIamPolicy",
    "cloudscheduler.jobs.create", # google_cloud_scheduler_job
    "cloudscheduler.jobs.get",
    "cloudscheduler.jobs.fullView", # the job as configured (its HTTP target), not a redacted view
    "cloudscheduler.jobs.update",
    "cloudscheduler.jobs.delete",
    "cloudscheduler.jobs.pause",  # paused = var.worker_tick_paused
    "cloudscheduler.jobs.enable", # and back
    "logging.exclusions.create",  # google_logging_project_exclusion
    "logging.exclusions.get",
    "logging.exclusions.update",
    "logging.exclusions.delete",
  ]
  # Only the resource types named above: a permission on any other needs this list changed.
  applier_services = "^(serviceusage\\.services|artifactregistry\\.repositories|secretmanager\\.secrets|cloudscheduler\\.jobs|logging\\.exclusions)\\."
  # Never data, a copy of it, or a way to act on it: secret versions, objects, image contents,
  # log entries and sinks, queued tasks, running a job now, purging a queue. Image download is
  # granted apart, on one repository (applier_image_read below), never in a project role.
  applier_data = "^(secretmanager\\.versions|storage\\.objects|artifactregistry\\.(repositories\\.(downloadArtifacts|uploadArtifacts|deleteArtifacts|exportArtifacts|readViaVirtualRepository)|files|versions|tags|packages|dockerimages)|logging\\.(logEntries|privateLogEntries|views|buckets|links|sinks)|cloudtasks\\.(tasks|queues\\.purge)|cloudscheduler\\.jobs\\.run|iam\\.serviceAccountKeys|cloudbuild\\.)"

  # The state bucket: the state and its lock (objects), and google_storage_bucket_iam_member
  # (the bucket's IAM). Granted on that bucket only.
  applier_state_permissions = [
    "storage.objects.get",    # read the state and the lock
    "storage.objects.list",   # the backend lists workspaces
    "storage.objects.create", # write the state; take the lock
    "storage.objects.delete", # overwrite the state; release the lock
    "storage.buckets.get",    # google_storage_bucket_iam_member
    "storage.buckets.getIamPolicy",
    "storage.buckets.setIamPolicy",
  ]

  # Image read, on the `shoko` repository only (issue #448). Cloud Run checks that whoever
  # creates or changes a service or job can read its image, on every update, a label alone
  # included: "Artifact Registry Reader (roles/artifactregistry.reader) on the Artifact
  # Registry repository of the deployed container image"
  # (https://docs.cloud.google.com/run/docs/deploying, "Required roles", read 2026-12-07).
  # Without it the first full apply was refused with a 403 on this permission for the migrate
  # job and the three services (Deploy run 47912134947). Step 1 moves the migrate job to the
  # new worker image and step 3 every service to its new image, so every Deploy needs it.
  # The Reader role also lists, exports and reads files and versions (local.applier_data); this
  # custom role holds only the one permission the 403 named. It adds no reach: the applier can
  # already set this repository's IAM (artifactregistry.repositories.setIamPolicy above), so it
  # could grant itself this, and the images are built by the Deploy run from the same commit
  # its job checks out.
  applier_image_read_permissions = [
    "artifactregistry.repositories.downloadArtifacts",
  ]

  # The only predefined roles the applier may hold, each read with `gcloud iam roles describe`
  # on 2026-12-06. Each manages one kind of resource in infra/ and reads no data.
  applier_project_roles = {
    # google_cloud_run_v2_service, google_cloud_run_v2_job, their IAM members, and
    # google_cloud_run_domain_mapping. run.developer (the deployer's) has no setIamPolicy.
    run = "roles/run.admin"
    # google_service_account and google_service_account_iam_member. No key permission.
    service_accounts = "roles/iam.serviceAccountAdmin"
    # google_project_iam_member.
    project_iam = "roles/resourcemanager.projectIamAdmin"
    # google_project_iam_custom_role (the planner's and the applier's own).
    roles = "roles/iam.roleAdmin"
    # google_iam_workload_identity_pool and _provider (the deployer's, the planner's, this one).
    workload_identity = "roles/iam.workloadIdentityPoolAdmin"
    # google_cloud_tasks_queue and its IAM members. Not custom: cloudtasks.queues.getIamPolicy
    # and .setIamPolicy are only TESTING in custom roles. The role also pauses, resumes and
    # purges a queue; it reads and creates no task.
    tasks = "roles/cloudtasks.queueAdmin"
    # iam.serviceAccounts.actAs, which creating or changing anything that runs as an account
    # needs: the services and the migrate job (web, mcp, worker), the counts job
    # (counts-reader, counts.tf), the Scheduler job's token (tasks-invoker), and whatever
    # account a later file adds. On the project, not per account: a list of accounts misses
    # the next one (counts-reader was missed, merge-gate F1 on PR #340) and fails the deploy
    # that needs it, while roles/iam.serviceAccountAdmin above could grant actAs on any
    # account anyway, so a list limits nothing.
    acts_as = "roles/iam.serviceAccountUser"
  }
  applier_billing_role     = "roles/billing.costsManager"
  applier_predefined_roles = ["roles/run.admin", "roles/iam.serviceAccountAdmin", "roles/resourcemanager.projectIamAdmin", "roles/iam.roleAdmin", "roles/iam.workloadIdentityPoolAdmin", "roles/cloudtasks.queueAdmin", "roles/iam.serviceAccountUser", "roles/billing.costsManager"]
}

resource "google_project_iam_custom_role" "applier" {
  role_id     = "terraformApplier"
  title       = "Shoko Terraform apply"
  description = "Create, change and delete what infra/ manages where a predefined role would read data. No secret value, log entry, sink, image or task (infra/apply.tf)."
  permissions = local.applier_permissions

  lifecycle {
    precondition {
      condition = alltrue([
        for p in local.applier_permissions :
        can(regex(local.applier_services, p)) && !can(regex(local.applier_data, p))
      ])
      error_message = "Each permission of terraform-applier's custom role must be on a resource type in local.applier_services, and none may match local.applier_data (secret versions, objects, image contents, log entries and sinks, queued tasks, running a job, purging a queue, service account keys, builds). Issue #330."
    }
    precondition {
      condition = alltrue(concat(
        [for r in values(local.applier_project_roles) : contains(local.applier_predefined_roles, r)],
        [contains(local.applier_predefined_roles, local.applier_billing_role)],
        # Predefined: no custom role (the image role among them, #448) passes as one.
        [for r in local.applier_predefined_roles : startswith(r, "roles/")],
      ))
      error_message = "terraform-applier may hold only the predefined roles in local.applier_predefined_roles, each named roles/... Issue #330."
    }
  }
}

resource "google_project_iam_custom_role" "applier_state" {
  role_id     = "terraformApplierState"
  title       = "Shoko Terraform apply: state bucket"
  description = "The Terraform state and lock objects, and the bucket's IAM. Granted on stillshoko-tfstate only (infra/apply.tf)."
  permissions = local.applier_state_permissions

  lifecycle {
    precondition {
      condition     = alltrue([for p in local.applier_state_permissions : can(regex("^storage\\.(objects\\.(get|list|create|delete)|buckets\\.(get|getIamPolicy|setIamPolicy))$", p))])
      error_message = "terraform-applier's state role may hold only object get, list, create and delete, and the bucket's get, getIamPolicy and setIamPolicy. Issue #330."
    }
  }
}

resource "google_project_iam_member" "applier" {
  for_each = merge({ custom = google_project_iam_custom_role.applier.id }, local.applier_project_roles)
  project  = var.project_id
  role     = each.value
  member   = "serviceAccount:${local.applier_email}"
}

resource "google_storage_bucket_iam_member" "applier_state" {
  bucket = "stillshoko-tfstate"
  role   = google_project_iam_custom_role.applier_state.id
  member = "serviceAccount:${local.applier_email}"
}

# Image read on the `shoko` repository (local.applier_image_read_permissions above), never on
# the project. Every google_cloud_run_v2_service and _job depends on the binding, so an apply
# that creates it creates it before it changes any of them. IAM still takes minutes to act
# ("typically 2 minutes, potentially 7 minutes or longer",
# https://docs.cloud.google.com/iam/docs/access-change-propagation), so infra/ci-apply.sh
# retries, for a bounded time, an apply Cloud Run refused only for this permission.
resource "google_project_iam_custom_role" "applier_image_read" {
  role_id     = "terraformApplierImageRead"
  title       = "Shoko Terraform apply: image read"
  description = "Read the images Cloud Run checks its caller can read. Granted on the shoko repository only (infra/apply.tf, issue #448)."
  permissions = local.applier_image_read_permissions

  lifecycle {
    precondition {
      condition     = length(local.applier_image_read_permissions) == 1 && contains(local.applier_image_read_permissions, "artifactregistry.repositories.downloadArtifacts")
      error_message = "terraform-applier's image role may hold only artifactregistry.repositories.downloadArtifacts, and only on the shoko repository. Issue #448."
    }
  }
}

resource "google_artifact_registry_repository_iam_member" "applier_image_read" {
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = google_project_iam_custom_role.applier_image_read.id
  member     = "serviceAccount:${local.applier_email}"
}

# google_billing_budget.monthly (budget.tf) lives on the billing account. Billing Account
# Costs Manager is the narrowest predefined role that creates, changes and deletes a budget
# (billing.budgets.*); a custom role cannot be granted on a billing account that has no
# organization. It also reads the account's spend and its IAM, and sets its usage export and
# anomaly settings. It cannot read payment details, link projects or change the account's
# IAM. Applying this needs a billing account administrator (PR #340, owner steps).
resource "google_billing_account_iam_member" "applier" {
  billing_account_id = var.billing_account
  role               = local.applier_billing_role
  member             = "serviceAccount:${local.applier_email}"
}

# ---- Workload Identity Federation: the apply job, called by Deploy on main, in production ----

resource "google_iam_workload_identity_pool" "github_apply" {
  workload_identity_pool_id = "github-apply"
  display_name              = "GitHub Actions: Terraform apply"

  depends_on = [google_project_service.api]
}

resource "google_iam_workload_identity_pool_provider" "github_apply" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_apply.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-apply"
  display_name                       = "GitHub OIDC, apply on main"

  attribute_mapping = {
    "google.subject"             = "assertion.sub"
    "attribute.repository"       = "assertion.repository"
    "attribute.repository_id"    = "assertion.repository_id"
    "attribute.ref"              = "assertion.ref"
    "attribute.environment"      = "assertion.environment"
    "attribute.workflow_ref"     = "assertion.workflow_ref"
    "attribute.job_workflow_ref" = "assertion.job_workflow_ref"
  }

  # Only a job of the reusable workflow terraform-apply.yml (job_workflow_ref), called by the
  # Deploy workflow (workflow_ref), both as they are on main, run from main, in the
  # `production` environment (whose branch policy allows main only), of this repository
  # pinned by name and numeric id (as in wif.tf). A job of deploy.yml itself has
  # job_workflow_ref deploy.yml, so its request token, which the image builds could reach,
  # cannot mint a token here. A pull request runs at refs/pull/<n>/merge and names no
  # environment, so no branch but main can get a token.
  attribute_condition = join(" && ", [
    "assertion.repository == \"${var.github_repository}\"",
    "assertion.repository_id == \"${var.github_repository_id}\"",
    "assertion.ref == \"refs/heads/main\"",
    "assertion.environment == \"production\"",
    "assertion.workflow_ref == \"${local.deploy_workflow_ref}\"",
    "assertion.job_workflow_ref == \"${local.apply_workflow_ref}\"",
  ])

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

locals {
  # A reusable workflow (on: workflow_call) whose one job runs the full apply, builds no image
  # and runs nothing outside .github/ and infra/. Renaming it means changing this condition by
  # a hand apply: the applier could not sign in to apply it.
  apply_workflow_ref = "${var.github_repository}/.github/workflows/terraform-apply.yml@refs/heads/main"
}

# The same subject as the deployer's (wif.tf, local.deploy_subject), in this pool: a job with
# environment `production`.
resource "google_service_account_iam_member" "github_impersonates_applier" {
  service_account_id = google_service_account.applier.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github_apply.name}/subject/${local.deploy_subject}"
}

# terraform-apply.yml names these two.
output "apply_wif_provider" {
  value = google_iam_workload_identity_pool_provider.github_apply.name
}

output "applier_email" {
  value = local.applier_email
}
