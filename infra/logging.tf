# Cloud Run's own request log (run.googleapis.com/requests) records the full request URL and
# referer, query string included. Some Shoko links carry a credential there: the
# email-verification link (/api/auth/verify-email?token=..., which also signs the person in
# while the address is unverified), the page it leads to in another browser
# (/choose-password?token=..., same token), the password-reset page (/reset-password?token=...) and
# invitations (/accept-invitation/<id>). Found in production on 2026-11-22. Since D24 also
# the GitHub App's callback (/api/github/callback?code=...&state=...): the code is single use
# and useless without the client secret and the PKCE verifier, but costs nothing to drop. Since
# D25 (issue #30) also every connection provider's callback
# (/api/connections/<provider>/callback?code=...&state=...): the same reasoning, and a code
# that was never exchanged (the session had expired) or one for a provider without PKCE is
# worth more to a log reader. Since issue #95 also Better Auth's sign-in callback
# (/api/auth/callback/<provider>?state=...&code=..., for sign-in with Google also the
# Workspace domain hd=<domain>), which went live without it on 2026-11-27.
# apps/web/test/proxy.test.ts checks this file names every path
# proxy.ts treats as carrying a credential. Those request
# entries are not stored at all; the apps' own request line for the same request (path
# without the query, kb/infra.md "Logs") still is. Excluding entries costs nothing.
resource "google_logging_project_exclusion" "request_urls_with_credentials" {
  name        = "run-request-urls-with-credentials"
  description = "Cloud Run request-log entries whose URL or referer carries a token or an invitation id"
  filter = join(" AND ", [
    "logName=\"projects/${var.project_id}/logs/run.googleapis.com%2Frequests\"",
    "(${join(" OR ", [
      for field in ["httpRequest.requestUrl", "httpRequest.referer"] :
      "${field}:\"token=\" OR ${field}:\"/accept-invitation/\" OR ${field}:\"/api/github/callback\" OR ${field}:\"/api/auth/callback/\" OR ${field}=~\"/api/connections/[^/?#]+/callback\""
    ])})",
  ])

  depends_on = [google_project_service.api]
}
