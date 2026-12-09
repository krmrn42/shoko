# Issue #248 (D34): how `release` and `watch` read production's database. The Cloud Run
# job `counts` runs the worker image's db/counts.mjs as its own service account, which may
# read one secret, `database-url-readonly` (the login role `counts_agent`, which sees only
# the views of the `counts` schema). It logs the views as one JSON line. The agents start it
# and read that line:
#
#   gcloud run jobs execute counts --project stillshoko --region us-central1 --wait
#
# So the connection string never reaches an agent's machine, and the code that holds it is
# the image built from `main`, not a checkout an agent can edit.
#
# The Deploy workflow applies all of this as terraform-applier (infra/ci-apply.sh, #326), like
# everything in infra/. The secret's container, the account and its binding come with the
# first full apply. The job exists while var.counts_secret_ready is true, which it is since the
# owner added the secret's version 1 on 2026-12-09 (#486; kb/infra.md, "Read production
# counts"). The flag stays because Cloud Run checks a job's secrets when it creates it: a job
# naming a secret with no enabled version could fail the apply and the Deploy run with it, so
# setting it to false takes the job away until the secret has one again. Each deploy moves the
# job to the new worker image, like the migrate job; it reads whatever views the database has.
# Costs nothing while not running.

resource "google_service_account" "counts" {
  account_id   = "counts-reader"
  display_name = "Shoko counts job"

  depends_on = [google_project_service.api]
}

resource "google_secret_manager_secret_iam_member" "counts_reads_readonly_url" {
  secret_id = google_secret_manager_secret.database_url_readonly.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.counts.email}"
}

resource "google_cloud_run_v2_job" "counts" {
  count               = var.deploy_services && var.counts_secret_ready ? 1 : 0
  name                = "counts"
  location            = var.region
  deletion_protection = false

  template {
    task_count = 1

    template {
      service_account = google_service_account.counts.email
      max_retries     = 0
      timeout         = "60s"

      containers {
        image   = "${local.registry}/worker:${var.worker_image_tag}"
        command = ["node"]
        args    = ["db/counts.mjs"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        env {
          name = "COUNTS_DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.database_url_readonly.secret_id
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
      error_message = "No worker image tag. Apply with the image tags running now."
    }
  }

  depends_on = [
    google_project_service.api,
    google_secret_manager_secret_iam_member.counts_reads_readonly_url,
    # Cloud Run checks that the applier can read the image (infra/apply.tf).
    google_artifact_registry_repository_iam_member.applier_image_read,
  ]
}
