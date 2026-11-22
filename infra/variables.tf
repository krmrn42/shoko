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

# ---- Cloud Run (gated; nothing in services.tf is created until true) ----

variable "deploy_services" {
  description = "Create Cloud Run services and the Scheduler job. Needs images in Artifact Registry first."
  type        = bool
  default     = false
}

variable "web_image_tag" {
  type    = string
  default = "latest"
}

variable "mcp_image_tag" {
  type    = string
  default = "latest"
}

variable "worker_image_tag" {
  type    = string
  default = "latest"
}

variable "web_public_url" {
  description = "Empty = the deterministic run.app URL."
  type        = string
  default     = ""
}

variable "mcp_public_url" {
  description = "Empty = the deterministic run.app URL."
  type        = string
  default     = ""
}

variable "embedding_provider" {
  description = "voyage or vertex. Use vertex until a Voyage key exists."
  type        = string
  default     = "vertex"
}

variable "turbopuffer_region" {
  type    = string
  default = "gcp-us-central1"
}

variable "worker_tick_path" {
  description = "Worker endpoint the Scheduler job calls every 5 minutes."
  type        = string
  default     = "/internal/tick"
}
