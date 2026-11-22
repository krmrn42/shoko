locals {
  runtime_accounts = ["web", "mcp", "worker"]
  sa_email         = { for k, v in google_service_account.sa : k => v.email }
}

resource "google_service_account" "sa" {
  for_each     = toset(["web", "mcp", "worker", "tasks-invoker", "deployer"])
  account_id   = contains(local.runtime_accounts, each.value) ? "${each.value}-runtime" : each.value # min 6 chars
  display_name = "Shoko ${each.value}"

  depends_on = [google_project_service.api]
}

# Cloud Tasks enqueuers: web ("sync now") and worker (continuation slices).
resource "google_cloud_tasks_queue_iam_member" "enqueuer" {
  for_each = toset(["web", "worker"])
  name     = google_cloud_tasks_queue.sync.name
  location = var.region
  role     = "roles/cloudtasks.enqueuer"
  member   = "serviceAccount:${local.sa_email[each.value]}"
}

# Enqueuers attach OIDC tokens for tasks-invoker, so they must act as it.
resource "google_service_account_iam_member" "act_as_tasks_invoker" {
  for_each           = toset(["web", "worker"])
  service_account_id = google_service_account.sa["tasks-invoker"].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${local.sa_email[each.value]}"
}

# Vertex AI (fallback embeddings): mcp embeds queries, worker embeds chunks.
resource "google_project_iam_member" "vertex_user" {
  for_each = toset(["mcp", "worker"])
  project  = var.project_id
  role     = "roles/aiplatform.user"
  member   = "serviceAccount:${local.sa_email[each.value]}"
}

# ---- deployer (GitHub Actions) ----

resource "google_artifact_registry_repository_iam_member" "deployer_writer" {
  repository = google_artifact_registry_repository.images.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${local.sa_email["deployer"]}"
}

# Deploy revisions. Project-level because the services do not exist until
# deploy_services = true. It grants no secret, IAM-policy or billing access.
resource "google_project_iam_member" "deployer_run_developer" {
  project = var.project_id
  role    = "roles/run.developer"
  member  = "serviceAccount:${local.sa_email["deployer"]}"
}

resource "google_service_account_iam_member" "deployer_acts_as_runtime" {
  for_each           = toset(local.runtime_accounts)
  service_account_id = google_service_account.sa[each.value].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${local.sa_email["deployer"]}"
}

# The provider bills API calls to the project (user_project_override in
# versions.tf), which needs serviceusage.services.use.
resource "google_project_iam_member" "deployer_service_usage" {
  project = var.project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = "serviceAccount:${local.sa_email["deployer"]}"
}

# The workflow runs a targeted `terraform apply` for image tags. It needs the
# state bucket (state and lock objects) and nothing else.
resource "google_storage_bucket_iam_member" "deployer_state" {
  bucket = "stillshoko-tfstate"
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${local.sa_email["deployer"]}"
}
