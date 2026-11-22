#!/usr/bin/env bash
# Deploy one git ref of Shoko to production (GCP project stillshoko, us-central1).
#
#   infra/deploy.sh [REF] [--yes]    build, push, migrate, terraform apply (REF defaults to HEAD)
#   infra/deploy.sh --plan           terraform plan against the tags running now (drift check)
#
# Steps for a deploy:
#   1. Resolve REF to a commit; the image tag is its 12-character SHA.
#   2. Build apps/{web,mcp,worker}/Dockerfile from `git archive REF` (exactly the
#      committed tree: no .env, no local changes) and push to Artifact Registry.
#      Tags that already exist are reused, so a redeploy of the same ref is a no-op.
#   3. Point the `migrate` Cloud Run job at the new worker image and run it
#      (migrations run before any new code serves traffic).
#   4. terraform plan + apply everything with the new tags.
#   5. Check /health on web and mcp.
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
    -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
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

# ---- 2. Build and push ---------------------------------------------------------
gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet >/dev/null 2>&1
CTX="$(mktemp -d)"
trap 'rm -rf "$CTX"' EXIT
CONTEXT_TAR=""
for app in "${APPS[@]}"; do
  image="${REGISTRY}/${app}:${TAG}"
  if gc artifacts docker images describe "$image" >/dev/null 2>&1; then
    log "$app: $TAG already in Artifact Registry, reusing it"
    continue
  fi
  if [[ -z $CONTEXT_TAR ]]; then
    CONTEXT_TAR="$CTX/context.tar"
    git -C "$ROOT" archive --format=tar "$SHA" >"$CONTEXT_TAR"
  fi
  log "$app: building $image"
  docker build --platform linux/amd64 \
    --label "org.opencontainers.image.revision=$SHA" \
    -f "apps/${app}/Dockerfile" -t "$image" - <"$CONTEXT_TAR"
  docker push --quiet "$image"
done

TF_VARS=(-var "web_image_tag=$TAG" -var "mcp_image_tag=$TAG" -var "worker_image_tag=$TAG")
tf_init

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
for app in web mcp; do
  url="$(gc run services describe "$app" --region="$REGION" --format='value(status.url)')"
  path=/health
  [[ $app == web ]] && path=/api/health
  printf '%s %s -> ' "$app" "$url$path"
  curl -fsS --max-time 30 "$url$path"
  echo
done
log "Deployed $TAG"
