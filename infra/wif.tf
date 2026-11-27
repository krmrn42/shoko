resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.api]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub OIDC"

  attribute_mapping = {
    "google.subject"             = "assertion.sub"
    "attribute.repository"       = "assertion.repository"
    "attribute.repository_id"    = "assertion.repository_id"
    "attribute.repository_owner" = "assertion.repository_owner"
    "attribute.ref"              = "assertion.ref"
    "attribute.environment"      = "assertion.environment"
    "attribute.job_workflow_ref" = "assertion.job_workflow_ref"
  }

  # Only the deploy workflow, from main, in the `production` environment. The deployer
  # can roll out any image as a runtime account (which reads that account's secrets),
  # so no other branch, workflow or repository may get a token at all. The repository is
  # pinned by its numeric id as well as its name (second security review, I-4): a name can
  # be freed and taken by someone else after a rename or deletion; the id cannot.
  attribute_condition = join(" && ", [
    "assertion.repository == \"${var.github_repository}\"",
    "assertion.repository_id == \"${var.github_repository_id}\"",
    "assertion.ref == \"refs/heads/main\"",
    "assertion.environment == \"production\"",
    "assertion.job_workflow_ref == \"${local.deploy_workflow_ref}\"",
  ])

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

locals {
  deploy_workflow_ref = "${var.github_repository}/.github/workflows/deploy.yml@refs/heads/main"
  # GitHub's `sub` for a job that uses an environment. The repository has GitHub's
  # immutable subject turned on (gh api repos/<owner>/<name>/actions/oidc/customization/sub
  # shows use_immutable_subject: true), so the subject names owner and repository with
  # their numeric ids: repo:<owner>@<owner_id>/<name>@<repo_id>:environment:production.
  # A binding to the plain repo:<owner>/<name>:... form passes the provider condition but
  # fails impersonation with iam.serviceAccounts.getAccessToken denied.
  deploy_subject = format(
    "repo:%s@%s/%s@%s:environment:production",
    split("/", var.github_repository)[0], var.github_owner_id,
    split("/", var.github_repository)[1], var.github_repository_id,
  )
}

# Only that one subject (the condition above already pins workflow and branch).
resource "google_service_account_iam_member" "github_impersonates_deployer" {
  service_account_id = google_service_account.sa["deployer"].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/subject/${local.deploy_subject}"
}
