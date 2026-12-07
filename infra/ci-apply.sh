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
#   4. A check that each service's latest revision is ready and runs this commit's image. A
#      new revision that never starts keeps no traffic, and the next apply sees no change, so
#      only this check keeps a later run from going green while old code serves.
# Each plan is printed whole before it is applied, with refresh. "The tags they run now" in
# step 1 are those of each service's ready revision, which is what serves.
#
# The guard. A re-run of an older Deploy run still passes the applier's sign-in condition but
# checks out its old commit, and a run that a newer merge overtook would apply an older main.
# So it reads main's tip from GitHub, before any Google credential exists and again right
# before step 1. The commit is applied only when it is the tip, or when every file that
# differs between the two is one that ships nothing (SHIPS_NOTHING): a merge of only those
# starts no Deploy run, so refusing would leave main's last shipping commit unapplied.
# Otherwise it applies nothing, names both commits in a warning, and ends green. main's tip is
# then applied only by a Deploy run of a later commit; a re-run of an older run can replace the
# one waiting in the `deploy` group, so the warning says how to start one. Any error in reading
# GitHub's answer refuses (fails closed).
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

SHA_RE='^[0-9a-f]{40}$'
[[ ${GITHUB_SHA:-} =~ $SHA_RE ]] || die "GITHUB_SHA is not a commit: '${GITHUB_SHA:-}'. Nothing applied."
[[ ${GITHUB_REPOSITORY:-} =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "GITHUB_REPOSITORY is not owner/name: '${GITHUB_REPOSITORY:-}'. Nothing applied."

# The verdict on GitHub's compare of this commit with main's tip, in one jq program, so any
# parse error refuses (the guard runs inside `if`, where bash ignores `set -e`): `apply`, or
# `refuse: <why>`. Applies only when main is ahead, the file list is whole (fewer than
# MAX_COMPARED_FILES), and every path in it, renamed-from paths included, ships nothing.
VERDICT='
  def ships_nothing($f):
    [$ships[] as $p
      | if ($p | endswith("/**")) then ($f | startswith($p[:-2])) else $f == $p end]
    | any;
  if .status != "ahead" then
    "refuse: main'"'"'s tip is not a descendant of this commit (GitHub compares them as \(.status | tojson))"
  elif (.files | type) != "array" or (.files | length) >= $max then
    "refuse: main has moved on by too many files to check (\(.files | length? // "no list"))"
  else
    [.files[] | .filename, (.previous_filename // empty)] as $names
    | if ($names | all(type == "string")) | not then error("a file without a name")
      else [$names[] | select(ships_nothing(.) | not)] as $shipping
        | if ($shipping | length) == 0 then "apply"
          else "refuse: main has moved on, and the newer commits change what ships: \($shipping[:20] | join(" "))"
          end
      end
  end'

# Returns 0 when this commit may be applied, 1 when it is refused (with a warning). Exits when
# GitHub cannot be read. Every failure inside refuses or exits: nothing here relies on set -e.
guard() {
  local tip compare ships verdict
  tip="$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)" ||
    die "Could not read main's tip from GitHub. Nothing applied."
  [[ $tip =~ $SHA_RE ]] || die "main's tip as GitHub gave it is not a commit: '$tip'. Nothing applied."
  if [[ $tip == "$GITHUB_SHA" ]]; then
    echo "This run's commit $GITHUB_SHA is main's tip."
    return 0
  fi

  compare="$(gh api "repos/$GITHUB_REPOSITORY/compare/$GITHUB_SHA...$tip")" ||
    die "Could not compare $GITHUB_SHA with main's tip $tip. Nothing applied."
  ships="$(printf '%s\n' "${SHIPS_NOTHING[@]}" | jq -R . | jq -cs .)" ||
    die "Could not encode the paths that ship nothing. Nothing applied."
  if ! verdict="$(jq -r --argjson max "$MAX_COMPARED_FILES" --argjson ships "$ships" "$VERDICT" <<<"$compare")"; then
    verdict="refuse: GitHub's compare of the two could not be read"
  fi
  if [[ $verdict == apply ]]; then
    echo "main's tip $tip is after this run's commit $GITHUB_SHA and changes only paths that ship nothing (${SHIPS_NOTHING[*]}), so applying $GITHUB_SHA applies what main ships."
    return 0
  fi
  [[ $verdict == "refuse: "* ]] || verdict="refuse: an unexpected verdict"
  echo "::warning title=Not applied::This run's commit $GITHUB_SHA is not main's tip $tip: ${verdict#refuse: }. Nothing was applied. main's tip is applied only by a Deploy run of main's tip or of a later commit; if none is queued or running (a re-run of an older run replaces the run waiting in the deploy group), start one: gh workflow run deploy.yml --ref main."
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

# The Cloud Run services infra/services.tf deploys (local.services; terraform-apply.test.ts
# checks the list against Terraform).
SERVICES=(web mcp worker)

# What serves on a service now: sets READY (its latest ready revision, which takes all the
# traffic), CREATED (its latest created revision) and READY_TAG (the image tag of READY). After
# a rollout whose new revision never started, CREATED is that revision and READY the old one:
# Cloud Run keeps serving the old one, and the provider still records the new template in the
# state, so the next plan shows no change (kb/research/cloud-run-failed-revision.md). So what
# serves is read from the ready revision, never from the service's template.
serving() {
  local service="$1" described image
  described="$(gcloud run services describe "$service" --project "$GCP_PROJECT" --region "$GCP_REGION" --format=json)" ||
    die "Could not read the $service service from Cloud Run."
  READY="$(jq -r '.status.latestReadyRevisionName // ""' <<<"$described")" ||
    die "Could not read the $service service's revisions."
  CREATED="$(jq -r '.status.latestCreatedRevisionName // ""' <<<"$described")" ||
    die "Could not read the $service service's revisions."
  [[ $READY =~ ^[a-z0-9-]+$ && $CREATED =~ ^[a-z0-9-]+$ ]] ||
    die "The $service service has no ready revision or no created one (ready '${READY:0:100}', created '${CREATED:0:100}')."
  image="$(gcloud run revisions describe "$READY" --project "$GCP_PROJECT" --region "$GCP_REGION" --format=json |
    jq -r '.spec.containers[0].image // ""')" ||
    die "Could not read the image of the $service service's revision $READY."
  READY_TAG="${image##*:}"
  [[ $READY_TAG =~ ^[0-9a-f]{12}(-[0-9a-f]{6})?$ ]] ||
    die "The $service service's revision $READY runs an image whose tag is not a commit tag: '${image:0:200}'."
}

# After step 3: every service serves this run's image from its latest revision. A revision that
# never became ready fails the run here, also when Terraform reported success because its
# state already held the template. Names the service and both revisions.
check_serving() {
  local service want failed=0
  for service in "${SERVICES[@]}"; do
    want="$TAG"
    [[ $service == web ]] && want="$WEB_TAG"
    serving "$service"
    if [[ $READY != "$CREATED" ]]; then
      echo "::error title=Not serving::$service: the latest revision $CREATED never became ready; $READY (image $READY_TAG) still serves all traffic." >&2
      failed=1
    elif [[ $READY_TAG != "$want" ]]; then
      echo "::error title=Not serving::$service: revision $READY (created $CREATED) serves image $READY_TAG, not this run's $want." >&2
      failed=1
    else
      echo "$service: revision $READY serves image $READY_TAG."
    fi
  done
  ((failed == 0)) || die "Not every service serves this run's images (above). $GITHUB_SHA is not deployed."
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
  serving web
  run_web="$READY_TAG"
  serving mcp
  run_mcp="$READY_TAG"
  serving worker
  run_worker="$READY_TAG"
  echo "Serving now: web:$run_web mcp:$run_mcp worker:$run_worker. This commit: web:$WEB_TAG mcp:$TAG worker:$TAG."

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

  echo "==> 4-check: each service serves this commit's image from its latest revision"
  check_serving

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
