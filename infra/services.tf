# Cloud Run services, invoker bindings and the Scheduler tick.
# Gated by var.deploy_services (default true since the first deploy on 2026-11-22;
# setting it to false DESTROYS the services).
#
# Env var names match packages/config/src/index.ts, which declares every variable each
# service reads (SERVICE_ENV) and ignores the rest once the image sets SHOKO_SERVICE. Each
# service mounts only its own (kb/infra.md "Secrets"):
#   web    BETTER_AUTH_SECRET, API_KEY_PEPPER (creates shk_ keys), TOKEN_ENCRYPTION_KEY
#          (encrypts pasted source tokens), RESEND_API_KEY (required: web refuses to start
#          in production without email), Stripe secret and webhook secret (checkout,
#          portal, webhooks; optional), GITHUB_APP_CLIENT_SECRET and
#          GITHUB_APP_WEBHOOK_SECRET (D24: the user authorization and webhooks of the
#          GitHub App; optional), GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (issue #62:
#          sign-in with Google; optional, both or neither), LINEAR_OAUTH_CLIENT_SECRET and
#          LINEAR_WEBHOOK_SIGNING_SECRET (issue #35; optional). Never the GitHub App's
#          private key. Records the embedding model, never calls it.
#   mcp    API_KEY_PEPPER (checks shk_ keys), TURBOPUFFER_API_KEY, VOYAGE_API_KEY (queries).
#   worker TOKEN_ENCRYPTION_KEY (decrypts), TURBOPUFFER_API_KEY, VOYAGE_API_KEY,
#          GITHUB_APP_PRIVATE_KEY (D24: mints installation tokens; optional),
#          LINEAR_OAUTH_CLIENT_SECRET (issue #35: refresh and revocation; optional),
#          STRIPE_SECRET_KEY (daily usage to the meter; optional), RESEND_API_KEY (issue
#          #277: the spending-limit email to owners; mounted only when
#          var.worker_budget_email is true).
#
# All three services: min instances 0, max 3, request-based billing
# (cpu_idle = true), startup CPU boost. No VPC connector, no load balancer.

# D31, issue #259: PostHog's project token for the EU Cloud project that counts visits.
# Declared here, next to the one place it is mounted. Public by PostHog's design (every
# browser sends it), so a plain variable rather than a secret. Empty: web gets no
# POSTHOG_PROJECT_KEY, loads no analytics code and sends nothing. It stays empty until
# PostHog may be named as a subprocessor (issue #262).
variable "posthog_project_key" {
  description = "POSTHOG_PROJECT_KEY on web (D31): the PostHog EU project token, phc_... Empty keeps analytics off."
  type        = string
  default     = ""
}

# Issue #277: the worker emails each owner of a paid organization once per billing period
# when the projected bill reaches the spending limit. It needs resend-api-key, which only
# web reads today; mounting it on the worker gives worker-runtime secretAccessor on it
# (secrets.tf), and the Deploy workflow cannot change IAM. It shipped off; `release`
# applied that one binding (targeted, with -var worker_budget_email=true and the image tags
# then running) before this default became true. Off: the worker has no key and sends no
# email (it logs that once).
# Deploy's targeted applies take the binding along (the services and the migrate job
# depend on every accessor), so a merge that changes this default deploys only once the
# binding already matches it. Switching it off: `release` first applies the change by hand
# (-target the worker service and the migrate job, -var worker_budget_email=false, the
# image tags running), which drops the mount and the binding; then the PR merges.
variable "worker_budget_email" {
  description = "Mount resend-api-key on the worker for the spending-limit email (issue #277). The worker's secretAccessor binding on resend-api-key must exist while it is true."
  type        = bool
  default     = true
}

