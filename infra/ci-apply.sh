#!/usr/bin/env bash
# Apply one commit of main to production: all of infra/, with no -target. Run by the Deploy
# workflow only: `apply` in the job of .github/workflows/terraform-apply.yml, as
# terraform-applier (infra/apply.tf), and `tags` in its build job. A hand apply is for
# bootstrap and incident recovery only, with infra/deploy.sh, and is recorded in kb/infra.md
# (#326, the owner's decisions of 2026-12-03 and 2026-12-07).
#
#   infra/ci-apply.sh guard   is this run's commit what main ships now? (no Google credentials)
#   infra/ci-apply.sh tags    print TAG, WEB_TAG, WEB_URL and MCP_URL of this commit's images
#   infra/ci-apply.sh apply   the guard again, then the three steps below
#
# `apply`, in this order:
#   1. A full plan and apply of this commit with the services on the image tags they run now
#      and the migrate job on the new worker image (var.migrate_image_tag): every
#      infrastructure change, and no new code serving anyone. If it fails, no migration runs
#      and no service changes its image.
#   2. The migrate job, run to the end: migrations finish before any new code serves.
#   3. A full plan and apply with the new image tags: the services roll out. The run's last
#      Terraform step.
# Each plan is printed whole before it is applied, with refresh.
#
# The guard. A re-run of an older Deploy run still passes the applier's sign-in condition but
# checks out its old commit, and a run that a newer merge overtook would apply an older main.
# So it reads main's tip from GitHub, before any Google credential exists and again right
# before step 1. The commit is applied only when it is the tip, or when every file that
# differs between the two is one that ships nothing (SHIPS_NOTHING): a merge of only those
# starts no Deploy run, so refusing would leave main's last shipping commit unapplied.
# Otherwise it applies nothing, names both commits in a warning, and ends green; the Deploy run
# of the newer commit applies main.
#
# Environment: GITHUB_SHA, GITHUB_REPOSITORY; for guard and apply GH_TOKEN (contents: read);
# for apply GCP_PROJECT and GCP_REGION. When GITHUB_OUTPUT is set, guard writes go=true|false
# and apply writes applied=true|false to it. Exit 0 when applied or refused; anything else
# failed, and the step that failed is in the log.
set -euo pipefail
shopt -s inherit_errexit

INFRA="$(cd "$(dirname "$0")" && pwd)"

# Paths whose change ships nothing. Keep equal to `paths-ignore` in .github/workflows/deploy.yml
# (packages/config/test/terraform-apply.test.ts checks it).
SHIPS_NOTHING=("kb/**" ".claude/**" "CLAUDE.md" "README.md")

# GitHub's compare lists at most 300 files; a longer list cannot be checked.
MAX_COMPARED_FILES=300

die() {
  echo "::error::$*" >&2
  exit 1
}

output() {
  if [[ -n ${GITHUB_OUTPUT:-} ]]; then echo "$1" >>"$GITHUB_OUTPUT"; fi
}

ships_nothing() {
  local pattern
  for pattern in "${SHIPS_NOTHING[@]}"; do
    if [[ $pattern == *"/**" ]]; then
      [[ $1 == "${pattern%\*\*}"* ]] && return 0
    else
      [[ $1 == "$pattern" ]] && return 0
    fi
  done
  return 1
}

SHA_RE='^[0-9a-f]{40}$'
[[ ${GITHUB_SHA:-} =~ $SHA_RE ]] || die "GITHUB_SHA is not a commit: '${GITHUB_SHA:-}'. Nothing applied."
[[ ${GITHUB_REPOSITORY:-} =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "GITHUB_REPOSITORY is not owner/name: '${GITHUB_REPOSITORY:-}'. Nothing applied."

# Returns 0 when this commit may be applied, 1 when it is refused (with a warning). Exits when
# GitHub cannot be read.
guard() {
  local tip compare status count names name shipping=""
  tip="$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)" ||
    die "Could not read main's tip from GitHub. Nothing applied."
  [[ $tip =~ $SHA_RE ]] || die "main's tip as GitHub gave it is not a commit: '$tip'. Nothing applied."
  if [[ $tip == "$GITHUB_SHA" ]]; then
    echo "This run's commit $GITHUB_SHA is main's tip."
    return 0
  fi

  compare="$(gh api "repos/$GITHUB_REPOSITORY/compare/$GITHUB_SHA...$tip")" ||
    die "Could not compare $GITHUB_SHA with main's tip $tip. Nothing applied."
  status="$(jq -r '.status' <<<"$compare")"
  # No list of files counts as too many: the guard fails closed.
  count="$(jq -r --argjson max "$MAX_COMPARED_FILES" \
    'if (.files | type) == "array" then (.files | length) else $max end' <<<"$compare")"
  [[ $count =~ ^[0-9]+$ ]] || count=$MAX_COMPARED_FILES
  if [[ $status == ahead && $count -lt $MAX_COMPARED_FILES ]]; then
    names="$(jq -r '.files[] | .filename, (.previous_filename // empty)' <<<"$compare")"
    while IFS= read -r name; do
      [[ -z $name ]] || ships_nothing "$name" || shipping="$shipping $name"
    done <<<"$names"
    if [[ -z $shipping ]]; then
      echo "main's tip $tip is after this run's commit $GITHUB_SHA and changes only paths that ship nothing (${SHIPS_NOTHING[*]}), so applying $GITHUB_SHA applies what main ships."
      return 0
    fi
  fi

  local why
  case "$status" in
    ahead)
      if [[ $count -ge $MAX_COMPARED_FILES ]]; then
        why="main has moved on by $count or more files, too many to check"
      else
        why="main has moved on, and the newer commits change what ships:$(printf '%s' "$shipping" | cut -c1-300)"
      fi
      ;;
    *) why="main's tip is not a descendant of this commit (GitHub compares them as '$status')" ;;
  esac
  echo "::warning title=Not applied::This run's commit $GITHUB_SHA is not main's tip $tip: $why. Nothing was applied. A re-run of an older Deploy run never applies; the Deploy run of a newer commit of main applies it."
  return 1
}

