variable "project_id" {
  type    = string
  default = "stillshoko"
}

variable "project_number" {
  type    = string
  default = "671821410117"
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "billing_account" {
  type    = string
  default = "019291-2CC1C9-145786"
}

variable "github_repository" {
  description = "owner/name allowed to deploy through Workload Identity Federation."
  type        = string
  default     = "krmrn42/shoko"
}

variable "github_owner_id" {
  description = "Numeric id of the owner of github_repository (gh api users/<owner> --jq .id); part of GitHub's immutable OIDC subject."
  type        = string
  default     = "4686460"
}

variable "github_repository_id" {
  description = "Numeric id of github_repository (gh api repos/<owner>/<name> --jq .id); WIF accepts only this id."
  type        = string
  default     = "1467317431"
}

variable "budget_usd" {
  type    = number
  default = 5
}

# ---- Cloud Run (services.tf) ----

variable "deploy_services" {
  description = "Create the Cloud Run services and the Scheduler job. true since the first deploy (2026-11-22); false DESTROYS them."
  type        = bool
  default     = true
}

# Image tags are the git short SHA. No default on purpose: deploy with
# infra/deploy.sh, which passes the tag it built (a plan without tags fails fast).
variable "web_image_tag" {
  type    = string
  default = ""
}

variable "mcp_image_tag" {
  type    = string
  default = ""
}

variable "worker_image_tag" {
  type    = string
  default = ""
}

variable "migrate_image_tag" {
  description = "The worker image tag the migrate job runs. Empty = worker_image_tag. The Deploy workflow's first apply sets it to the new tag while the services keep the tags they run, so migrations run before new code serves (infra/ci-apply.sh, #326)."
  type        = string
  default     = ""
}

variable "counts_secret_ready" {
  description = "database-url-readonly has an enabled version, so the Cloud Run job counts, which reads it, may exist: Cloud Run checks a job's secrets when it creates the job (https://docs.cloud.google.com/run/docs/configuring/jobs/secrets). True since the owner added version 1 on 2026-12-09 (#486). Set it to false only to take the job away, say while the secret has no enabled version; the secret's container, the job's account and its binding exist either way (#326)."
  type        = bool
  default     = true
}

variable "web_public_url" {
  description = "Empty = the deterministic run.app URL. Since 2026-11-22 the custom domain, https://stillshoko.com (breaking change for connected clients, see kb/infra.md)."
  type        = string
  default     = "https://stillshoko.com"
}

variable "mcp_public_url" {
  description = "Empty = the deterministic run.app URL. Since 2026-11-22 the custom domain, https://mcp.stillshoko.com (changes the token audience, see kb/infra.md)."
  type        = string
  default     = "https://mcp.stillshoko.com"
}

variable "optional_secrets_ready" {
  description = "Optional secret ids that have an enabled version and are mounted. Cloud Run fails to deploy a reference to a secret with no version. Add google-client-id and google-client-secret together, once both have a version (issue #62). Adding linear-oauth-client-secret switches Linear on (issue #35); add linear-webhook-signing-secret with it."
  type        = set(string)
  default = [
    "turbopuffer-api-key",
    "voyage-api-key",
    "stripe-secret-key",
    "stripe-webhook-secret",
    "github-app-private-key",
    "github-app-client-secret",
    "github-app-webhook-secret",
    "google-client-id",
    "google-client-secret",
  ]
}

# ---- GitHub App (D24; kb/infra.md "GitHub App") ----

variable "github_app_slug" {
  description = "The GitHub App's slug (github.com/apps/<slug>). Public."
  type        = string
  default     = "stillshoko"
}

variable "github_app_id" {
  description = "The GitHub App's numeric id (GET https://api.github.com/apps/<slug>). Public."
  type        = string
  default     = "5879629"
}

variable "github_app_client_id" {
  description = "The GitHub App's client ID (Iv23...). Public: shown on the app's page and in every authorization URL."
  type        = string
  default     = "Iv23liJVPa8iMiyEF4xc"
}

# ---- Linear (issue #35; kb/dev-guide.md "Linear") ----

variable "linear_oauth_client_id" {
  description = "The client ID of Shoko's production application at Linear. Public: in every authorization URL. Mounted on web and the worker only while linear-oauth-client-secret is in optional_secrets_ready (the apps refuse one without the other)."
  type        = string
  default     = "bb0b64f0bb1450c8ec193b7483a049e2"
}

variable "embedding_provider" {
  description = "voyage, or vertex (fallback, ADC). D13."
  type        = string
  default     = "voyage"
}

variable "turbopuffer_region" {
  type    = string
  default = "gcp-us-central1"
}

variable "turbopuffer_namespace_prefix" {
  description = "Prefix of every library namespace (I5). Production is lib_; changing it orphans every existing namespace."
  type        = string
  default     = "lib_"
}

variable "trusted_proxy_hops" {
  description = "TRUSTED_PROXY_HOPS on web (L6): proxies that append to X-Forwarded-For after Google's front end. 0 while Cloud Run is reached directly; 1 behind one load balancer or Cloudflare."
  type        = number
  default     = 0
}

variable "free_daily_embed_bytes" {
  description = "FREE_DAILY_EMBED_BYTES on the worker (H2): bytes all free-plan libraries together may embed per UTC day before free syncs pause until midnight. Decimal bytes."
  type        = number
  default     = 200000000
}

variable "stripe_price_id" {
  description = "STRIPE_PRICE_ID on web, from `pnpm stripe:setup` (kb/owner-actions.md). Empty = not set. Billing turns on only when the price, stripe-secret-key and stripe-webhook-secret are all present."
  type        = string
  default     = "price_1Ueo0xDerdL0GpAc7tvXXrvQ"
}

variable "stripe_portal_configuration_id" {
  description = "STRIPE_PORTAL_CONFIGURATION_ID on web, from `pnpm stripe:setup`. Empty = Stripe's default portal configuration."
  type        = string
  default     = "bpc_1Ueo0xDerdL0GpAcsrSuXi4d"
}

variable "stripe_automatic_tax" {
  description = "STRIPE_AUTOMATIC_TAX on web: Stripe Tax in Checkout. Off until the owner has registered for tax (D18)."
  type        = bool
  default     = false
}

variable "email_from" {
  description = "Sender for Resend. The domain must be verified in Resend (stillshoko.com is)."
  type        = string
  default     = "Shoko <hello@stillshoko.com>"
}

variable "worker_tick_path" {
  description = "Worker endpoint the Scheduler job calls every 5 minutes."
  type        = string
  default     = "/internal/tick"
}

variable "worker_tick_paused" {
  description = "Pause the Scheduler tick (scheduled syncs, lost-run recovery, re-sent deletions)."
  type        = bool
  default     = false
}

# Client-side Voyage limits for the worker's document embeddings. null = none: the account
# has a payment method since 2026-11-22 (owner action 11; checked 2026-11-23 with a burst
# against the production key, kb/infra.md), so Voyage's own tier limits apply and the
# worker backs off on a 429. Set numbers again only if the account is ever capped (the
# free tier without a payment method allows 3 requests and 10,000 tokens a minute).
variable "voyage_requests_per_minute" {
  description = "VOYAGE_REQUESTS_PER_MINUTE on the worker; null = no client-side limit."
  type        = number
  default     = null
  nullable    = true
}

variable "voyage_tokens_per_minute" {
  description = "VOYAGE_TOKENS_PER_MINUTE on the worker; null = no client-side limit."
  type        = number
  default     = null
  nullable    = true
}

variable "secret_generation" {
  description = "Bump after adding a new secret version: rolls new revisions of all services, which read `latest` at start."
  type        = number
  default     = 4
}

# ---- Custom domain (domains.tf, D19) ----

variable "domain" {
  type    = string
  default = "stillshoko.com"
}

variable "domain_mappings_enabled" {
  description = "Create Cloud Run domain mappings for the apex, www and mcp. Needs the domain verified for the Google account running Terraform first (kb/infra.md). On since 2026-11-22."
  type        = bool
  default     = true
}