locals {
  registry = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"

  # Deterministic Cloud Run URLs (avoids self-references and cycles).
  run_url = { for s in ["web", "mcp", "worker"] : s => "https://${s}-${var.project_number}.${var.region}.run.app" }

  # The public URLs the apps advertise. They define the OAuth issuer (web) and the
  # protected resource / token audience (<mcp>/mcp). Changing them is a breaking
  # change for connected clients: see kb/infra.md "Switch to the custom domain".
  web_public_url = var.web_public_url != "" ? var.web_public_url : local.run_url["web"]
  mcp_public_url = var.mcp_public_url != "" ? var.mcp_public_url : local.run_url["mcp"]

  # web and mcp advertise both URLs (issuer, resource). The worker reads only the web URL,
  # for the link in the spending-limit email (issue #277).
  public_urls = {
    WEB_PUBLIC_URL = local.web_public_url
    MCP_PUBLIC_URL = local.mcp_public_url
  }

  # mcp and the worker address turbopuffer; lib_ is production's namespace prefix (I5) and
  # must never change while namespaces exist (they would be orphaned).
  turbopuffer_env = {
    TURBOPUFFER_REGION           = var.turbopuffer_region
    TURBOPUFFER_NAMESPACE_PREFIX = var.turbopuffer_namespace_prefix
  }

  # Billing settings that are not secrets (D18). Set once `pnpm stripe:setup` has created
  # the price and portal configuration; empty values are left out.
  stripe_env = {
    for k, v in {
      STRIPE_PRICE_ID                = var.stripe_price_id
      STRIPE_PORTAL_CONFIGURATION_ID = var.stripe_portal_configuration_id
      STRIPE_AUTOMATIC_TAX           = var.stripe_automatic_tax ? "true" : ""
    } : k => v if v != ""
  }

  # D24: the GitHub App's public settings. web runs the install and user authorization
  # (slug, client id); the worker signs app JWTs (client id as issuer, app id checked).
  # Empty values are left out.
  github_app_web_env = {
    for k, v in {
      GITHUB_APP_SLUG      = var.github_app_slug
      GITHUB_APP_CLIENT_ID = var.github_app_client_id
    } : k => v if v != ""
  }
  github_app_worker_env = {
    for k, v in {
      GITHUB_APP_ID        = var.github_app_id
      GITHUB_APP_CLIENT_ID = var.github_app_client_id
    } : k => v if v != ""
  }

  # Issue #35: Linear's client id goes with its secret: only once linear-oauth-client-secret
  # is ready (the apps refuse one without the other). Web exchanges codes, the worker
  # refreshes and revokes. Until then Linear is switched off: no tile, no flow.
  linear_env = {
    for k, v in {
      LINEAR_OAUTH_CLIENT_ID = var.linear_oauth_client_id
    } : k => v if v != "" && contains(var.optional_secrets_ready, "linear-oauth-client-secret")
  }

  # D31: analytics on web only once a project token is set; empty leaves the variable out.
  analytics_env = {
    for k, v in {
      POSTHOG_PROJECT_KEY = var.posthog_project_key
    } : k => v if v != ""
  }

  # Client-side Voyage limits while the account is capped (no payment method). Only the
  # worker reads them (document embeddings); mcp embeds one short query per semantic
  # search and does not pace itself. null removes the variable (kb/owner-actions.md).
  voyage_limits = {
    for k, v in {
      VOYAGE_REQUESTS_PER_MINUTE = var.voyage_requests_per_minute
      VOYAGE_TOKENS_PER_MINUTE   = var.voyage_tokens_per_minute
    } : k => tostring(v) if v != null
  }

  # Cloud Tasks: web enqueues syncs and deletions, the worker continuations and the
  # tick's re-sent deletions.
  tasks_env = {
    WORKER_URL       = local.run_url["worker"]
    GCP_PROJECT_ID   = var.project_id
    TASKS_QUEUE      = google_cloud_tasks_queue.sync.name
    TASKS_QUEUE_FREE = google_cloud_tasks_queue.sync_free.name
    TASKS_LOCATION   = var.region
    TASKS_INVOKER_SA = local.sa_email["tasks-invoker"]
  }

  plain_env = {
    web = merge(local.public_urls, local.tasks_env, local.stripe_env, local.github_app_web_env, local.analytics_env, local.linear_env, {
      EMBEDDING_PROVIDER = var.embedding_provider
      EMAIL_FROM         = var.email_from
      # L6: Cloud Run is reached directly, so Google's own entry in X-Forwarded-For is
      # the client address.
      TRUSTED_PROXY_HOPS = tostring(var.trusted_proxy_hops)
    })
    mcp = merge(local.public_urls, local.turbopuffer_env, {
      EMBEDDING_PROVIDER = var.embedding_provider
    })
    worker = merge(local.tasks_env, local.turbopuffer_env, local.voyage_limits, local.github_app_worker_env, local.linear_env, {
      EMBEDDING_PROVIDER     = var.embedding_provider
      FREE_DAILY_EMBED_BYTES = tostring(var.free_daily_embed_bytes)
      WEB_PUBLIC_URL         = local.web_public_url
      EMAIL_FROM             = var.email_from
    })
  }

  # ENV_VAR_NAME => secret id, per service. secrets.tf derives the secret readers
  # from this map, so access and env stay in step.
  secret_env = {
    web = {
      DATABASE_URL              = "database-url"
      BETTER_AUTH_SECRET        = "better-auth-secret"
      API_KEY_PEPPER            = "api-key-pepper"
      TOKEN_ENCRYPTION_KEY      = "token-encryption-key"
      RESEND_API_KEY            = "resend-api-key"
      STRIPE_SECRET_KEY         = "stripe-secret-key"
      STRIPE_WEBHOOK_SECRET     = "stripe-webhook-secret"
      GITHUB_APP_CLIENT_SECRET  = "github-app-client-secret"
      GITHUB_APP_WEBHOOK_SECRET = "github-app-webhook-secret"
      GOOGLE_CLIENT_ID          = "google-client-id"
      GOOGLE_CLIENT_SECRET      = "google-client-secret"
      # Issue #35: Linear's client secret (code exchange) and webhook signing secret.
      LINEAR_OAUTH_CLIENT_SECRET    = "linear-oauth-client-secret"
      LINEAR_WEBHOOK_SIGNING_SECRET = "linear-webhook-signing-secret"
    }
    mcp = {
      DATABASE_URL        = "database-url"
      API_KEY_PEPPER      = "api-key-pepper"
      TURBOPUFFER_API_KEY = "turbopuffer-api-key"
      VOYAGE_API_KEY      = "voyage-api-key"
    }
    worker = {
      DATABASE_URL           = "database-url"
      TOKEN_ENCRYPTION_KEY   = "token-encryption-key"
      TURBOPUFFER_API_KEY    = "turbopuffer-api-key"
      VOYAGE_API_KEY         = "voyage-api-key"
      STRIPE_SECRET_KEY      = "stripe-secret-key"
      GITHUB_APP_PRIVATE_KEY = "github-app-private-key"
      RESEND_API_KEY         = "resend-api-key"
      # Issue #35: refresh and revocation at Linear.
      LINEAR_OAUTH_CLIENT_SECRET = "linear-oauth-client-secret"
    }
  }

  # Secrets the apps treat as optional. They are only mounted once listed in
  # var.optional_secrets_ready (Cloud Run refuses a reference to a secret with no
  # enabled version). resend-api-key is not optional: web needs email in production.
  optional_secret_ids = [
    "turbopuffer-api-key",
    "voyage-api-key",
    "stripe-secret-key",
    "stripe-webhook-secret",
    "github-app-private-key",
    "github-app-client-secret",
    "github-app-webhook-secret",
    # Mounted together: web refuses to start with one of them (packages/config).
    "google-client-id",
    "google-client-secret",
    # Issue #35: Linear. The client secret switches it on (with the client id, linear_env).
    "linear-oauth-client-secret",
    "linear-webhook-signing-secret",
  ]

  # What each service really mounts: optional secrets only once they have a version, and the
  # worker's Resend key only once var.worker_budget_email is on (issue #277).
  # secrets.tf grants secretAccessor from this map, so readers match mounts exactly.
  mounted_secret_env = {
    for svc, env in local.secret_env : svc => {
      for name, secret in env : name => secret
      if(
        (!contains(local.optional_secret_ids, secret) || contains(var.optional_secrets_ready, secret))
        && !(svc == "worker" && name == "RESEND_API_KEY" && !var.worker_budget_email)
      )
    }
  }

  services = var.deploy_services ? {
    web = { tag = var.web_image_tag, memory = "512Mi", timeout = "60s", concurrency = 80, ingress = "INGRESS_TRAFFIC_ALL" }
    mcp = { tag = var.mcp_image_tag, memory = "256Mi", timeout = "60s", concurrency = 80, ingress = "INGRESS_TRAFFIC_ALL" }
    # Internal (second security review, I-4): only Cloud Tasks and Cloud Scheduler call the
    # worker, from this project, on its run.app URL, which internal ingress admits
    # (docs.cloud.google.com/run/docs/securing/ingress). The internet gets 404 instead of
    # reaching Google's IAM check.
    worker = { tag = var.worker_image_tag, memory = "512Mi", timeout = "1200s", concurrency = 4, ingress = "INGRESS_TRAFFIC_INTERNAL_ONLY" }
  } : {}
}

