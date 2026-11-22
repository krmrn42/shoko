resource "google_artifact_registry_repository" "images" {
  repository_id = "shoko"
  location      = var.region
  format        = "DOCKER"
  description   = "Shoko container images"

  cleanup_policy_dry_run = false

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 5
    }
  }

  cleanup_policies {
    id     = "delete-old-untagged"
    action = "DELETE"
    condition {
      tag_state  = "UNTAGGED"
      older_than = "259200s" # 3 days
    }
  }

  depends_on = [google_project_service.api]
}
