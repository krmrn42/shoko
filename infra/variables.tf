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

variable "web_public_url" {
  description = "Empty = the deterministic run.app URL. Custom domain: https://stillshoko.com (breaking change for connected clients, see kb/infra.md)."
  type        = string
  default     = ""
}

variable "mcp_public_url" {
  description = "Empty = the deterministic run.app URL. Custom domain: https://mcp.stillshoko.com (changes the token audience, see kb/infra.md)."
  type        = string
  default     = ""
}

variable "optional_secrets_ready" {
  description = "Optional secret ids that have an enabled version and are mounted. Cloud Run fails to deploy a reference to a secret with no version."
  type        = set(string)
  default     = ["turbopuffer-api-key", "voyage-api-key", "resend-api-key"]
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

# The Voyage account has no payment method yet, so Voyage allows 3 requests and 10,000
# tokens per minute. The worker paces its document embeddings to this. Once a payment method
# is added, set both to null (kb/owner-actions.md).
variable "voyage_requests_per_minute" {
  description = "VOYAGE_REQUESTS_PER_MINUTE on the worker; null = no client-side limit."
  type        = number
  default     = 3
  nullable    = true
}

variable "voyage_tokens_per_minute" {
  description = "VOYAGE_TOKENS_PER_MINUTE on the worker; null = no client-side limit."
  type        = number
  default     = 10000
  nullable    = true
}

variable "secret_generation" {
  description = "Bump after adding a new secret version: rolls new revisions of all services, which read `latest` at start."
  type        = number
  default     = 1
}

# ---- Custom domain (domains.tf, D19) ----

variable "domain" {
  type    = string
  default = "stillshoko.com"
}

variable "domain_mappings_enabled" {
  description = "Create Cloud Run domain mappings for the apex, www and mcp. Needs the domain verified for the Google account running Terraform first (kb/infra.md)."
  type        = bool
  default     = false
}
