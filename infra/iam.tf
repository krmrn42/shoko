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

# Cloud Tasks enqueuers on both queues: web ("sync now", deletions) and worker
# (continuation slices, the tick's scheduled syncs and re-sent deletions).
locals {
  enqueuers = {
    for pair in setproduct(["sync-jobs", "sync-jobs-free"], ["web", "worker"]) :
    "${pair[0]}/${pair[1]}" => { queue = pair[0], account = pair[1] }
  }
  queue_names = {
    "sync-jobs"      = google_cloud_tasks_queue.sync.name
    "sync-jobs-free" = google_cloud_tasks_queue.sync_free.name
  }
}

resource "google_cloud_tasks_queue_iam_member" "enqueuer" {
  for_each = local.enqueuers
  name     = local.queue_names[each.value.queue]
  location = var.region
  role     = "roles/cloudtasks.enqueuer"
  member   = "serviceAccount:${local.sa_email[each.value.account]}"
}

# Enqueuers attach OIDC tokens for tasks-invoker, so they must act as it.
resource "google_service_account_iam_member" "act_as_tasks_invoker" {
  for_each           = toset(["web", "worker"])
  service_account_id = google_service_account.sa["tasks-invoker"].name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${local.sa_email[each.value]}"
}

# Vertex AI (the fallback embedder, D13) is not used: production embeds with Voyage
# (var.embedding_provider). The roles/aiplatform.user bindings for mcp and worker were
# removed (second security review, I-4). Switching EMBEDDING_PROVIDER to vertex needs them
# back, for mcp (query vectors) and worker (document vectors); see kb/infra.md.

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

# Read only. The Deploy workflow's build job reads the public URLs with `terraform console`
# (infra/ci-apply.sh tags), which reads the state and takes no lock. The deployer applies
# nothing: every apply is terraform-applier's (apply.tf). It may not write the state, because
# its token is reachable from the image builds, which run files outside .github/CODEOWNERS
# (.dockerignore, apps/*/Dockerfile*), and a full apply destroys whatever the state lists that
# the configuration lacks (PR #340, reviewer M1; #326 part 2, way 1).
resource "google_storage_bucket_iam_member" "deployer_state" {
  bucket = "stillshoko-tfstate"
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${local.sa_email["deployer"]}"
}

# The enqueuer bindings were keyed by account before the free queue existed.
moved {
  from = google_cloud_tasks_queue_iam_member.enqueuer["web"]
  to   = google_cloud_tasks_queue_iam_member.enqueuer["sync-jobs/web"]
}

moved {
  from = google_cloud_tasks_queue_iam_member.enqueuer["worker"]
  to   = google_cloud_tasks_queue_iam_member.enqueuer["sync-jobs/worker"]
}

# The Deploy workflow ends with the MCP half of the production smoke test
# (scripts/smoke-prod.sh), which reads the standing smoke-test agent's key. That key opens
# one free-plan organization holding a public README, nothing of a customer. The deployer
# reads no other secret: not the smoke account's password, not any service's.
resource "google_secret_manager_secret_iam_member" "deployer_reads_smoke_key" {
  secret_id = google_secret_manager_secret.s["smoke-test-agent-key"].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${local.sa_email["deployer"]}"
}
