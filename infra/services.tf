# Cloud Run services, invoker bindings and the Scheduler tick.
# Gated by var.deploy_services (default true since the first deploy on 2026-11-22;
# setting it to false DESTROYS the services).
#
# Env var names match packages/config/src/index.ts. Every service parses the SAME
# schema (getConfig), so a service must receive everything that schema requires in
# production, even values it never uses:
#   - BETTER_AUTH_SECRET is required by the schema       -> web, mcp, worker
#   - NODE_ENV=production requires TOKEN_ENCRYPTION_KEY  -> web, mcp, worker
#   - EMBEDDING_PROVIDER=voyage requires VOYAGE_API_KEY  -> web, mcp, worker
# (kb/infra.md "Config reconciliation" lists which of these each service really uses.)
#
# All three services: min instances 0, max 3, request-based billing
# (cpu_idle = true), startup CPU boost. No VPC connector, no load balancer.

locals {
  registry = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"

  # Deterministic Cloud Run URLs (avoids self-references and cycles).
  run_url = { for s in ["web", "mcp", "worker"] : s => "https://${s}-${var.project_number}.${var.region}.run.app" }

  # The public URLs the apps advertise. They define the OAuth issuer (web) and the
  # protected resource / token audience (<mcp>/mcp). Changing them is a breaking
  # change for connected clients: see kb/infra.md "Switch to the custom domain".
  web_public_url = var.web_public_url != "" ? var.web_public_url : local.run_url["web"]
  mcp_public_url = var.mcp_public_url != "" ? var.mcp_public_url : local.run_url["mcp"]

  plain_env = {
    EMBEDDING_PROVIDER = var.embedding_provider
    TURBOPUFFER_REGION = var.turbopuffer_region
    WEB_PUBLIC_URL     = local.web_public_url
    MCP_PUBLIC_URL     = local.mcp_public_url
    WORKER_URL         = local.run_url["worker"]
    GCP_PROJECT_ID     = var.project_id
    TASKS_QUEUE        = google_cloud_tasks_queue.sync.name
    TASKS_LOCATION     = var.region
    TASKS_INVOKER_SA   = local.sa_email["tasks-invoker"]
    EMAIL_FROM         = var.email_from
  }

  # ENV_VAR_NAME => secret id, per service. secrets.tf derives the secret readers
  # from this map, so access and env stay in step.
  secret_env = {
    web = {
      DATABASE_URL          = "database-url"
      BETTER_AUTH_SECRET    = "better-auth-secret"
      API_KEY_PEPPER        = "api-key-pepper"
      TOKEN_ENCRYPTION_KEY  = "token-encryption-key"
      VOYAGE_API_KEY        = "voyage-api-key"
      RESEND_API_KEY        = "resend-api-key"
      STRIPE_SECRET_KEY     = "stripe-secret-key"
      STRIPE_WEBHOOK_SECRET = "stripe-webhook-secret"
    }
    mcp = {
      DATABASE_URL         = "database-url"
      BETTER_AUTH_SECRET   = "better-auth-secret"
      API_KEY_PEPPER       = "api-key-pepper"
      TOKEN_ENCRYPTION_KEY = "token-encryption-key"
      TURBOPUFFER_API_KEY  = "turbopuffer-api-key"
      VOYAGE_API_KEY       = "voyage-api-key"
    }
    worker = {
      DATABASE_URL         = "database-url"
      BETTER_AUTH_SECRET   = "better-auth-secret"
      TOKEN_ENCRYPTION_KEY = "token-encryption-key"
      TURBOPUFFER_API_KEY  = "turbopuffer-api-key"
      VOYAGE_API_KEY       = "voyage-api-key"
      STRIPE_SECRET_KEY    = "stripe-secret-key"
    }
  }

  # Secrets the apps treat as optional. They are only mounted once listed in
  # var.optional_secrets_ready (Cloud Run refuses a reference to a secret with no
  # enabled version).
  optional_secret_ids = [
    "turbopuffer-api-key",
    "voyage-api-key",
    "resend-api-key",
    "stripe-secret-key",
    "stripe-webhook-secret",
  ]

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
    service_account = local.sa_email[each.key]
    timeout         = each.value.timeout
    # Bumping var.secret_generation rolls new revisions, which read the
    # secrets' latest versions at start (kb/infra.md "Rotate a secret").
    labels                           = { "secret-generation" = tostring(var.secret_generation) }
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

  lifecycle {
    # The API fills in a service-level scaling block (min 0, manual 0) that would
    # otherwise show as drift on every plan. Instance limits live in
    # template.scaling, which stays managed.
    ignore_changes = [scaling]

    precondition {
      condition     = each.value.tag != ""
      error_message = "No image tag for ${each.key}. Deploy with infra/deploy.sh <git-ref>, or pass -var ${each.key}_image_tag=<tag> (see kb/infra.md)."
    }
    precondition {
      condition     = var.embedding_provider != "voyage" || contains(var.optional_secrets_ready, "voyage-api-key")
      error_message = "embedding_provider=voyage needs voyage-api-key in optional_secrets_ready (the app refuses to start without the key)."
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

# The single tick that enqueues libraries that are due (D14). Created paused while
# the worker has no tick endpoint (var.worker_tick_paused).
resource "google_cloud_scheduler_job" "tick" {
  count     = var.deploy_services ? 1 : 0
  name      = "worker-tick"
  region    = var.region
  schedule  = "*/5 * * * *"
  time_zone = "Etc/UTC"
  paused    = var.worker_tick_paused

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
