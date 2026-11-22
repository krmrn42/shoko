# GCP-only budget. With no notification channel set, Google emails the
# billing admins (default recipients).
resource "google_billing_budget" "monthly" {
  billing_account = var.billing_account
  display_name    = "Shoko monthly"

  budget_filter {
    projects = ["projects/${var.project_number}"]
  }

  amount {
    specified_amount {
      currency_code = "USD"
      units         = tostring(var.budget_usd)
    }
  }

  dynamic "threshold_rules" {
    for_each = [0.5, 0.9, 1.0]
    content {
      threshold_percent = threshold_rules.value
      spend_basis       = "CURRENT_SPEND"
    }
  }

  depends_on = [google_project_service.api]
}
