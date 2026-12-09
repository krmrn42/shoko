# Database migrations as a Cloud Run job: the worker image carries the migrations
# (apps/worker/Dockerfile) and runs as worker-runtime, which already reads
# database-url. The Deploy workflow's apply job (infra/ci-apply.sh) first applies everything
# with the services on the tags they run and this job on the new worker image
# (var.migrate_image_tag), runs it with `gcloud run jobs execute migrate --wait`, and only then
# applies the new tags to the services. No identity in CI sees the connection string. Costs
# nothing while not running.
locals {
  migrate_image_tag = var.migrate_image_tag != "" ? var.migrate_image_tag : var.worker_image_tag
}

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
        image   = "${local.registry}/worker:${local.migrate_image_tag}"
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
      condition     = local.migrate_image_tag != ""
      error_message = "No worker image tag. Apply with the image tags (infra/ci-apply.sh, or infra/deploy.sh <git-ref> by hand)."
    }
  }

  depends_on = [
    google_project_service.api,
    google_secret_manager_secret_iam_member.accessor,
    # Cloud Run checks that the applier can read the image (infra/apply.tf).
    google_artifact_registry_repository_iam_member.applier_image_read,
  ]
}
