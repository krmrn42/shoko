# Cloud Run domain mappings (D19): apex and www -> web, mcp -> mcp.
# On since 2026-11-22 (domain_mappings_enabled). Prerequisite: stillshoko.com verified in Search Console
# for the account that runs Terraform (owner action, kb/owner-actions.md), else
# the API refuses the mapping. Mapping alone does not change what the apps
# advertise; switching web_public_url / mcp_public_url is a separate step.

locals {
  domain_mappings = var.domain_mappings_enabled && var.deploy_services ? {
    (var.domain)        = "web"
    "www.${var.domain}" = "web"
    "mcp.${var.domain}" = "mcp"
  } : {}
}

resource "google_cloud_run_domain_mapping" "map" {
  for_each = local.domain_mappings
  name     = each.key
  location = var.region

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name       = google_cloud_run_v2_service.svc[each.value].name
    certificate_mode = "AUTOMATIC"
  }
}

output "domain_mapping_records" {
  description = "DNS records each mapping asks for (add them in Route 53)."
  value = {
    for host, m in google_cloud_run_domain_mapping.map : host => [
      for r in m.status[0].resource_records : { type = r.type, name = r.name, rrdata = r.rrdata }
    ]
  }
}
