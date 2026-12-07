#!/usr/bin/env bash
# Deploy one git ref of Shoko to production (GCP project stillshoko, us-central1), by hand.
#
# For bootstrap and incident recovery only, and each run is recorded in kb/infra.md. Every
# other change reaches production through the Deploy workflow, whose apply job runs
# infra/ci-apply.sh as terraform-applier (the owner's decisions of 2026-12-03 and 2026-12-07
# on #326, D8). Its targeted apply of the migrate job below is part of that exception.
#
#   infra/deploy.sh [REF] [--yes]    build, push, migrate, terraform apply (REF defaults to HEAD)
#   infra/deploy.sh --plan           terraform plan against the tags running now (drift check)
#
# `--plan` is also what .github/workflows/terraform-plan.yml runs for a pull request that
# changes infra/, as the read-only terraform-planner (infra/plan.tf), with -lock=false.
#
# Steps for a deploy:
#   1. Resolve REF to a commit; the image tag is its 12-character SHA. The web image
#      also bakes in the public URLs (prerendered canonical and Open Graph URLs), read
#      from Terraform (web_public_url / mcp_public_url), so its tag is
#      <sha>-<6 hex of those URLs>: changing the URLs rebuilds web.
#   2. Build apps/{web,mcp,worker}/Dockerfile from `git archive REF` (exactly the
#      committed tree: no .env, no local changes) and push to Artifact Registry.
#      Tags that already exist are reused, so a redeploy of the same ref is a no-op.
#   3. Point the `migrate` Cloud Run job at the new worker image and run it
#      (migrations run before any new code serves traffic).
#   4. terraform plan + apply everything with the new tags.
#   5. Check /health on web and mcp at their public URLs.
#
# Needs: git, docker, gcloud (logged in as a project owner), ADC for Terraform
# (gcloud auth application-default login), terraform >= 1.9. Never changes the
# default gcloud project. Never prints secret values.
set -euo pipefail

PROJECT="${PROJECT:-stillshoko}"
REGION="${REGION:-us-central1}"
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT}/shoko"
APPS=(web mcp worker)

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
INFRA="$ROOT/infra"

REF="HEAD"
YES=0
PLAN_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --yes) YES=1 ;;
    --plan) PLAN_ONLY=1 ;;
    -h | --help) sed -n '2,30p' "$0"; exit 0 ;;
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) REF="$arg" ;;
  esac
done

log() { printf '\n==> %s\n' "$*"; }
gc() { gcloud --project="$PROJECT" "$@"; }

tf_init() {
  terraform -chdir="$INFRA" init -input=false >/dev/null
}

if [[ $PLAN_ONLY == 1 ]]; then
  vars=()
  for app in "${APPS[@]}"; do
    image="$(gc run services describe "$app" --region="$REGION" --format='value(spec.template.spec.containers[0].image)')"
    vars+=(-var "${app}_image_tag=${image##*:}")
    echo "$app is running ${image##*/}"
  done
  tf_init
  exec terraform -chdir="$INFRA" plan -input=false -detailed-exitcode "${vars[@]}"
fi

SHA="$(git -C "$ROOT" rev-parse --verify "${REF}^{commit}")"
TAG="${SHA:0:12}"
log "Deploying $REF = $SHA (tag $TAG)"
if ! git -C "$ROOT" diff --quiet "$SHA" -- 2>/dev/null; then
  echo "note: the working tree differs from $TAG; the images are built from the commit, not the working tree."
fi

tf_init

# The URLs the apps advertise, as Terraform will configure them (variables + defaults).
tf_local() {
  echo "local.$1" | terraform -chdir="$INFRA" console \
    -var web_image_tag=x -var mcp_image_tag=x -var worker_image_tag=x | tr -d '"'
}
WEB_URL="$(tf_local web_public_url)"
MCP_URL="$(tf_local mcp_public_url)"
[[ $WEB_URL == https://* && $MCP_URL == https://* ]] || {
  echo "could not read the public URLs from Terraform (got '$WEB_URL', '$MCP_URL')" >&2
  exit 1
}
WEB_TAG="${TAG}-$(printf '%s %s' "$WEB_URL" "$MCP_URL" | sha256sum | cut -c1-6)"
echo "public URLs: web $WEB_URL, mcp $MCP_URL (web image $WEB_TAG)"

# ---- 2. Build and push ---------------------------------------------------------
gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet >/dev/null 2>&1
CTX="$(mktemp -d)"
trap 'rm -rf "$CTX"' EXIT
CONTEXT_TAR=""
for app in "${APPS[@]}"; do
  tag="$TAG"
  build_args=()
  if [[ $app == web ]]; then
    tag="$WEB_TAG"
    build_args=(--build-arg "WEB_PUBLIC_URL=$WEB_URL" --build-arg "MCP_PUBLIC_URL=$MCP_URL")
  fi
  image="${REGISTRY}/${app}:${tag}"
  if gc artifacts docker images describe "$image" >/dev/null 2>&1; then
    log "$app: $tag already in Artifact Registry, reusing it"
    continue
  fi
  if [[ -z $CONTEXT_TAR ]]; then
    CONTEXT_TAR="$CTX/context.tar"
    git -C "$ROOT" archive --format=tar "$SHA" >"$CONTEXT_TAR"
  fi
  log "$app: building $image"
  docker build --platform linux/amd64 "${build_args[@]}" \
    --label "org.opencontainers.image.revision=$SHA" \
    -f "apps/${app}/Dockerfile" -t "$image" - <"$CONTEXT_TAR"
  docker push --quiet "$image"
done

TF_VARS=(-var "web_image_tag=$WEB_TAG" -var "mcp_image_tag=$TAG" -var "worker_image_tag=$TAG")

confirm() {
  [[ $YES == 1 ]] && return 0
  read -r -p "$1 [y/N] " answer
  [[ $answer == y || $answer == Y ]]
}

# ---- 3. Migrate ----------------------------------------------------------------
confirm "Migrate the production database and deploy $TAG?" || { echo "Stopped before migrating."; exit 1; }
log "Migrations: pointing the migrate job at worker:$TAG"
terraform -chdir="$INFRA" apply -input=false -auto-approve -compact-warnings \
  -target='google_cloud_run_v2_job.migrate' "${TF_VARS[@]}" >/dev/null
log "Migrations: running the migrate job"
gc run jobs execute migrate --region="$REGION" --wait

# ---- 4. Terraform --------------------------------------------------------------
PLAN="$CTX/deploy.tfplan"
log "Terraform plan"
set +e
terraform -chdir="$INFRA" plan -input=false -detailed-exitcode -out="$PLAN" "${TF_VARS[@]}"
rc=$?
set -e
if [[ $rc == 0 ]]; then
  log "No changes: $TAG is already deployed."
elif [[ $rc == 2 ]]; then
  confirm "Apply this plan?" || { echo "Not applied."; exit 1; }
  terraform -chdir="$INFRA" apply -input=false "$PLAN"
else
  exit "$rc"
fi

# ---- 5. Smoke check ------------------------------------------------------------
log "Health"
# On the public URLs (other hosts answer 308 except on these two paths).
for check in "web $WEB_URL/api/health" "mcp $MCP_URL/health"; do
  read -r app url <<<"$check"
  printf '%s %s -> ' "$app" "$url"
  curl -fsS --max-time 30 "$url"
  echo
done
log "Deployed $TAG"
