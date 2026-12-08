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
#      and no service changes its image. Then a check, on Cloud Run, that the migrate job runs
#      the new worker image.
#   2. The migrate job, run to the end: migrations finish before any new code serves.
#   3. A full plan and apply with the new image tags: the services roll out. The run's last
#      Terraform step.
#   4. A check that each service's latest revision is ready, takes 100% of the traffic, and
#      runs this commit's image. A new revision that never starts keeps no traffic, and the
#      next apply sees no change; traffic pinned by hand to an older revision (a quick
#      rollback) would keep it too, but infra/services.tf routes all traffic to the latest
#      revision on every apply. So health alone could pass on old code, and this check fails
#      the run instead.
# Each plan is printed whole before it is applied, with refresh. An apply that Cloud Run refuses
# only because terraform-applier cannot read the image yet is planned and applied again, for a
# bounded time (plan_and_apply); any other failure stops the run. "The tags they run now" in
# step 1 are what each service serves: its template's tag once Cloud Run has settled on it,
# else the shoko-image-tag label of the revision that takes all its traffic (see serving_tag).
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

# The label infra/services.tf puts on each revision: the image tag it was made from. A revision
# records its image only as a digest (spec.containers[0].image is ...@sha256:..., the digest of
# a manifest under the tag's image index), so this label is how a revision's tag is read. A
# label is what the template said when the revision was made: an image changed by hand
# (`gcloud run deploy --image`) keeps the old label. Images change only through Terraform
# (this script, or infra/deploy.sh for bootstrap and incident recovery), and step 4 reads the
# template as well as the label.
IMAGE_TAG_LABEL=shoko-image-tag
TAG_RE='^[0-9a-f]{12}(-[0-9a-f]{6})?$'
REVISION_RE='^[a-z0-9-]+$'

# A field of a JSON document, or "" when it is missing.
field() { jq -r "($1) // \"\" | tostring" <<<"$2"; }

