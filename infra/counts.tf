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
# None of this is in the Deploy workflow's targeted applies (the migrate job and the
# services), which the deployer could not apply: it may create neither a service account
# nor an IAM binding. `release` applies it by hand, on the owner's word, after the owner has
# added the secret's version (kb/infra.md, "Read production counts"). The job keeps the
# worker image of that apply until the next full `infra/deploy.sh`; it reads whatever views
# the database has, so an older image still reads new ones. Costs nothing while not running.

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
  count               = var.deploy_services ? 1 : 0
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
  ]
}
