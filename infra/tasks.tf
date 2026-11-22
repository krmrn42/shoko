resource "google_cloud_tasks_queue" "sync" {
  name     = "sync-jobs" # "sync" was burned: Cloud Tasks blocks reusing a deleted name for a week
  location = var.region

  rate_limits {
    max_dispatches_per_second = 2
    max_concurrent_dispatches = 3
  }

  retry_config {
    max_attempts       = 5
    min_backoff        = "10s"
    max_backoff        = "300s"
    max_doublings      = 4
    max_retry_duration = "3600s"
  }

  depends_on = [google_project_service.api]
}
