#!/usr/bin/env bash
# One-time, idempotent bootstrap for the Shoko GCP project. Safe to re-run.
# Creates what Terraform needs before it can run: the project (if missing),
# billing link, the APIs Terraform itself uses, and the state bucket.
# Uses --project flags only; never changes your gcloud default project.
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-stillshoko}"
BILLING_ACCOUNT="${BILLING_ACCOUNT:-019291-2CC1C9-145786}"
REGION="${REGION:-us-central1}"
STATE_BUCKET="${STATE_BUCKET:-${PROJECT_ID}-tfstate}"

if ! gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud projects create "$PROJECT_ID" --name="Shoko"
fi

gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT" >/dev/null
gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)' | grep -qx True

# APIs Terraform needs to manage everything else (the rest are enabled by Terraform).
gcloud services enable \
  serviceusage.googleapis.com \
  cloudresourcemanager.googleapis.com \
  iam.googleapis.com \
  cloudbilling.googleapis.com \
  storage.googleapis.com \
  --project="$PROJECT_ID"

if ! gcloud storage buckets describe "gs://$STATE_BUCKET" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$STATE_BUCKET" \
    --project="$PROJECT_ID" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets update "gs://$STATE_BUCKET" --project="$PROJECT_ID" --versioning

echo "Bootstrap done. Next: cd infra && terraform init && terraform apply"
echo "Budgets API needs a quota project: see kb/infra.md (GOOGLE_BILLING_PROJECT)."