resource "google_cloud_run_v2_service" "svc" {
  for_each            = local.services
  name                = each.key
  location            = var.region
  ingress             = each.value.ingress
  deletion_protection = false

  template {
    service_account = local.sa_email[each.key]
    timeout         = each.value.timeout
    # Bumping var.secret_generation rolls new revisions, which read the
    # secrets' latest versions at start (kb/infra.md "Rotate a secret").
    # shoko-image-tag: the tag each revision was made from. A revision records its image only
    # as a digest, so infra/ci-apply.sh reads this label to know what the serving one runs.
    labels = {
      "secret-generation" = tostring(var.secret_generation)
      "shoko-image-tag"   = each.value.tag
    }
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
        for_each = local.plain_env[each.key]
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = local.mounted_secret_env[each.key]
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

  # All traffic to the latest ready revision, on every apply. Without this block the provider
  # keeps whatever split Cloud Run has (traffic is computed), so a rollback that pinned an older
  # revision (`gcloud run services update-traffic --to-revisions`) would survive every later
  # deploy while the new revisions took no traffic (PR #433, reviewer M2). A merge that ships
  # is the deploy decision, so it also ends such a rollback; a rollback that must hold is a
  # revert pull request (kb/infra.md, "Roll back").
  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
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
    # Cloud Run checks that the applier can read the image (infra/apply.tf).
    google_artifact_registry_repository_iam_member.applier_image_read,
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

# The single tick that enqueues libraries that are due (D14), resumes lost runs and
# re-sends refused deletions (var.worker_tick_paused stops it).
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
