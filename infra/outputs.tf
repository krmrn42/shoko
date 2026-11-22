output "wif_provider" {
  value = google_iam_workload_identity_pool_provider.github.name
}

output "deployer_email" {
  value = google_service_account.sa["deployer"].email
}

output "registry" {
  value = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}

output "service_urls" {
  value = { for k, s in google_cloud_run_v2_service.svc : k => s.uri }
}

output "public_urls" {
  description = "What the apps advertise: OAuth issuer = web, protected resource = <mcp>/mcp."
  value = {
    web      = local.web_public_url
    mcp      = local.mcp_public_url
    resource = "${local.mcp_public_url}/mcp"
  }
}