image_tags() {
  terraform -chdir="$INFRA" init -input=false -lockfile=readonly >/dev/null
  tf_local() {
    echo "local.$1" | terraform -chdir="$INFRA" console \
      -var web_image_tag=x -var mcp_image_tag=x -var worker_image_tag=x | tr -d '"'
  }
  WEB_URL="$(tf_local web_public_url)"
  MCP_URL="$(tf_local mcp_public_url)"
  [[ $WEB_URL =~ ^https://[a-z0-9.-]+$ && $MCP_URL =~ ^https://[a-z0-9.-]+$ ]] ||
    die "Could not read the public URLs from Terraform (got '$WEB_URL', '$MCP_URL')."
  TAG="${GITHUB_SHA::12}"
  # The web image bakes in the public URLs, so its tag carries a hash of them (as infra/deploy.sh).
  WEB_TAG="${TAG}-$(printf '%s %s' "$WEB_URL" "$MCP_URL" | sha256sum | cut -c1-6)"
}

running_tag() {
  local image tag
  image="$(gcloud run services describe "$1" --project "$GCP_PROJECT" --region "$GCP_REGION" \
    --format='value(spec.template.spec.containers[0].image)')"
  tag="${image##*:}"
  [[ $tag =~ ^[0-9a-f]{12}(-[0-9a-f]{6})?$ ]] ||
    die "The $1 service runs an image whose tag is not a commit tag: '${image:0:200}'. Nothing applied."
  printf '%s' "$tag"
}

plan_and_apply() {
  local step="$1"
  shift
  echo "==> $step: plan"
  terraform -chdir="$INFRA" plan -input=false -out="$WORK/$step.tfplan" "$@"
  echo "==> $step: apply"
  terraform -chdir="$INFRA" apply -input=false "$WORK/$step.tfplan"
}

apply() {
  local name
  for name in GCP_PROJECT GCP_REGION; do
    [[ ${!name:-} =~ ^[a-z0-9-]+$ ]] || die "$name is not set. Nothing applied."
  done
  if ! guard; then
    output applied=false
    return 0
  fi

  image_tags
  local run_web run_mcp run_worker
  run_web="$(running_tag web)"
  run_mcp="$(running_tag mcp)"
  run_worker="$(running_tag worker)"
  echo "Running now: web:$run_web mcp:$run_mcp worker:$run_worker. This commit: web:$WEB_TAG mcp:$TAG worker:$TAG."

  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT

  plan_and_apply 1-infrastructure \
    -var "web_image_tag=$run_web" -var "mcp_image_tag=$run_mcp" -var "worker_image_tag=$run_worker" \
    -var "migrate_image_tag=$TAG"

  echo "==> 2-migrations: the migrate job on worker:$TAG"
  gcloud run jobs execute migrate --project "$GCP_PROJECT" --region "$GCP_REGION" --wait

  plan_and_apply 3-images \
    -var "web_image_tag=$WEB_TAG" -var "mcp_image_tag=$TAG" -var "worker_image_tag=$TAG" \
    -var "migrate_image_tag=$TAG"

  output applied=true
  echo "Applied $GITHUB_SHA."
}

case "${1:-}" in
  guard)
    if guard; then output go=true; else output go=false; fi
    ;;
  tags)
    image_tags
    printf 'TAG=%s\nWEB_TAG=%s\nWEB_URL=%s\nMCP_URL=%s\n' "$TAG" "$WEB_TAG" "$WEB_URL" "$MCP_URL"
    ;;
  apply) apply ;;
  *) die "usage: infra/ci-apply.sh guard|tags|apply" ;;
esac
