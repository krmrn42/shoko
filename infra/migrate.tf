# Database migrations as a Cloud Run job: the worker image carries the migrations
# (apps/worker/Dockerfile) and runs as worker-runtime, which already reads
# database-url. infra/deploy.sh and the GitHub workflow update the image, then
# `gcloud run jobs execute migrate --wait`, before rolling out the services. The
# deployer never sees the connection string. Costs nothing while not running.
resource "google_cloud_run_v2_job" "migrate" {
  count               = var.deploy_services ? 1 : 0
  name                = "migrate"
  location            = var.region
  deletion_protection = false

  template {
    task_count = 1

    template {
      service_account = local.sa_email["worker"]
      max_retries     = 0
      timeout         = "300s"

      containers {
        image   = "${local.registry}/worker:${var.worker_image_tag}"
        command = ["node"]
        args    = ["db/migrate.mjs"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        env {
          name  = "MIGRATIONS_DIR"
          value = "/app/migrations"
        }

        env {
          name = "DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s["database-url"].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    precondition {
      condition     = var.worker_image_tag != ""
      error_message = "No worker image tag. Deploy with infra/deploy.sh <git-ref>."
    }
  }

  depends_on = [
    google_project_service.api,
    google_secret_manager_secret_iam_member.accessor,
  ]
}
