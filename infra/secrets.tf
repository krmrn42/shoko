# Containers only. Values never pass through Terraform or its state; add them
# with `gcloud secrets versions add` (see kb/infra.md).
# Map value = which runtime accounts may read the secret.
locals {
  secrets = {
    "database-url"          = ["web", "mcp", "worker"]
    "better-auth-secret"    = ["web", "mcp"]
    "token-encryption-key"  = ["web", "worker"]
    "turbopuffer-api-key"   = ["mcp", "worker"]
    "voyage-api-key"        = ["mcp", "worker"]
    "resend-api-key"        = ["web"]
    "stripe-secret-key"     = ["web", "worker"]
    "stripe-webhook-secret" = ["web"]
    "worker-shared-secret"  = ["web", "worker"]
  }

  secret_accessors = merge([
    for name, accounts in local.secrets : {
      for a in accounts : "${name}/${a}" => { secret = name, account = a }
    }
  ]...)
}

resource "google_secret_manager_secret" "s" {
  for_each  = local.secrets
  secret_id = each.key

  replication {
    auto {}
  }

  depends_on = [google_project_service.api]
}

resource "google_secret_manager_secret_iam_member" "accessor" {
  for_each  = local.secret_accessors
  secret_id = google_secret_manager_secret.s[each.value.secret].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${local.sa_email[each.value.account]}"
}
