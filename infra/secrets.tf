# Containers only. Values never pass through Terraform or its state; add them
# with `gcloud secrets versions add` (see kb/infra.md).
#
# Readers are derived from local.mounted_secret_env in services.tf: a runtime
# account may read a secret exactly when its service mounts it (an optional secret
# without a version has no reader until it is mounted).
locals {
  secret_ids = [
    "database-url",
    "better-auth-secret",
    "api-key-pepper", # HMAC pepper for shk_ API keys; separate so rotating better-auth-secret keeps keys valid
    "token-encryption-key",
    "turbopuffer-api-key",
    "voyage-api-key",
    "resend-api-key",
    # D24, all optional: the GitHub App's private key (worker only), client secret and
    # webhook secret (web only). Replaces github-token (kb/infra.md, "GitHub App").
    "github-app-private-key",
    "github-app-client-secret",
    "github-app-webhook-secret",
    # Issue #62, both optional, web only: the OAuth client for sign-in with Google (Google
    # Cloud, "Web application"). Both or neither (kb/dev-guide.md, "Sign-in with Google").
    "google-client-id",
    "google-client-secret",
    # Issue #35, optional: the client secret of Shoko's application at Linear (web and
    # worker) and the signing secret of its "OAuthApp revoked" webhook (web only).
    "linear-oauth-client-secret",
    "linear-webhook-signing-secret",
    "stripe-secret-key",
    "stripe-webhook-secret",
    "worker-shared-secret", # local dev / CI only; not mounted in production (Cloud Run IAM fronts the worker)
    # The standing production smoke-test account (kb/infra.md, "Production smoke test"): its
    # password and its agent's shk_ key. Read by the release agent through gcloud; never in
    # local.mounted_secret_env, so no runtime account can read them. The deployer reads the
    # agent key, and only that, for the Deploy workflow's smoke test (iam.tf).
    "smoke-test-password",
    "smoke-test-agent-key",
    # Optional, for `scripts/smoke-prod.sh --webhook`: a person's GitHub token that may add and
    # remove a repository on the `testshoko` installation (GitHub offers that to no app). The
    # script skips that part while the secret has no version.
    "smoke-test-github-pat",
  ]

  secrets = {
    for id in local.secret_ids : id => sort([
      for svc, env in local.mounted_secret_env : svc if contains(values(env), id)
    ])
  }

  secret_accessors = merge([
    for name, accounts in local.secrets : {
      for a in accounts : "${name}/${a}" => { secret = name, account = a }
    }
  ]...)
}

resource "google_secret_manager_secret" "s" {
  for_each  = toset(local.secret_ids)
  secret_id = each.key

  replication {
    auto {}
  }

  depends_on = [google_project_service.api]
}

# Issue #248 (D34): the connection string of the login role `counts_agent`, which may only
# select from the views of the `counts` schema (counts and statuses, no customer data). One
# reader: the service account of the Cloud Run job `counts` (infra/counts.tf). No service
# mounts it, so it is not in `s`, whose readers are derived from the services' mounts. The
# Deploy workflow's apply creates the container; the owner adds its version (kb/infra.md,
# "Read production counts").
resource "google_secret_manager_secret" "database_url_readonly" {
  secret_id = "database-url-readonly"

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
