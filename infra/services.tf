# Cloud Run services, invoker bindings and the Scheduler tick.
# GATED: nothing here is created while var.deploy_services = false.
#
# Env var names below MUST be reconciled with packages/config (written by the
# app-code agent on another branch). Secret env vars map to the Secret Manager
# containers in secrets.tf.
#
# All three services: min instances 0, max 3, request-based billing
# (cpu_idle = true), startup CPU boost. No VPC connector, no load balancer.

variable "optional_secrets_ready" {
  description = "Optional secret ids that now have a version (voyage-api-key, resend-api-key, stripe-secret-key, stripe-webhook-secret). Cloud Run fails to deploy if it references a secret with no version."
  type        = set(string)
  default     = []
}

locals {
  registry = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"

  # Deterministic Cloud Run URLs (avoids self-references and cycles).
  run_url = { for s in ["web", "mcp", "worker"] : s => "https://${s}-${var.project_number}.${var.region}.run.app" }

  plain_env = {
    EMBEDDING_PROVIDER = var.embedding_provider
    TURBOPUFFER_REGION = var.turbopuffer_region
    WEB_PUBLIC_URL     = var.web_public_url != "" ? var.web_public_url : local.run_url["web"]
    MCP_PUBLIC_URL     = var.mcp_public_url != "" ? var.mcp_public_url : local.run_url["mcp"]
    WORKER_URL         = local.run_url["worker"]
    GCP_PROJECT_ID     = var.project_id
    TASKS_QUEUE        = google_cloud_tasks_queue.sync.name
    TASKS_LOCATION     = var.region
    TASKS_INVOKER_SA   = local.sa_email["tasks-invoker"]
  }

  # ENV_VAR_NAME => secret id
  secret_env = {
    web = {
      DATABASE_URL          = "database-url"
      BETTER_AUTH_SECRET    = "better-auth-secret"
      TOKEN_ENCRYPTION_KEY  = "token-encryption-key"
      RESEND_API_KEY        = "resend-api-key"
      STRIPE_SECRET_KEY     = "stripe-secret-key"
      STRIPE_WEBHOOK_SECRET = "stripe-webhook-secret"
      WORKER_SHARED_SECRET  = "worker-shared-secret"
    }
    mcp = {
      DATABASE_URL        = "database-url"
      BETTER_AUTH_SECRET  = "better-auth-secret"
      TURBOPUFFER_API_KEY = "turbopuffer-api-key"
      VOYAGE_API_KEY      = "voyage-api-key"
    }
    worker = {
      DATABASE_URL         = "database-url"
      TOKEN_ENCRYPTION_KEY = "token-encryption-key"
      TURBOPUFFER_API_KEY  = "turbopuffer-api-key"
      VOYAGE_API_KEY       = "voyage-api-key"
      STRIPE_SECRET_KEY    = "stripe-secret-key"
      WORKER_SHARED_SECRET = "worker-shared-secret"
    }
  }

  optional_secret_ids = ["voyage-api-key", "resend-api-key", "stripe-secret-key", "stripe-webhook-secret"]

  services = var.deploy_services ? {
    web    = { tag = var.web_image_tag, memory = "512Mi", timeout = "60s", concurrency = 80 }
    mcp    = { tag = var.mcp_image_tag, memory = "256Mi", timeout = "60s", concurrency = 80 }
    worker = { tag = var.worker_image_tag, memory = "512Mi", timeout = "1200s", concurrency = 4 }
  } : {}
}

resource "google_cloud_run_v2_service" "svc" {
  for_each            = local.services
  name                = each.key
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account                  = local.sa_email[each.key]
    timeout                          = each.value.timeout
    max_instance_request_concurrency = each.value.concurrency

    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }

    containers {
      image = "${local.registry}/${each.key}:${each.value.tag}"

      resources {
        limits = {
          cpu    = "1"
          memory = each.value.memory
        }
        cpu_idle          = true # request-based billing
        startup_cpu_boost = true
      }

      dynamic "env" {
        for_each = local.plain_env
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = {
          for name, secret in local.secret_env[each.key] : name => secret
          if !contains(local.optional_secret_ids, secret) || contains(var.optional_secrets_ready, secret)
        }
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  depends_on = [
    google_project_service.api,
    google_secret_manager_secret_iam_member.accessor,
  ]
}

# web and mcp are public.
resource "google_cloud_run_v2_service_iam_member" "public" {
  for_each = { for k, v in local.services : k => v if k != "worker" }
  name     = google_cloud_run_v2_service.svc[each.key].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# worker is private: only tasks-invoker (Cloud Tasks and Scheduler OIDC).
resource "google_cloud_run_v2_service_iam_member" "worker_invoker" {
  count    = var.deploy_services ? 1 : 0
  name     = google_cloud_run_v2_service.svc["worker"].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:${local.sa_email["tasks-invoker"]}"
}

# The single tick that enqueues libraries that are due.
resource "google_cloud_scheduler_job" "tick" {
  count     = var.deploy_services ? 1 : 0
  name      = "worker-tick"
  region    = var.region
  schedule  = "*/5 * * * *"
  time_zone = "Etc/UTC"

  retry_config {
    retry_count = 1
  }

  http_target {
    http_method = "POST"
    uri         = "${local.run_url["worker"]}${var.worker_tick_path}"

    oidc_token {
      service_account_email = local.sa_email["tasks-invoker"]
      audience              = local.run_url["worker"]
    }
  }

  depends_on = [google_project_service.api]
}