# The revision that takes all of a service's traffic: the one revision of status.traffic with
# a share above 0, at 100%. A target that follows the latest revision without a name is the
# latest ready one. "" when the traffic is split, or the answer cannot be read.
TRAFFIC_REVISION='
  [.status.traffic[]? | select((.percent // 0) > 0)
    | {percent, revision: (.revisionName // (if .latestRevision == true then $ready else "" end))}]
  | if length == 1 and .[0].percent == 100 then .[0].revision else "" end'

# Reads one service from Cloud Run and sets:
#   READY, CREATED    its latest ready and latest created revisions. After a rollout whose new
#                     revision never started, CREATED is that revision and READY the old one,
#                     and the provider still records the new template in the state, so the
#                     next plan shows no change (kb/research/cloud-run-failed-revision.md).
#   SERVING           the revision that takes 100% of the traffic ("" when it is split). Not
#                     READY after a rollback that pinned the traffic to an older revision.
#   SETTLED           true when Cloud Run has acted on the latest template
#                     (metadata.generation == status.observedGeneration), READY is CREATED,
#                     and SERVING is READY: what serves is what the template says.
#   TEMPLATE_TAG      the image tag of the service's template ("" if not a tag).
#   SERVING_LABEL     the IMAGE_TAG_LABEL of SERVING ("" if it has none).
#   STATE             all of the above, for the log.
serving() {
  local service="$1" described revision image generation observed
  described="$(gcloud run services describe "$service" --project "$GCP_PROJECT" --region "$GCP_REGION" --format=json)" ||
    die "Could not read the $service service from Cloud Run."
  READY="$(field .status.latestReadyRevisionName "$described")" &&
    CREATED="$(field .status.latestCreatedRevisionName "$described")" &&
    generation="$(field .metadata.generation "$described")" &&
    observed="$(field .status.observedGeneration "$described")" &&
    image="$(field '.spec.template.spec.containers[0].image' "$described")" ||
    die "Could not read the $service service as Cloud Run gave it."
  [[ $READY =~ $REVISION_RE && $CREATED =~ $REVISION_RE ]] ||
    die "The $service service has no ready revision or no created one (ready '${READY:0:100}', created '${CREATED:0:100}')."
  [[ $generation =~ ^[0-9]+$ && $observed =~ ^[0-9]+$ ]] ||
    die "The $service service has no generation or observed generation ('${generation:0:20}', '${observed:0:20}')."
  SERVING="$(jq -r --arg ready "$READY" "$TRAFFIC_REVISION" <<<"$described")" || SERVING=""
  [[ $SERVING =~ $REVISION_RE ]] || SERVING=""
  SETTLED=false
  [[ $READY == "$CREATED" && $SERVING == "$READY" && $generation == "$observed" ]] && SETTLED=true
  TEMPLATE_TAG=""
  [[ $image == */"$service":* ]] && TEMPLATE_TAG="${image##*:}"
  SERVING_LABEL=""
  if [[ -n $SERVING ]]; then
    revision="$(gcloud run revisions describe "$SERVING" --project "$GCP_PROJECT" --region "$GCP_REGION" --format=json)" ||
      die "Could not read the $service service's revision $SERVING."
    SERVING_LABEL="$(jq -r --arg k "$IMAGE_TAG_LABEL" '.metadata.labels[$k] // "" | tostring' <<<"$revision")" ||
      die "Could not read the labels of the $service service's revision $SERVING."
  fi
  STATE="ready $READY, created $CREATED, all traffic on '${SERVING:-split or unknown}', generation $generation, observed $observed, template tag '${TEMPLATE_TAG:0:40}', $IMAGE_TAG_LABEL of the serving revision '${SERVING_LABEL:0:40}'"
}

# The tag a service serves now, for step 1, in SERVING_TAG. When the service has settled
# (above), the template's tag. Otherwise (a rollout that never started, a template not yet
# acted on, or traffic pinned to an older revision) the label of the revision that takes all
# the traffic. Fails, before any plan, when that is not a commit tag: a split of the traffic,
# or a revision made before the label existed (infra/services.tf, PR #433).
serving_tag() {
  serving "$1"
  if [[ $SETTLED == true ]]; then
    SERVING_TAG="$TEMPLATE_TAG"
    [[ $SERVING_TAG =~ $TAG_RE ]] ||
      die "The $1 service's template runs an image whose tag is not a commit tag ($STATE). Nothing applied."
  else
    SERVING_TAG="$SERVING_LABEL"
    [[ $SERVING_TAG =~ $TAG_RE ]] ||
      die "What the $1 service serves is unknown: it has not settled on its template, and no single revision with a commit tag in $IMAGE_TAG_LABEL takes all its traffic ($STATE). Nothing applied."
  fi
}

# Step 4: each service has settled on this run's image. Its latest created revision is ready,
# takes 100% of the traffic, was made from the latest template, and both the template and the
# revision's label name this run's tag. A revision that never started, or traffic pinned to an
# older revision, fails the run here, also when Terraform reported success because its state
# already held the template.
check_serving() {
  local service want failed=0
  for service in "${SERVICES[@]}"; do
    want="$TAG"
    [[ $service == web ]] && want="$WEB_TAG"
    serving "$service"
    if [[ $READY != "$CREATED" ]]; then
      echo "::error title=Not serving::$service: the latest revision $CREATED never became ready ($STATE)." >&2
      failed=1
    elif [[ $SERVING != "$READY" ]]; then
      echo "::error title=Not serving::$service: the latest revision $READY does not take all the traffic ($STATE)." >&2
      failed=1
    elif [[ $SETTLED != true ]]; then
      echo "::error title=Not serving::$service: Cloud Run has not acted on the latest template ($STATE)." >&2
      failed=1
    elif [[ $TEMPLATE_TAG != "$want" || $SERVING_LABEL != "$want" ]]; then
      echo "::error title=Not serving::$service: revision $READY does not run this run's $want ($STATE)." >&2
      failed=1
    else
      echo "$service: revision $READY takes all the traffic and serves image $want."
    fi
  done
  ((failed == 0)) || die "Not every service serves this run's images (above). $GITHUB_SHA is not deployed."
}

# The one refusal an apply waits out (issue #448). Cloud Run checks that terraform-applier can
# read the image of every service and job it changes; the applier reads the `shoko` repository
# through a binding (infra/apply.tf, applier_image_read) that the first apply after it was
# added creates, before any Cloud Run change, and that IAM may take minutes to act on. So
# an apply whose every error is this 403, on a google_cloud_run_v2_service or _job, is planned
# and applied again after APPLY_WAIT_SECONDS, up to APPLY_WAITS times in the whole run, steps 1
# and 3 together: at least 10 minutes of waiting, all of it available to step 1, where the
# grant is new, past Google's "typically 2 minutes, potentially 7 minutes or longer"
# (https://docs.cloud.google.com/iam/docs/access-change-propagation). The budget is the run's,
# not each step's, so the job's worst case stays inside its timeout (terraform-apply.yml): a
# timeout that cancels an apply leaves the state lock held. Any other error, or this one mixed
# with any other, fails at once.
APPLY_WAIT_SECONDS=60
APPLY_WAITS=10
# Waits used so far by this run, across steps.
WAITED=0

# Terraform's error diagnostics in an apply's log, one per line: the address of the resource
# (after "with", "-" when none) and the error. Colour codes are removed first.
DIAGNOSTICS='
  /^╷/ { open = 1; error = ""; address = "-"; next }
  /^╵/ { if (open && error != "") print address "\t" error; open = 0; next }
  open && /^│ Error: / { error = substr($0, length("│ Error: ") + 1) }
  open && /^│   with [^ ]+,$/ { address = $3; sub(/,$/, "", address) }'

# The addresses Cloud Run refused, one per line, when every error in the log ($1) is that
# refusal; returns 1 (printing nothing) when any error is another, or none could be read.
image_read_refusals() {
  local log errors diagnostics address error refused=""
  local refusal="Error 403: Permission 'artifactregistry.repositories.downloadArtifacts' denied on resource '//artifactregistry.googleapis.com/projects/$GCP_PROJECT/locations/$GCP_REGION/repositories/shoko'"
  log="$(sed 's/\x1b\[[0-9;]*m//g' "$1")"
  errors="$(grep -c 'Error: ' <<<"$log")" || errors=0
  diagnostics="$(awk "$DIAGNOSTICS" <<<"$log")"
  [[ -n $diagnostics ]] || return 1
  # Every line that says "Error: " opens a diagnostic read above: none is left unread.
  (($(wc -l <<<"$diagnostics") == errors)) || return 1
  while IFS=$'\t' read -r address error; do
    [[ $address =~ ^google_cloud_run_v2_(service|job)\.[A-Za-z0-9_]+(\[[^]]+\])?$ ]] || return 1
    [[ $error == *"$refusal"* ]] || return 1
    refused+="$address"$'\n'
  done <<<"$diagnostics"
  printf '%s' "$refused"
}

# After a refusal, the new plan must change every resource Cloud Run refused. The provider
# writes the values of a refused update to the state (hashicorp/terraform-provider-google
# #22565, seen in production after run 47912134947); the plan's refresh reads the live
# resource back, so the change is planned again. A plan that does not change one means the
# refresh did not correct the state, and applying would report success for a resource never
# updated: fail instead. So every plan here refreshes; never -refresh=false.
replans_refused() {
  local plan="$1" refused="$2" missing
  missing="$(terraform -chdir="$INFRA" show -json "$plan" | jq -r --arg refused "$refused" '
    ($refused | split("\n") | map(select(. != ""))) as $want
    | [.resource_changes[]? | select(.change.actions != ["no-op"] and .change.actions != ["read"]) | .address] as $changed
    | $want - $changed | .[]')" ||
    die "Could not read the plan of $plan to check it changes what Cloud Run refused."
  [[ -z $missing ]] ||
    die "The new plan changes nothing on $(tr '\n' ' ' <<<"$missing")though Cloud Run refused its update: the state holds the refused values (hashicorp/terraform-provider-google#22565) and the refresh did not correct them. Applying would report success for a resource never updated. Stopped; nothing more applied."
}

plan_and_apply() {
  local step="$1" refused=""
  shift
  while true; do
    echo "==> $step: plan"
    terraform -chdir="$INFRA" plan -input=false -out="$WORK/$step.tfplan" "$@"
    [[ -z $refused ]] || replans_refused "$WORK/$step.tfplan" "$refused"
    echo "==> $step: apply"
    if terraform -chdir="$INFRA" apply -input=false "$WORK/$step.tfplan" 2>&1 | tee "$WORK/$step.log"; then
      return 0
    fi
    refused="$(image_read_refusals "$WORK/$step.log")" ||
      die "$step: the apply failed (above). Only Cloud Run's refusal to let terraform-applier read the image is retried, and this is not only that."
    ((WAITED < APPLY_WAITS)) ||
      die "$step: Cloud Run still refuses terraform-applier image read on the shoko repository after $((WAITED * APPLY_WAIT_SECONDS)) seconds of waiting in this run for the grant to act (infra/apply.tf, applier_image_read). Check that the binding exists and holds artifactregistry.repositories.downloadArtifacts; if Cloud Run names another permission, that is a new one to grant (issue #448)."
    WAITED=$((WAITED + 1))
    echo "::warning title=Waiting for image read::$step: Cloud Run refused terraform-applier image read (artifactregistry.repositories.downloadArtifacts on repository shoko) for $(tr '\n' ' ' <<<"$refused")while the grant propagates. Wait $WAITED of $APPLY_WAITS in this run: planning and applying again in $APPLY_WAIT_SECONDS seconds."
    sleep "$APPLY_WAIT_SECONDS"
  done
}

# After step 1: the migrate job runs this commit's worker image, read from Cloud Run, not the
# state. Step 1 changes it, and a change Cloud Run refused can stand in the state as if made
# (replans_refused). Without this, step 2 would run the last deploy's migrations and step 3
# roll out code on a schema it does not know. (Step 4 checks the services the same way.)
check_migrate_image() {
  local described image
  described="$(gcloud run jobs describe migrate --project "$GCP_PROJECT" --region "$GCP_REGION" --format=json)" ||
    die "Could not read the migrate job from Cloud Run. No migration ran and no service changed its image."
  image="$(field '(.spec.template.spec.template.spec.containers[0].image // .template.template.containers[0].image)' "$described")" ||
    die "Could not read the migrate job as Cloud Run gave it. No migration ran and no service changed its image."
  [[ $image == */worker:"$TAG" ]] ||
    die "After step 1 the migrate job runs '${image:0:200}', not this commit's worker:$TAG. No migration ran and no service changed its image."
  echo "The migrate job runs worker:$TAG."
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
  serving_tag web
  run_web="$SERVING_TAG"
  serving_tag mcp
  run_mcp="$SERVING_TAG"
  serving_tag worker
  run_worker="$SERVING_TAG"
  echo "Serving now: web:$run_web mcp:$run_mcp worker:$run_worker. This commit: web:$WEB_TAG mcp:$TAG worker:$TAG."

  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT

  plan_and_apply 1-infrastructure \
    -var "web_image_tag=$run_web" -var "mcp_image_tag=$run_mcp" -var "worker_image_tag=$run_worker" \
    -var "migrate_image_tag=$TAG"
  check_migrate_image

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
