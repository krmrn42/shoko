/**
 * Issue #326 part 2: a merge to main applies all of infra/, from terraform-apply.yml only, as
 * terraform-applier, with no -target; migrations run before any service serves a new image;
 * and a commit that is not what main ships now applies nothing.
 *
 * infra/ci-apply.sh runs here against stand-ins for gh, terraform, gcloud and sleep on PATH,
 * which record every call. Then the workflows and Terraform are read for the rules that keep the
 * apply job's inputs out of reach of code outside .github/CODEOWNERS (PR #340, reviewer M1).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../src/index";
import {
  configAt,
  deployedRef,
  fileAt,
  AFTER_APPLY,
  copyInfra,
  evaluateInfra,
  type Infra,
  mountedEnv,
  pluginCacheDir,
  repoRoot,
  SECRET_CONTENTS,
  SERVICES,
  startErrors,
  UNKNOWN,
} from "./terraform-env";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
/** The text without its whole-line comments (YAML and shell). */
const code = (text: string) =>
  text
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

const SHA = "a".repeat(40);
const TIP = "b".repeat(40);
const RUNNING = { web: "31ff9af86144-60f3be", mcp: "31ff9af86144", worker: "31ff9af86144" };
/** A revision's image as Cloud Run records it: a digest, never the tag. */
const DIGEST = "e".repeat(64);

/** One stand-in for gh, terraform and gcloud: logs its name and arguments, answers from env. */
const STUB = `#!/usr/bin/env bash
name="$(basename "$0")"
printf '%s %s\\n' "$name" "$*" >> "$STUB_CALLS"
case "$name" in
  gh)
    [ -n "\${STUB_GH_FAIL:-}" ] && exit 1
    case "$*" in
      *commits/main*) echo "$STUB_TIP" ;;
      *"compare/$STUB_EXPECT_COMPARE") cat "$STUB_COMPARE" ;;
      *compare/*) echo "not the compare the guard needs: $*" >&2; exit 1 ;;
    esac ;;
  terraform)
    case "$*" in
      *console*)
        q="$(cat)"
        case "$q" in
          *web_public_url*) echo '"https://stillshoko.com"' ;;
          *mcp_public_url*) echo '"https://mcp.stillshoko.com"' ;;
        esac ;;
      *" show -json "*) cat "$STUB_PLAN_JSON" ;;
      *" apply "*)
        n="$(grep -c ' apply ' "$STUB_CALLS")"
        [ "$n" = "\${STUB_FAIL_APPLY:-0}" ] && { echo "Error: apply failed" >&2; exit 1; }
        # STUB_REFUSE_APPLIES: the applies (1 is the first) that print STUB_REFUSAL and fail.
        case " \${STUB_REFUSE_APPLIES:-} " in *" $n "*) echo "Applying..."; cat "$STUB_REFUSAL" >&2; exit 1 ;; esac
        echo "Apply complete!" ;;
      *" plan "*) echo "Plan: 0 to add, 1 to change, 0 to destroy." ;;
    esac ;;
  gcloud)
    case "$*" in
      # Cloud Run, in the shapes gcloud's v1 describe gives in production (read by release,
      # 2026-12-07): the service's template names the image by tag; a revision names it only by
      # digest, and carries the tag in its shoko-image-tag label. Before step 3 each service
      # serves <svc>-old on its running tag, settled (ready = created, generation = observed);
      # after it, <svc>-new on this run's tag; all traffic goes to the latest ready revision.
      # STUB_{BEFORE,AFTER}_{READY,CREATED,TEMPLATE,OBSERVED,TRAFFIC}_<svc> change that
      # (TRAFFIC: status.traffic as JSON); STUB_LABEL_<revision with _> sets a revision's label,
      # and set to "" removes it.
      *"services describe "*)
        up="$(echo "$4" | tr a-z A-Z)"
        if [ "$(grep -c ' apply ' "$STUB_CALLS")" -ge 2 ]; then
          p=STUB_AFTER_; dr="$4-new"; dt="STUB_NEW_$up"; gen=6
        else
          p=STUB_BEFORE_; dr="$4-old"; dt="STUB_RUN_$up"; gen=5
        fi
        r="\${p}READY_$4"; c="\${p}CREATED_$4"; t="\${p}TEMPLATE_$4"; o="\${p}OBSERVED_$4"; f="\${p}TRAFFIC_$4"
        ready="\${!r:-$dr}"; created="\${!c:-$ready}"; tag="\${!t:-\${!dt}}"; observed="\${!o:-$gen}"
        traffic="\${!f:-$(printf '[{"latestRevision":true,"percent":100,"revisionName":"%s"}]' "$ready")}"
        printf '{"metadata":{"name":"%s","generation":%s},"spec":{"template":{"spec":{"containers":[{"image":"us-central1-docker.pkg.dev/stillshoko/shoko/%s:%s"}]}}},"status":{"observedGeneration":%s,"latestReadyRevisionName":"%s","latestCreatedRevisionName":"%s","traffic":%s}}\n' "$4" "$gen" "$4" "$tag" "$observed" "$ready" "$created" "$traffic" ;;
      *"revisions describe "*)
        svc="\${4%-*}"; up="$(echo "$svc" | tr a-z A-Z)"; l="STUB_LABEL_\${4//-/_}"
        case "$4" in *-old) d="STUB_RUN_$up" ;; *) d="STUB_NEW_$up" ;; esac
        label="\${!l-\${!d}}"
        if [ -n "$label" ]; then
          labels="$(printf '{"serving.knative.dev/service":"%s","shoko-image-tag":"%s"}' "$svc" "$label")"
        else
          labels="$(printf '{"serving.knative.dev/service":"%s"}' "$svc")"
        fi
        image="us-central1-docker.pkg.dev/stillshoko/shoko/$svc@sha256:${DIGEST}"
        printf '{"metadata":{"name":"%s","labels":%s},"spec":{"containers":[{"image":"%s"}]},"status":{"imageDigest":"%s"}}\n' "$4" "$labels" "$image" "$image" ;;
      # The migrate job, in gcloud's v1 shape, on STUB_MIGRATE_TAG (default: this run's tag).
      *"jobs describe migrate "*)
        printf '{"apiVersion":"run.googleapis.com/v1","kind":"Job","metadata":{"name":"migrate"},"spec":{"template":{"spec":{"taskCount":1,"template":{"spec":{"containers":[{"image":"us-central1-docker.pkg.dev/stillshoko/shoko/worker:%s"}]}}}}}}\\n' "\${STUB_MIGRATE_TAG-$STUB_NEW_WORKER}" ;;
      *"jobs execute migrate"*) [ -n "\${STUB_FAIL_MIGRATE:-}" ] && exit 1; echo "Execution migrate-x completed." ;;
    esac ;;
esac
`;

const ESC = "\u001b";
const BAR = `${ESC}[31m│${ESC}[0m ${ESC}[0m`;
/**
 * One Terraform error diagnostic, byte for byte as the apply job of Deploy run 47912134947
 * printed it (colour codes included), for the resource at `address`.
 */
function diagnostic(address: string, error: string) {
  return [
    `${ESC}[31m╷${ESC}[0m${ESC}[0m`,
    `${BAR}${ESC}[1m${ESC}[31mError: ${ESC}[0m${ESC}[0m${ESC}[1m${error}${ESC}[0m`,
    BAR,
    `${BAR}${ESC}[0m  with ${address},`,
    `${BAR}  on services.tf line 227, in resource "google_cloud_run_v2_service" "svc":`,
    `${BAR}  227: resource "google_cloud_run_v2_service" "svc" ${ESC}[4m{${ESC}[0m${ESC}[0m`,
    BAR,
    `${ESC}[31m╵${ESC}[0m${ESC}[0m`,
    "",
  ].join("\n");
}
/** Cloud Run's 403 when the caller cannot read the image, as run 47912134947 got it. */
const denied = (
  kind: "Job" | "Service",
  name: string,
  permission = "artifactregistry.repositories.downloadArtifacts",
  repository = "projects/stillshoko/locations/us-central1/repositories/shoko",
) =>
  `Error updating ${kind} "projects/stillshoko/locations/us-central1/${kind === "Job" ? "jobs" : "services"}/${name}": googleapi: Error 403: Permission '${permission}' denied on resource '//artifactregistry.googleapis.com/${repository}' (or it may not exist). Remediate access with this Troubleshooter URL or share it with your administrator - https://console.cloud.google.com/iam-admin/troubleshooter/summary;errorId=CiQwMWEy%!D(MISSING) .`;
/** The resources run 47912134947's step 1 was refused. */
const REFUSED = [
  "google_cloud_run_v2_job.migrate[0]",
  'google_cloud_run_v2_service.svc["worker"]',
  'google_cloud_run_v2_service.svc["mcp"]',
  'google_cloud_run_v2_service.svc["web"]',
];
const IMAGE_READ_REFUSED = [
  diagnostic(REFUSED[0]!, denied("Job", "migrate")),
  diagnostic(REFUSED[1]!, denied("Service", "worker")),
  diagnostic(REFUSED[2]!, denied("Service", "mcp")),
  diagnostic(REFUSED[3]!, denied("Service", "web")),
].join("");
/** A plan (terraform show -json) that changes these resources and leaves one other as it is. */
const planChanging = (addresses: string[], unchanged: string[] = []) => ({
  resource_changes: [
    ...addresses.map((address) => ({ address, change: { actions: ["update"] } })),
    ...unchanged.map((address) => ({ address, change: { actions: ["no-op"] } })),
    { address: 'google_project_service.api["run.googleapis.com"]', change: { actions: ["no-op"] } },
  ],
});

interface Compare {
  status: string;
  files?: Array<{ filename: string; previous_filename?: string }>;
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(
  mode: "guard" | "tags" | "apply",
  options: {
    sha?: string;
    tip?: string;
    compare?: Compare;
    /** The compare's body as text, for answers that are not well-formed. */
    compareRaw?: string;
    /** What a refused apply prints (STUB_REFUSE_APPLIES), as Terraform prints it. */
    refusal?: string;
    /** terraform show -json of every plan. */
    plan?: { resource_changes: Array<{ address: string; change: { actions: string[] } }> };
    env?: Record<string, string>;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "ci-apply-"));
  dirs.push(dir);
  const bin = join(dir, "bin");
  const infra = join(dir, "infra");
  mkdirSync(bin);
  mkdirSync(infra);
  // A copy, so the script's own directory (where Terraform would run) is not the checkout's.
  copyFileSync(new URL("infra/ci-apply.sh", root), join(infra, "ci-apply.sh"));
  // sleep too: a wait is recorded, and takes no time.
  for (const name of ["gh", "terraform", "gcloud", "sleep"]) {
    writeFileSync(join(bin, name), STUB);
    chmodSync(join(bin, name), 0o755);
  }
  const calls = join(dir, "calls");
  const output = join(dir, "output");
  const compare = join(dir, "compare.json");
  const refusal = join(dir, "refusal.txt");
  const plan = join(dir, "plan.json");
  writeFileSync(refusal, options.refusal ?? IMAGE_READ_REFUSED);
  writeFileSync(plan, JSON.stringify(options.plan ?? planChanging(REFUSED)));
  writeFileSync(calls, "");
  writeFileSync(output, "");
  writeFileSync(
    compare,
    options.compareRaw ?? JSON.stringify(options.compare ?? { status: "identical", files: [] }),
  );
  const result = spawnSync("bash", [join(infra, "ci-apply.sh"), mode], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      GITHUB_SHA: options.sha ?? SHA,
      GITHUB_REPOSITORY: "krmrn42/shoko",
      GITHUB_OUTPUT: output,
      GH_TOKEN: "token",
      GCP_PROJECT: "stillshoko",
      GCP_REGION: "us-central1",
      STUB_CALLS: calls,
      STUB_TIP: options.tip ?? SHA,
      STUB_COMPARE: compare,
      STUB_REFUSAL: refusal,
      STUB_PLAN_JSON: plan,
      // GitHub's compare is base...head: this run's commit, then main's tip.
      STUB_EXPECT_COMPARE: `${options.sha ?? SHA}...${options.tip ?? SHA}`,
      STUB_RUN_WEB: RUNNING.web,
      STUB_RUN_MCP: RUNNING.mcp,
      STUB_RUN_WORKER: RUNNING.worker,
      STUB_NEW_WEB: `${(options.sha ?? SHA).slice(0, 12)}-60f3be`,
      STUB_NEW_MCP: (options.sha ?? SHA).slice(0, 12),
      STUB_NEW_WORKER: (options.sha ?? SHA).slice(0, 12),
      ...options.env,
    },
  });
  const log = readFileSync(calls, "utf8").trim().split("\n").filter(Boolean);
  return {
    status: result.status,
    out: result.stdout + result.stderr,
    calls: log,
    output: readFileSync(output, "utf8"),
    /** Terraform plans and applies, and the migrate job's execution, in order. */
    steps: log.filter((c) => /^terraform (-chdir=\S+ )?(plan|apply)|jobs execute migrate/.test(c)),
  };
}

const terraformCalls = (calls: string[]) => calls.filter((c) => c.startsWith("terraform "));

describe("infra/ci-apply.sh apply", () => {
  it("applies everything but the images, runs migrations, then applies the images", () => {
    const r = run("apply");
    expect(r.status, r.out).toBe(0);
    const tag = SHA.slice(0, 12);
    // The web tag carries a hash of the public URLs: the same suffix production's web runs.
    const webTag = `${tag}-60f3be`;
    expect(r.steps).toHaveLength(5);
    const [plan1, apply1, migrate, plan3, apply3] = r.steps as [
      string,
      string,
      string,
      string,
      string,
    ];
    // 1. Every change with the services on the tags they run, and the migrate job on the new one.
    expect(plan1).toMatch(/ plan /);
    expect(plan1).toContain(`-var web_image_tag=${RUNNING.web}`);
    expect(plan1).toContain(`-var mcp_image_tag=${RUNNING.mcp}`);
    expect(plan1).toContain(`-var worker_image_tag=${RUNNING.worker}`);
    expect(plan1).toContain(`-var migrate_image_tag=${tag}`);
    expect(apply1).toMatch(/ apply -input=false \S+1-infrastructure\.tfplan$/);
    // 2. Migrations, to the end.
    expect(migrate).toBe(
      "gcloud run jobs execute migrate --project stillshoko --region us-central1 --wait",
    );
    // 3. The new tags everywhere: the last Terraform step.
    expect(plan3).toContain(`-var web_image_tag=${webTag}`);
    expect(plan3).toContain(`-var mcp_image_tag=${tag}`);
    expect(plan3).toContain(`-var worker_image_tag=${tag}`);
    expect(plan3).toContain(`-var migrate_image_tag=${tag}`);
    expect(apply3).toMatch(/ apply -input=false \S+3-images\.tfplan$/);
    expect(terraformCalls(r.calls).at(-1)).toBe(apply3);
    // Every plan is computed with refresh, and nothing is targeted.
    for (const call of terraformCalls(r.calls)) {
      expect(call).not.toMatch(/-target|-refresh=false|-refresh-only/);
    }
    // main's tip was read before any Terraform ran.
    expect(r.calls.findIndex((c) => c.includes("commits/main"))).toBeLessThan(
      r.calls.findIndex((c) => c.startsWith("terraform ")),
    );
    expect(r.output).toBe("applied=true\n");
  });

  it("refuses an older commit of main (a re-run, or a run a newer merge overtook) before Terraform", () => {
    const r = run("apply", {
      tip: TIP,
      compare: {
        status: "ahead",
        files: [{ filename: "kb/infra.md" }, { filename: "infra/iam.tf" }],
      },
    });
    expect(r.status, r.out).toBe(0);
    expect(terraformCalls(r.calls)).toEqual([]);
    expect(r.calls.filter((c) => c.startsWith("gcloud "))).toEqual([]);
    expect(r.out).toContain("::warning title=Not applied::");
    expect(r.out).toContain(SHA);
    expect(r.out).toContain(TIP);
    expect(r.out).toContain("infra/iam.tf");
    expect(r.output).toBe("applied=false\n");
  });

  it("applies a commit when main has moved on only by paths that ship nothing", () => {
    const r = run("apply", {
      tip: TIP,
      compare: {
        status: "ahead",
        files: [
          { filename: "kb/lead/log.md" },
          { filename: ".claude/agents/release.md" },
          { filename: "CLAUDE.md" },
          { filename: "README.md" },
        ],
      },
    });
    expect(r.status, r.out).toBe(0);
    expect(r.steps).toHaveLength(5);
    expect(r.output).toBe("applied=true\n");
  });

  it.each<[string, Compare]>([
    [
      "a file moved out of a shipping path",
      { status: "ahead", files: [{ filename: "kb/x.tf", previous_filename: "infra/x.tf" }] },
    ],
    [
      "a path that only starts like one that ships nothing",
      { status: "ahead", files: [{ filename: "kbx/a.md" }, { filename: "README.md.sh" }] },
    ],
    ["main not after the commit", { status: "diverged", files: [{ filename: "kb/a.md" }] }],
    ["GitHub gave no list of files", { status: "ahead" }],
    ["main behind the commit", { status: "behind", files: [] }],
    [
      "too many files to check",
      {
        status: "ahead",
        files: Array.from({ length: 300 }, (_, i) => ({ filename: `kb/${i}.md` })),
      },
    ],
  ])("refuses when %s", (_, compare) => {
    const r = run("apply", { tip: TIP, compare });
    expect(r.status, r.out).toBe(0);
    expect(terraformCalls(r.calls)).toEqual([]);
    expect(r.output).toBe("applied=false\n");
  });

  // Fails closed: any answer the guard cannot read refuses, whatever it printed before.
  it.each([
    [
      "a file entry that is not an object",
      '{"status":"ahead","files":[{"filename":"kb/a.md"},"apps/web/x.ts"]}',
    ],
    [
      "a file entry without a name",
      '{"status":"ahead","files":[{"filename":"kb/a.md"},{"status":"added"}]}',
    ],
    [
      "a name that is not a string",
      '{"status":"ahead","files":[{"filename":"kb/a.md"},{"filename":7}]}',
    ],
    ["an answer that is not JSON", '{"status":"ahead","files":[{"filename":"kb/a.md"}'],
    ["an empty answer", ""],
  ])("refuses, before Terraform, on %s", (_, compareRaw) => {
    const r = run("apply", { tip: TIP, compareRaw });
    expect(r.status, r.out).toBe(0);
    expect(terraformCalls(r.calls)).toEqual([]);
    expect(r.output).toBe("applied=false\n");
    expect(r.out).toContain("::warning title=Not applied::");
    const g = run("guard", { tip: TIP, compareRaw });
    expect(g.output).toBe("go=false\n");
  });

  it("compares this run's commit with main's tip, in that order", () => {
    const r = run("guard", {
      tip: TIP,
      compare: { status: "ahead", files: [{ filename: "kb/a.md" }] },
    });
    expect(r.output).toBe("go=true\n");
    expect(r.calls).toContain(`gh api repos/krmrn42/shoko/compare/${SHA}...${TIP}`);
  });

  it("fails, applying nothing, when main's tip cannot be read", () => {
    const r = run("apply", { env: { STUB_GH_FAIL: "1" } });
    expect(r.status).not.toBe(0);
    expect(terraformCalls(r.calls)).toEqual([]);
    expect(r.out).toContain("Nothing applied");
  });

  it.each(["", "not-a-sha", "A".repeat(40), `${SHA}\n`])(
    "fails, applying nothing, when GITHUB_SHA is %j",
    (sha) => {
      const r = run("apply", { sha });
      expect(r.status).not.toBe(0);
      expect(r.calls).toEqual([]);
    },
  );

  it.each(["latest", "31ff9af86144;rm -rf", "31ff9af86144-60f3be-x", ""])(
    "fails before any plan when a service runs a tag like %j",
    (tag) => {
      const r = run("apply", { env: { STUB_RUN_MCP: tag } });
      expect(r.status).not.toBe(0);
      expect(r.steps).toEqual([]);
    },
  );

  it("runs no migration and changes no image when the infrastructure apply fails", () => {
    const r = run("apply", { env: { STUB_FAIL_APPLY: "1" } });
    expect(r.status).not.toBe(0);
    expect(r.steps).toHaveLength(2);
    expect(r.steps.some((c) => c.includes("jobs execute"))).toBe(false);
    expect(r.output).toBe("");
  });

  it("checks, after the images, that each service serves this run's image from its latest revision", () => {
    const r = run("apply");
    expect(r.status, r.out).toBe(0);
    const apply3 = r.calls.findIndex((c) => / apply -input=false \S+3-images\.tfplan$/.test(c));
    expect(apply3).toBeGreaterThan(0);
    const checked = r.calls
      .slice(apply3 + 1)
      .filter((c) => c.startsWith("gcloud run services describe"))
      .map((c) => c.split(" ")[4]);
    expect(checked).toEqual(["web", "mcp", "worker"]);
    expect(r.out).toContain(
      "worker: revision worker-new takes all the traffic and serves image aaaaaaaaaaaa.",
    );
  });

  it("passes a re-run of a deployed commit, whose tags were pushed again with other digests", () => {
    // The services already run this commit's tags; step 3 changes nothing. Step 4 compares tags
    // (template and label), never a revision's digest with the registry's.
    const tag = SHA.slice(0, 12);
    const r = run("apply", {
      env: { STUB_RUN_WEB: `${tag}-60f3be`, STUB_RUN_MCP: tag, STUB_RUN_WORKER: tag },
    });
    expect(r.status, r.out).toBe(0);
    expect(r.steps[0]).toContain(`-var web_image_tag=${tag}-60f3be`);
    expect(r.out).toContain(
      `web: revision web-new takes all the traffic and serves image ${tag}-60f3be.`,
    );
    expect(r.calls.some((c) => c.startsWith("gcloud artifacts"))).toBe(false);
  });

  it("takes a traffic target that follows the latest revision, unnamed, as the latest ready one", () => {
    const latest = '[{"latestRevision":true,"percent":100}]';
    const r = run("apply", {
      env: { STUB_BEFORE_TRAFFIC_web: latest, STUB_AFTER_TRAFFIC_web: latest },
    });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("web: revision web-new takes all the traffic");
  });

  it.each<[string, Record<string, string>, string]>([
    [
      // A failed rollout: Cloud Run keeps the old revision serving, and the provider's state
      // has the new template, so the apply after it plans no change and succeeds.
      "a service's new revision never became ready, though Terraform applied",
      {
        STUB_AFTER_READY_worker: "worker-old",
        STUB_AFTER_CREATED_worker: "worker-new",
        STUB_LABEL_worker_old: RUNNING.worker,
      },
      "worker: the latest revision worker-new never became ready (ready worker-old, created worker-new, all traffic on 'worker-old',",
    ],
    [
      // A rollback pinned the traffic, and the new revision is ready but serves no one.
      "the latest revision does not take all the traffic (a pinned rollback)",
      {
        STUB_AFTER_TRAFFIC_web:
          '[{"revisionName":"web-old","percent":100},{"latestRevision":true,"percent":0,"revisionName":"web-new"}]',
      },
      "web: the latest revision web-new does not take all the traffic (ready web-new, created web-new, all traffic on 'web-old',",
    ],
    [
      "the traffic is split",
      {
        STUB_AFTER_TRAFFIC_mcp:
          '[{"revisionName":"mcp-old","percent":10},{"revisionName":"mcp-new","percent":90}]',
      },
      "mcp: the latest revision mcp-new does not take all the traffic (ready mcp-new, created mcp-new, all traffic on 'split or unknown',",
    ],
    [
      "Cloud Run has not acted on the latest template",
      { STUB_AFTER_OBSERVED_worker: "5" },
      "worker: Cloud Run has not acted on the latest template (ready worker-new, created worker-new, all traffic on 'worker-new', generation 6, observed 5,",
    ],
    [
      "the template names another image",
      { STUB_AFTER_TEMPLATE_mcp: "cccccccccccc" },
      "mcp: revision mcp-new does not run this run's aaaaaaaaaaaa (ready mcp-new, created mcp-new, all traffic on 'mcp-new', generation 6, observed 6, template tag 'cccccccccccc', shoko-image-tag of the serving revision 'aaaaaaaaaaaa')",
    ],
    [
      "the serving revision was made from another image",
      { STUB_LABEL_mcp_new: "cccccccccccc" },
      "template tag 'aaaaaaaaaaaa', shoko-image-tag of the serving revision 'cccccccccccc')",
    ],
    [
      "the serving revision has no image tag label",
      { STUB_LABEL_web_new: "" },
      "web: revision web-new does not run this run's aaaaaaaaaaaa-60f3be",
    ],
  ])("fails the run when %s", (_, env, message) => {
    const r = run("apply", { env });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(message);
    expect(r.out).toContain("is not deployed");
    expect(r.output).toBe("");
  });

  it("reads the label infra/services.tf puts on every revision, whose traffic all goes to the latest", () => {
    const key = /^IMAGE_TAG_LABEL=([a-z-]+)$/m.exec(read("infra/ci-apply.sh"))?.[1];
    expect(key).toBe("shoko-image-tag");
    const svc = code(read("infra/services.tf"));
    const service = svc.slice(svc.indexOf('resource "google_cloud_run_v2_service" "svc"'));
    expect(service.slice(0, service.indexOf("containers {"))).toMatch(
      new RegExp(`labels = \\{[^}]*\\n\\s+"${key}"\\s+= each\\.value\\.tag\\n[^}]*\\}`),
    );
    // A rollback that pinned the traffic does not outlive the next apply (reviewer M2).
    expect(service.slice(0, service.indexOf("\n}\n"))).toMatch(
      /\n {2}traffic \{\n {4}type {4}= "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"\n {4}percent = 100\n {2}\}\n/,
    );
  });

  it("runs step 1 on the template's tags once Cloud Run has settled on it, labelled revision or not", () => {
    // Revisions made before the label existed have none; production's are such today.
    const r = run("apply", {
      env: { STUB_LABEL_web_old: "", STUB_LABEL_mcp_old: "", STUB_LABEL_worker_old: "" },
    });
    expect(r.status, r.out).toBe(0);
    const plan1 = r.steps[0]!;
    expect(plan1).toContain(`-var web_image_tag=${RUNNING.web}`);
    expect(plan1).toContain(`-var mcp_image_tag=${RUNNING.mcp}`);
    expect(plan1).toContain(`-var worker_image_tag=${RUNNING.worker}`);
  });

  it.each<[string, Record<string, string>]>([
    [
      "a rollout that never started (created is not ready)",
      { STUB_BEFORE_CREATED_worker: "worker-failed", STUB_BEFORE_TEMPLATE_worker: "dddddddddddd" },
    ],
    [
      "a template Cloud Run has not acted on",
      { STUB_BEFORE_OBSERVED_worker: "4", STUB_BEFORE_TEMPLATE_worker: "dddddddddddd" },
    ],
    [
      "a rollback that pinned the traffic to an older revision",
      {
        STUB_BEFORE_TRAFFIC_worker: '[{"revisionName":"worker-pinned","percent":100}]',
        STUB_LABEL_worker_pinned: "cccccccccccc",
        STUB_BEFORE_TEMPLATE_worker: "dddddddddddd",
      },
    ],
  ])("runs step 1 on the label of the revision that takes the traffic after %s", (name, env) => {
    const r = run("apply", { env });
    expect(r.status, r.out).toBe(0);
    const want = name.includes("pinned") ? "cccccccccccc" : RUNNING.worker;
    const from = name.includes("pinned") ? "worker-pinned" : "worker-old";
    expect(r.steps[0]).toContain(`-var worker_image_tag=${want}`);
    expect(r.steps[0]).not.toContain("dddddddddddd");
    expect(r.calls).toContain(
      `gcloud run revisions describe ${from} --project stillshoko --region us-central1 --format=json`,
    );
  });

  it.each<[string, Record<string, string>]>([
    [
      "the revision that takes the traffic has no image tag label",
      { STUB_BEFORE_CREATED_worker: "worker-failed", STUB_LABEL_worker_old: "" },
    ],
    [
      "that revision's label is not a commit tag",
      { STUB_BEFORE_CREATED_worker: "worker-failed", STUB_LABEL_worker_old: "latest" },
    ],
    [
      "the traffic is split",
      {
        STUB_BEFORE_TRAFFIC_worker:
          '[{"revisionName":"worker-old","percent":50},{"revisionName":"worker-older","percent":50}]',
      },
    ],
  ])("fails before any plan when what serves is unsettled and %s", (_, env) => {
    const r = run("apply", { env });
    expect(r.status).not.toBe(0);
    expect(r.steps).toEqual([]);
    expect(r.out).toContain(
      "What the worker service serves is unknown: it has not settled on its template, and no single revision with a commit tag in shoko-image-tag takes all its traffic (ready worker-old, created worker-",
    );
    expect(r.out).toContain("Nothing applied");
  });

  it("changes no image when the migrations fail", () => {
    const r = run("apply", { env: { STUB_FAIL_MIGRATE: "1" } });
    expect(r.status).not.toBe(0);
    expect(r.steps).toHaveLength(3);
    expect(r.steps.at(-1)).toContain("jobs execute migrate");
  });
});

/**
 * Issue #448: Cloud Run checks that terraform-applier can read the image of every service and job
 * it changes. The grant (infra/apply.tf, applier_image_read) is created in the same apply that
 * first needs it, and IAM takes minutes to act, so an apply refused only for that is planned and
 * applied again, for a bounded time. Anything else fails at once.
 */
describe("infra/ci-apply.sh while terraform-applier's image read propagates", () => {
  const script = read("infra/ci-apply.sh");
  const setting = (name: string) => Number(new RegExp(`^${name}=(\\d+)$`, "m").exec(script)?.[1]);
  const WAIT = setting("APPLY_WAIT_SECONDS");
  const WAITS = setting("APPLY_WAITS");
  const sleeps = (calls: string[]) => calls.filter((c) => c.startsWith("sleep "));

  it("the whole run's worst case, waits of both steps included, fits inside the apply job's timeout", () => {
    // At least 10 minutes of waiting, all of it available to step 1.
    expect(WAIT * WAITS).toBeGreaterThanOrEqual(600);
    const timeout = Number(
      /^ {4}timeout-minutes: (\d+)$/m.exec(read(".github/workflows/terraform-apply.yml"))?.[1],
    );
    const migrateTimeout = Number(/^\s+timeout\s+= "(\d+)s"$/m.exec(read("infra/migrate.tf"))?.[1]);
    expect(migrateTimeout).toBeGreaterThan(0);
    // The run's worst case, in seconds. The waits are the run's budget, not each step's (the
    // tests below). Each wait is followed by one more plan and apply: a minute each, where run
    // 47912134947 took 13 s to plan and seconds to be refused; plus the two that succeed.
    // Then the migrate job to its timeout, and 10 minutes for the rest: sign-in, init, reading
    // Cloud Run, the rollouts of steps 1 and 3, step 4.
    const worst = WAIT * WAITS + (WAITS + 2) * 60 + migrateTimeout + 10 * 60;
    expect(worst).toBeLessThanOrEqual(timeout * 60);
  });

  it("shares the budget of waits between steps 1 and 3", () => {
    // Six waits in step 1, then step 3 refused until the run's budget is spent.
    const step1 = [1, 2, 3, 4, 5, 6];
    const step3 = Array.from({ length: WAITS }, (_, i) => 8 + i);
    const r = run("apply", { env: { STUB_REFUSE_APPLIES: [...step1, ...step3].join(" ") } });
    expect(r.status).not.toBe(0);
    expect(sleeps(r.calls)).toHaveLength(WAITS);
    expect(r.out).toContain(`Wait ${WAITS} of ${WAITS} in this run`);
    expect(r.out).toContain(
      `3-images: Cloud Run still refuses terraform-applier image read on the shoko repository after ${WAIT * WAITS} seconds of waiting in this run`,
    );
    expect(r.output).toBe("");
    // The same six in step 1 and the four left in step 3 pass.
    const fits = run("apply", {
      env: {
        STUB_REFUSE_APPLIES: [...step1, ...step3.slice(0, WAITS - step1.length)].join(" "),
      },
    });
    expect(fits.status, fits.out).toBe(0);
    expect(sleeps(fits.calls)).toHaveLength(WAITS);
  });

  it("plans and applies again after a refusal that clears, then deploys", () => {
    const r = run("apply", { env: { STUB_REFUSE_APPLIES: "1 2" } });
    expect(r.status, r.out).toBe(0);
    // Step 1 three times (plan, apply), then the migrations and step 3.
    expect(r.steps.map((c) => / (plan|apply|migrate) ?/.exec(c)![1])).toEqual([
      "plan",
      "apply",
      "plan",
      "apply",
      "plan",
      "apply",
      "migrate",
      "plan",
      "apply",
    ]);
    for (const plan of r.steps.filter((c) => / plan /.test(c)).slice(0, 3)) {
      expect(plan).toContain(`-var worker_image_tag=${RUNNING.worker}`);
      expect(plan).toContain(`-var migrate_image_tag=${SHA.slice(0, 12)}`);
      // A new plan, refreshed: it reads back what Cloud Run refused (provider #22565).
      expect(plan).not.toMatch(/-refresh=false|-target/);
    }
    expect(sleeps(r.calls)).toEqual([`sleep ${WAIT}`, `sleep ${WAIT}`]);
    // Each new plan is checked to change what was refused, before it is applied.
    const shows = r.calls.flatMap((c, i) => (/ show -json /.test(c) ? [i] : []));
    expect(shows).toHaveLength(2);
    expect(r.out).toContain(
      `::warning title=Waiting for image read::1-infrastructure: Cloud Run refused terraform-applier image read (artifactregistry.repositories.downloadArtifacts on repository shoko) for ${REFUSED.join(" ")} while the grant propagates. Wait 1 of ${WAITS}`,
    );
    expect(r.out).toContain("Wait 2 of");
    expect(r.output).toBe("applied=true\n");
  });

  it("also waits in step 3", () => {
    const r = run("apply", { env: { STUB_REFUSE_APPLIES: "2" } });
    expect(r.status, r.out).toBe(0);
    expect(sleeps(r.calls)).toHaveLength(1);
    expect(r.out).toContain("3-images: Cloud Run refused terraform-applier image read");
    expect(r.output).toBe("applied=true\n");
  });

  it("fails when the refusal outlasts the bound, having run no migration", () => {
    const every = Array.from({ length: WAITS + 1 }, (_, i) => i + 1).join(" ");
    const r = run("apply", { env: { STUB_REFUSE_APPLIES: every } });
    expect(r.status).not.toBe(0);
    expect(sleeps(r.calls)).toHaveLength(WAITS);
    expect(r.steps.filter((c) => / apply /.test(c))).toHaveLength(WAITS + 1);
    expect(r.steps.some((c) => c.includes("jobs execute"))).toBe(false);
    expect(r.out).toContain(
      `1-infrastructure: Cloud Run still refuses terraform-applier image read on the shoko repository after ${WAIT * WAITS} seconds`,
    );
    expect(r.output).toBe("");
  });

  it.each<[string, string]>([
    [
      "another permission",
      diagnostic(
        REFUSED[0]!,
        denied("Job", "migrate", "artifactregistry.repositories.uploadArtifacts"),
      ),
    ],
    [
      "image read on another repository",
      diagnostic(
        REFUSED[0]!,
        denied(
          "Job",
          "migrate",
          undefined,
          "projects/other/locations/us-central1/repositories/shoko",
        ),
      ),
    ],
    [
      "the refusal on a resource that is not a Cloud Run service or job",
      diagnostic('google_secret_manager_secret.s["database-url"]', denied("Service", "worker")),
    ],
    [
      "the refusal next to another error",
      IMAGE_READ_REFUSED +
        diagnostic(
          "google_storage_bucket_iam_member.deployer_state",
          "Error applying IAM policy for storage bucket: googleapi: Error 412: Precondition Failed",
        ),
    ],
    [
      "the refusal next to an error Terraform printed without a resource",
      `${IMAGE_READ_REFUSED}Error: Failed to save state\n`,
    ],
    [
      "the refusal, without the resource it was for",
      `${ESC}[31m╷${ESC}[0m${ESC}[0m\n${BAR}${ESC}[1m${ESC}[31mError: ${ESC}[0m${denied("Service", "web")}\n${ESC}[31m╵${ESC}[0m${ESC}[0m\n`,
    ],
    ["an error Terraform printed in no other form", "Error: Error acquiring the state lock\n"],
  ])("fails at once, with no wait, on %s", (_, refusal) => {
    const r = run("apply", { refusal, env: { STUB_REFUSE_APPLIES: "1" } });
    expect(r.status).not.toBe(0);
    expect(sleeps(r.calls)).toEqual([]);
    expect(r.steps).toHaveLength(2);
    expect(r.out).toContain(
      "1-infrastructure: the apply failed (above). Only Cloud Run's refusal to let terraform-applier read the image is retried",
    );
    expect(r.output).toBe("");
  });

  it("stops, before applying again, when the new plan changes nothing on a resource Cloud Run refused", () => {
    // The provider kept the refused values in the state, and the refresh did not correct them
    // (hashicorp/terraform-provider-google#22565): applying would report success for nothing.
    const r = run("apply", {
      env: { STUB_REFUSE_APPLIES: "1" },
      plan: planChanging(REFUSED.slice(1), [REFUSED[0]!]),
    });
    expect(r.status).not.toBe(0);
    expect(r.steps.map((c) => / (plan|apply|migrate) ?/.exec(c)![1])).toEqual([
      "plan",
      "apply",
      "plan",
    ]);
    expect(r.out).toContain(
      `The new plan changes nothing on ${REFUSED[0]} though Cloud Run refused its update`,
    );
    expect(r.out).toContain("terraform-provider-google#22565");
    expect(r.output).toBe("");
  });

  it("checks on Cloud Run that the migrate job runs the new worker image before it runs", () => {
    const ok = run("apply");
    expect(ok.status, ok.out).toBe(0);
    const describe = ok.calls.indexOf(
      "gcloud run jobs describe migrate --project stillshoko --region us-central1 --format=json",
    );
    const apply1 = ok.calls.findIndex(
      (c) => /1-infrastructure\.tfplan$/.test(c) && / apply /.test(c),
    );
    const execute = ok.calls.findIndex((c) => c.includes("jobs execute migrate"));
    expect(apply1).toBeLessThan(describe);
    expect(describe).toBeLessThan(execute);
    expect(ok.out).toContain(`The migrate job runs worker:${SHA.slice(0, 12)}.`);

    // Step 1 reported success, but Cloud Run's job still has the last deploy's image.
    const stale = run("apply", { env: { STUB_MIGRATE_TAG: RUNNING.worker } });
    expect(stale.status).not.toBe(0);
    expect(stale.steps.some((c) => c.includes("jobs execute"))).toBe(false);
    expect(stale.out).toContain(
      `After step 1 the migrate job runs 'us-central1-docker.pkg.dev/stillshoko/shoko/worker:${RUNNING.worker}', not this commit's worker:${SHA.slice(0, 12)}. No migration ran`,
    );
  });
});

describe("infra/ci-apply.sh guard and tags", () => {
  it("lets the tip through, with no Google tool", () => {
    const r = run("guard");
    expect(r.status, r.out).toBe(0);
    expect(r.output).toBe("go=true\n");
    expect(r.calls.filter((c) => !c.startsWith("gh "))).toEqual([]);
  });

  it("stops an older commit and names both commits", () => {
    const r = run("guard", {
      tip: TIP,
      compare: { status: "ahead", files: [{ filename: "apps/web/a.ts" }] },
    });
    expect(r.status, r.out).toBe(0);
    expect(r.output).toBe("go=false\n");
    expect(r.out).toContain(`This run's commit ${SHA} is not main's tip ${TIP}`);
    // It does not promise a run that a re-run may have replaced; it says how to start one.
    expect(r.out).not.toContain("applies it.");
    expect(r.out).toContain("gh workflow run deploy.yml --ref main");
    expect(r.calls.filter((c) => !c.startsWith("gh "))).toEqual([]);
  });

  it("prints the image tags the web image and the others are pushed under", () => {
    const r = run("tags");
    expect(r.status, r.out).toBe(0);
    const suffix = createHash("sha256")
      .update("https://stillshoko.com https://mcp.stillshoko.com")
      .digest("hex")
      .slice(0, 6);
    expect(suffix).toBe("60f3be");
    expect(r.out).toBe(
      [
        `TAG=${SHA.slice(0, 12)}`,
        `WEB_TAG=${SHA.slice(0, 12)}-${suffix}`,
        "WEB_URL=https://stillshoko.com",
        "MCP_URL=https://mcp.stillshoko.com",
        "",
      ].join("\n"),
    );
    expect(r.calls.some((c) => c.startsWith("gh "))).toBe(false);
  });
});

/** The `run:` blocks of a workflow, each as its text. */
function runBlocks(yaml: string): string[] {
  const blocks: string[] = [];
  const lines = yaml.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(- )?run: ?(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const indent = m[1]!.length + (m[2] ? 2 : 0);
    const body = [m[3]!];
    while (
      i + 1 < lines.length &&
      (lines[i + 1]!.trim() === "" || /^\s*/.exec(lines[i + 1]!)![0].length > indent)
    ) {
      body.push(lines[++i]!);
    }
    blocks.push(body.join("\n"));
  }
  return blocks;
}

describe("the workflows", () => {
  const dir = ".github/workflows/";
  const workflows = readdirSync(new URL(dir, root)).filter((f) => /\.ya?ml$/.test(f));
  const apply = code(read(`${dir}terraform-apply.yml`));
  const deploy = code(read(`${dir}deploy.yml`));
  const script = code(read("infra/ci-apply.sh"));

  it("apply only from terraform-apply.yml, never targeted", () => {
    for (const file of workflows) {
      const text = code(read(dir + file));
      expect(text, file).not.toMatch(/-target\b/);
      expect(text, file).not.toMatch(/terraform(\s+-chdir[= ]\S+)?\s+apply\b/);
      if (file !== "terraform-apply.yml")
        expect(text, file).not.toMatch(/ci-apply\.sh (apply|guard)/);
      // infra/deploy.sh only to plan (terraform-plan.yml).
      for (const m of text.matchAll(/infra\/deploy\.sh([^\n]*)/g))
        expect(m[1], file).toMatch(/^ --plan/);
    }
    expect(apply).toMatch(/run: infra\/ci-apply\.sh apply$/m);
    expect(script).not.toMatch(/-target|-refresh=false/);
  });

  it("terraform-apply.yml is a reusable workflow of one job in production, as terraform-applier", () => {
    expect(apply).toMatch(/^on:\n {2}workflow_call:\n/m);
    expect(apply).not.toMatch(
      /^ {2}(push|pull_request|pull_request_target|workflow_dispatch|workflow_run|schedule):/m,
    );
    expect(apply).not.toMatch(/^ {4}(inputs|secrets):/m);
    expect(apply.match(/^ {4}environment: production$/gm)).toHaveLength(1);
    expect(apply).toContain(
      "WIF_PROVIDER: projects/671821410117/locations/global/workloadIdentityPools/github-apply/providers/github-apply",
    );
    expect(apply).toContain("APPLIER_SA: terraform-applier@stillshoko.iam.gserviceaccount.com");
    expect(deploy).toMatch(/^ {4}uses: \.\/\.github\/workflows\/terraform-apply\.yml$/m);
  });

  it("terraform-apply.yml reads no cache, artifact, variable or value of another job", () => {
    expect(apply).not.toMatch(/actions\/cache|cache-from|download-artifact|^\s*cache:/m);
    expect(apply).not.toMatch(/\bvars\.|\bneeds\.|\binputs\./);
    // Nothing is interpolated into a shell: values reach run: only through env:.
    const blocks = runBlocks(apply);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) expect(block).not.toContain("${{");
    // It runs no file outside .github/ and infra/.
    for (const block of blocks) expect(block.trim()).toMatch(/^infra\/ci-apply\.sh (guard|apply)$/);
    expect(apply).not.toMatch(/docker|pnpm|npm|node /);
    // No local action (a directory of this repository, which could lie outside CODEOWNERS):
    // every action is another repository's, pinned to a commit.
    const uses = [...apply.matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map((m) => m[1]!);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+@[0-9a-f]{40}$/);
    // The checkout keeps no token in .git/config.
    expect(apply).toMatch(
      /actions\/checkout@[0-9a-f]{40} # \S+\n\s+with:\n\s+persist-credentials: false\n/,
    );
  });

  it("a refused run never signs in: every step after the guard runs only on its go", () => {
    const steps = apply
      .slice(apply.indexOf("    steps:\n"))
      .split(/\n(?= {6}- )/)
      .slice(1);
    const guard = steps.findIndex((step) => step.includes("run: infra/ci-apply.sh guard"));
    expect(guard).toBeGreaterThan(-1);
    // Nothing before the guard but the checkout.
    expect(steps.slice(0, guard).every((step) => /uses: actions\/checkout@/.test(step))).toBe(true);
    const after = steps.slice(guard + 1);
    expect(after.some((step) => step.includes("google-github-actions/auth@"))).toBe(true);
    for (const step of after) expect(step).toMatch(/^\s+if: steps\.guard\.outputs\.go == 'true'$/m);
  });

  it("the paths that ship nothing are the same in deploy.yml and infra/ci-apply.sh", () => {
    const ignored = /paths-ignore:\n((?:\s+(?:#[^\n]*|- [^\n]+)\n)+)/.exec(deploy)![1]!;
    const fromDeploy = [...ignored.matchAll(/- "?([^"\n]+)"?/g)].map((m) => m[1]!);
    const fromScript = [
      .../SHIPS_NOTHING=\(([^)]*)\)/.exec(script)![1]!.matchAll(/"([^"]+)"/g),
    ].map((m) => m[1]!);
    expect(fromDeploy.length).toBeGreaterThan(0);
    expect(fromScript).toEqual(fromDeploy);
  });
});

describe("infra/: who may write the state", () => {
  const dir = new URL("infra/", root);
  const tf = readdirSync(dir)
    .filter((f) => f.endsWith(".tf"))
    .map((f) => readFileSync(new URL(f, dir), "utf8"))
    .join("\n");

  it("no identity but terraform-applier writes stillshoko-tfstate", () => {
    const members = [
      ...tf.matchAll(/resource "google_storage_bucket_iam_member" "([a-z_]+)" \{([\s\S]*?)\n\}/g),
    ];
    const onState = members.filter((m) => m[2]!.includes('bucket = "stillshoko-tfstate"'));
    expect(onState.map((m) => m[1]).sort()).toEqual([
      "applier_state",
      "deployer_state",
      "planner_state",
    ]);
    const role = (name: string) =>
      /role\s*=\s*(\S+)/.exec(onState.find((m) => m[1] === name)![2]!)![1];
    expect(role("deployer_state")).toBe('"roles/storage.objectViewer"');
    expect(role("planner_state")).toBe("local.planner_state_role");
    expect(tf).toMatch(/planner_state_role\s*=\s*"roles\/storage\.objectViewer"/);
    expect(role("applier_state")).toBe("google_project_iam_custom_role.applier_state.id");
    // No whole-bucket policy, and no project-wide role that writes objects.
    expect(tf).not.toMatch(/google_storage_bucket_iam_(binding|policy)|google_storage_bucket_acl/);
    expect(tf).not.toMatch(
      /roles\/(storage\.(admin|objectAdmin|objectCreator|objectUser|legacyBucketWriter|legacyBucketOwner)|editor|owner)\b/,
    );
  });

  it("no permission that writes objects, or grants that, is anywhere but the applier's state role", () => {
    // A bucket's IAM policy or settings write the state as surely as an object write does.
    const writes =
      /"storage\.(objects\.(create|delete|update|setIamPolicy)|buckets\.(setIamPolicy|update))"/g;
    const stateRole = /applier_state_permissions = \[([\s\S]*?)\]/.exec(tf)![1]!;
    expect(tf.match(writes)!.length).toBe(stateRole.match(writes)!.length);
    expect(stateRole.match(writes)).toEqual([
      '"storage.objects.create"',
      '"storage.objects.delete"',
      '"storage.buckets.setIamPolicy"',
    ]);
  });

  it("creates the counts job while its secret has a version (since #486), and moves the migrate job first", () => {
    expect(tf).toMatch(/count\s+= var\.deploy_services && var\.counts_secret_ready \? 1 : 0/);
    expect(tf).toMatch(/variable "counts_secret_ready" \{[^}]*default\s*= true/);
    expect(tf).toMatch(
      /migrate_image_tag = var\.migrate_image_tag != "" \? var\.migrate_image_tag : var\.worker_image_tag/,
    );
    expect(tf).toContain('image   = "${local.registry}/worker:${local.migrate_image_tag}"');
  });
});

/**
 * Issue #448: Cloud Run checks that terraform-applier can read the image of each service and job
 * it changes. It reads images through one custom role holding downloadArtifacts only, bound on
 * the `shoko` repository only, created before any Cloud Run change; never in a project role.
 */
describe("infra/: terraform-applier reads images on the shoko repository only", () => {
  const dir = new URL("infra/", root);
  /** infra/'s configuration, without whole-line comments. */
  const tf = readdirSync(dir)
    .filter((f) => f.endsWith(".tf"))
    .map((f) => code(readFileSync(new URL(f, dir), "utf8")))
    .join("\n");
  /**
   * A top-level block of infra/ as `terraform fmt` leaves it: an opening line, then a body that
   * ends with `}` at column 0; or the whole block on one line (`variable "x" { default = "x" }`,
   * `locals { a = 1 }`, `terraform {}`), which fmt accepts for a block of at most one attribute.
   * A heredoc with `}` at column 0 would end a block early, and the every-line test below then
   * fails: loudly, which is what is wanted.
   */
  const BLOCK = /^([a-z_]+)((?: "[^"\n]*")*) \{(?:\n([\s\S]*?)\n\}|(?: (.*?))? ?\})$/gm;
  /** Every top-level block of infra/ (resource, data, locals, output, moved, ...). */
  const topLevel = [...tf.matchAll(BLOCK)].map((m) => {
    const labels = [...m[2]!.matchAll(/"([^"]*)"/g)].map((l) => l[1]!);
    return {
      kind: m[1]!,
      labels,
      /** "<kind> <labels>", e.g. "resource google_project_iam_member applier". */
      block: [m[1]!, ...labels].join(" "),
      /** Its lines; a one-line block's one attribute is indented as fmt indents a body. */
      body: m[3] ?? (m[4] ? `  ${m[4]}` : ""),
    };
  });
  /** Every resource block. */
  const blocks = topLevel
    .filter((b) => b.kind === "resource")
    .map((b) => ({ type: b.labels[0]!, name: b.labels[1]!, body: b.body }));
  const BINDING = "google_artifact_registry_repository_iam_member.applier_image_read";
  let infra: Infra;
  beforeAll(() => {
    infra = evaluateInfra();
  }, 120_000);
  afterAll(() => infra?.cleanup());
  const json = (expression: string) =>
    JSON.parse(JSON.parse(infra.evaluate(`jsonencode(${expression})`))) as unknown;

  it("its image role holds downloadArtifacts and nothing else, and its precondition says so", () => {
    expect(json("local.applier_image_read_permissions")).toEqual([
      "artifactregistry.repositories.downloadArtifacts",
    ]);
    const role = blocks.find(
      (b) => b.type === "google_project_iam_custom_role" && b.name === "applier_image_read",
    )!;
    expect(role.body).toContain("permissions = local.applier_image_read_permissions");
    expect(role.body).toContain(
      'condition     = length(local.applier_image_read_permissions) == 1 && contains(local.applier_image_read_permissions, "artifactregistry.repositories.downloadArtifacts")',
    );
  });

  it("no project-level role of terraform-applier reads images", () => {
    // Its project custom role still rejects image contents, and holds none.
    expect(
      json('can(regex(local.applier_data, "artifactregistry.repositories.downloadArtifacts"))'),
    ).toBe(true);
    expect(
      json("[for p in local.applier_permissions : p if can(regex(local.applier_data, p))]"),
    ).toEqual([]);
    // No predefined role of the applier is an Artifact Registry role or a basic role.
    const roles = [
      ...(json("local.applier_predefined_roles") as string[]),
      ...(json("values(local.applier_project_roles)") as string[]),
    ];
    expect(roles.length).toBeGreaterThan(0);
    for (const role of roles)
      expect(role).not.toMatch(/^roles\/(artifactregistry\.|owner$|editor$|viewer$)/);
    // The permission is written in infra/ only in the image role's list and its precondition.
    expect(tf.match(/"artifactregistry\.repositories\.downloadArtifacts"/g)).toHaveLength(2);
    expect(
      /applier_image_read_permissions = \[\s*"artifactregistry\.repositories\.downloadArtifacts",\s*\]/.test(
        tf,
      ),
    ).toBe(true);
    // The only Artifact Registry role in infra/ is the deployer's, on the repository.
    const registryRoles = blocks.filter((b) => /roles\/artifactregistry\./.test(b.body));
    expect(registryRoles.map((b) => `${b.type}.${b.name}`)).toEqual([
      "google_artifact_registry_repository_iam_member.deployer_writer",
    ]);
  });

  /** Each block with lines that match `pattern`, and those lines. */
  const mentions = (pattern: RegExp) =>
    topLevel.flatMap(({ block, body }) => {
      const lines = body.split("\n").filter((line) => pattern.test(line));
      return lines.length ? [{ block, lines }] : [];
    });
  /**
   * Only the blocks in `allowed` mention `pattern`, each on lines of the shapes listed for it,
   * and every one of them does (so the check is not met by matching nothing).
   */
  const expectOnly = (pattern: RegExp, allowed: Record<string, RegExp[]>) => {
    const found = mentions(pattern);
    for (const { block, lines } of found) {
      const shapes = allowed[block];
      expect(shapes, `${block} mentions ${pattern}: ${lines.join(" | ")}`).toBeDefined();
      for (const line of lines)
        expect(
          shapes!.some((shape) => shape.test(line)),
          `${block}: ${line}`,
        ).toBe(true);
    }
    expect([...new Set(found.map((f) => f.block))].sort()).toEqual(Object.keys(allowed).sort());
  };
  const ERROR_MESSAGE = /^ {6}error_message = "[^"$]*"$/;
  const MEMBER = /^ {2}member\s+= "serviceAccount:\$\{local\.applier_email\}"$/;

  it("the checks below read every line of infra/, one-line blocks included, and no JSON", () => {
    expect(readdirSync(dir).filter((f) => /\.tf\.json$/.test(f))).toEqual([]);
    // Nothing is left outside a block the scanner reads: a shape it does not know fails here.
    expect(
      tf
        .replace(BLOCK, "")
        .split("\n")
        .filter((line) => line.trim() !== ""),
    ).toEqual([]);
    // One-line blocks are read as blocks (reviewer's F: fmt accepts them).
    const oneLine = `${tf}\nvariable "x" { default = "x" }\nlocals { a = 1 }\nterraform {}\n`;
    expect([...oneLine.matchAll(BLOCK)].slice(-3).map((m) => [m[1], m[2], m[4] ?? null])).toEqual([
      ["variable", ' "x"', 'default = "x"'],
      ["locals", "", "a = 1"],
      ["terraform", "", null],
    ]);
  });

  /**
   * The sinks. Every IAM grant in infra/ is an *_iam_member (no _binding, _policy or other IAM
   * type, which would grant in a shape not read here), with one `role` and one `member`. When
   * either is not a literal, the pair must be one of GRANTS, the grants main makes today; any
   * for_each must be one of GRANT_FOR_EACH. A new grant needs these lists edited, in review.
   */
  const IAM_NOT_GRANTS = [
    "google_project_iam_custom_role",
    "google_iam_workload_identity_pool",
    "google_iam_workload_identity_pool_provider",
  ];
  const GRANTS = [
    'each.value -> "serviceAccount:${local.applier_email}"',
    'google_project_iam_custom_role.applier_state.id -> "serviceAccount:${local.applier_email}"',
    'google_project_iam_custom_role.applier_image_read.id -> "serviceAccount:${local.applier_email}"',
    'local.applier_billing_role -> "serviceAccount:${local.applier_email}"',
    '"roles/iam.workloadIdentityUser" -> "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github_apply.name}/subject/${local.deploy_subject}"',
    'each.value -> "serviceAccount:${local.planner_email}"',
    'local.planner_state_role -> "serviceAccount:${local.planner_email}"',
    'local.planner_billing_role -> "serviceAccount:${local.planner_email}"',
    '"roles/iam.workloadIdentityUser" -> "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github_plan.name}/subject/${local.plan_subject}"',
    '"roles/iam.workloadIdentityUser" -> "principal://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/subject/${local.deploy_subject}"',
    '"roles/secretmanager.secretAccessor" -> "serviceAccount:${google_service_account.counts.email}"',
    '"roles/secretmanager.secretAccessor" -> "serviceAccount:${local.sa_email[each.value.account]}"',
    '"roles/secretmanager.secretAccessor" -> "serviceAccount:${local.sa_email["deployer"]}"',
    '"roles/cloudtasks.enqueuer" -> "serviceAccount:${local.sa_email[each.value.account]}"',
    '"roles/iam.serviceAccountUser" -> "serviceAccount:${local.sa_email[each.value]}"',
    '"roles/iam.serviceAccountUser" -> "serviceAccount:${local.sa_email["deployer"]}"',
    '"roles/artifactregistry.writer" -> "serviceAccount:${local.sa_email["deployer"]}"',
    '"roles/run.developer" -> "serviceAccount:${local.sa_email["deployer"]}"',
    '"roles/serviceusage.serviceUsageConsumer" -> "serviceAccount:${local.sa_email["deployer"]}"',
    '"roles/storage.objectViewer" -> "serviceAccount:${local.sa_email["deployer"]}"',
    '"roles/run.invoker" -> "serviceAccount:${local.sa_email["tasks-invoker"]}"',
  ];
  const GRANT_FOR_EACH = [
    "merge({ custom = google_project_iam_custom_role.applier.id }, local.applier_project_roles)",
    "merge({ custom = google_project_iam_custom_role.planner.id }, local.planner_project_roles)",
    "local.enqueuers",
    'toset(["web", "worker"])',
    "toset(local.runtime_accounts)",
    "local.secret_accessors",
    '{ for k, v in local.services : k => v if k != "worker" }',
  ];
  const LITERAL = /^"[^"$%]*"$/;

  it("every IAM grant is a member grant whose role and member are literals or a listed pair", () => {
    const iam = blocks.filter((b) => /(^|_)iam_/.test(b.type));
    for (const b of iam.filter((b) => !b.type.endsWith("_iam_member")))
      expect(IAM_NOT_GRANTS, `${b.type}.${b.name}`).toContain(b.type);
    const grants = iam.filter((b) => b.type.endsWith("_iam_member"));
    expect(grants.length).toBeGreaterThan(20);
    const attribute = (body: string, name: string) =>
      [...body.matchAll(new RegExp(`^ {2}${name}\\s+= (.+)$`, "gm"))].map((m) => m[1]!);
    for (const b of grants) {
      const at = `${b.type}.${b.name}`;
      const [role, ...moreRoles] = attribute(b.body, "role");
      const [member, ...moreMembers] = attribute(b.body, "member");
      expect([role, moreRoles, member, moreMembers], at).toEqual([
        expect.any(String),
        [],
        expect.any(String),
        [],
      ]);
      expect(attribute(b.body, "members"), at).toEqual([]);
      if (!LITERAL.test(role!) || !LITERAL.test(member!))
        expect(GRANTS, at).toContain(`${role} -> ${member}`);
      for (const forEach of attribute(b.body, "for_each"))
        expect(GRANT_FOR_EACH, at).toContain(forEach);
    }
  });

  it("no expression reads an IAM grant's attributes: grants are named only in depends_on and moved", () => {
    const grant = /\bgoogle_[a-z0-9_]+_iam_(member|binding|policy)\.[a-z0-9_]+/;
    const reads = topLevel
      .filter((b) => b.kind !== "moved")
      .flatMap((b) =>
        b.body
          .replace(/^ {2}depends_on = \[\n(?: {4}[a-z0-9_.]+,\n)* {2}\]$/gm, "")
          .split("\n")
          .filter((line) => grant.test(line))
          .map((line) => `${b.block}: ${line.trim()}`),
      );
    expect(reads).toEqual([]);
    // The moved blocks only move.
    for (const b of topLevel.filter((b) => b.kind === "moved"))
      for (const line of b.body.split("\n"))
        expect(line).toMatch(/^ {2}(from|to)\s+= [a-z0-9_.]+(\["[a-z0-9/-]+"\])?$/);
  });

  it("only the repository binding uses the image role, by any attribute or by its name", () => {
    // Any reference to the role resource (.id, .name, the whole object, an alias in a local),
    // and its id written out (projects/<p>/roles/terraformApplierImageRead).
    expectOnly(/google_project_iam_custom_role\.applier_image_read\b|terraformApplierImageRead/, {
      "resource google_project_iam_custom_role applier_image_read": [
        /^ {2}role_id\s+= "terraformApplierImageRead"$/,
      ],
      "resource google_artifact_registry_repository_iam_member applier_image_read": [
        /^ {2}role\s+= google_project_iam_custom_role\.applier_image_read\.id$/,
      ],
    });
    const binding = blocks.find(
      (b) =>
        b.type === "google_artifact_registry_repository_iam_member" &&
        b.name === "applier_image_read",
    )!.body;
    expect(binding).toMatch(/^\s+repository = google_artifact_registry_repository\.images\.name$/m);
    expect(binding).toMatch(new RegExp(MEMBER.source, "m"));
    const repository = blocks.find(
      (b) => b.type === "google_artifact_registry_repository" && b.name === "images",
    )!;
    expect(repository.body).toMatch(/^\s+repository_id = "shoko"$/m);
  });

  it("downloadArtifacts is held only by the image role, and rejected by the applier's project role", () => {
    // The permission written out, or the image role's list reused (by another role, or a local).
    expectOnly(/downloadArtifacts|applier_image_read_permissions/, {
      locals: [
        /^ {2}applier_data\s+= "/,
        /^ {2}applier_image_read_permissions = \[$/,
        /^ {4}"artifactregistry\.repositories\.downloadArtifacts",$/,
      ],
      "resource google_project_iam_custom_role applier_image_read": [
        /^ {2}permissions = local\.applier_image_read_permissions$/,
        /^ {6}condition\s+= length\(local\.applier_image_read_permissions\) == 1 && contains\(local\.applier_image_read_permissions, "artifactregistry\.repositories\.downloadArtifacts"\)$/,
        ERROR_MESSAGE,
      ],
    });
  });

  it("terraform-applier holds roles only through its known bindings", () => {
    // A data source of a service account could resolve to the applier by its account id, in a
    // form no text check can follow: infra/ has none.
    expect(topLevel.filter((b) => /^data google_service_account/.test(b.block))).toEqual([]);
    // Every block that names the applier (its email, its account, its account id with or
    // without the domain, an alias of any), and how.
    expectOnly(/\blocal\.applier_email\b|\bgoogle_service_account\.applier\b|terraform-applier/, {
      "resource google_service_account applier": [/^ {2}account_id\s+= "terraform-applier"$/],
      locals: [/^ {2}applier_email = google_service_account\.applier\.email$/],
      // Messages only: a string with no interpolation grants nothing.
      "resource google_project_iam_custom_role applier": [ERROR_MESSAGE],
      "resource google_project_iam_custom_role applier_state": [ERROR_MESSAGE],
      "resource google_project_iam_custom_role applier_image_read": [ERROR_MESSAGE],
      "resource google_project_iam_member applier": [MEMBER],
      "resource google_storage_bucket_iam_member applier_state": [MEMBER],
      "resource google_artifact_registry_repository_iam_member applier_image_read": [MEMBER],
      "resource google_billing_account_iam_member applier": [MEMBER],
      // Who may act as the applier, not what the applier holds.
      "resource google_service_account_iam_member github_impersonates_applier": [
        /^ {2}service_account_id = google_service_account\.applier\.name$/,
      ],
      "output applier_email": [/^ {2}value = local\.applier_email$/],
    });
    // Its project bindings are its custom role and the predefined roles, each named roles/...
    const project = blocks.find(
      (b) => b.type === "google_project_iam_member" && b.name === "applier",
    )!;
    expect(project.body).toMatch(
      /^\s+for_each = merge\(\{ custom = google_project_iam_custom_role\.applier\.id \}, local\.applier_project_roles\)$/m,
    );
    for (const role of [
      ...(json("local.applier_predefined_roles") as string[]),
      ...(json("values(local.applier_project_roles)") as string[]),
      json("local.applier_billing_role") as string,
    ])
      expect(role).toMatch(/^roles\/[a-zA-Z]+\.[a-zA-Z]+$/);
    expect(tf).toContain('[for r in local.applier_predefined_roles : startswith(r, "roles/")],');
  });

  it("creates the binding before it changes any Cloud Run service or job", () => {
    const run = blocks.filter((b) => /^google_cloud_run_v2_(service|job)$/.test(b.type));
    expect(run.map((b) => `${b.type}.${b.name}`).sort()).toEqual([
      "google_cloud_run_v2_job.counts",
      "google_cloud_run_v2_job.migrate",
      "google_cloud_run_v2_service.svc",
    ]);
    for (const b of run) {
      const dependsOn = /\n {2}depends_on = \[([^\]]*)\]/.exec(b.body)?.[1] ?? "";
      expect(dependsOn, `${b.type}.${b.name}`).toMatch(
        new RegExp(`^\\s+${BINDING.replace(/\./g, "\\.")},$`, "m"),
      );
    }
  });
});

describe("terraform-env.ts leaves nothing in the system temp folder", () => {
  // It once made a 117 MB plugin cache there on every run and never removed it (PR #454).
  it("keeps Terraform's plugin cache in this checkout, and removes each copy of infra/", () => {
    const saved = process.env.TMPDIR;
    const temp = mkdtempSync(join(tmpdir(), "terraform-env-"));
    process.env.TMPDIR = temp;
    try {
      expect(tmpdir()).toBe(temp);
      const cache = pluginCacheDir();
      expect(cache).toBe(join(repoRoot, "node_modules", ".cache", "terraform-plugins"));
      evaluateInfra().cleanup();
      expect(readdirSync(temp)).toEqual([]);
      // The provider is cached in the checkout, for the next run.
      expect(readdirSync(cache)).toContain("registry.terraform.io");
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
      rmSync(temp, { recursive: true, force: true });
    }
  }, 120_000);
});

describe(".github/CODEOWNERS", () => {
  // What decides the bytes the apply job reads is owner-approved: the workflows, infra/, and
  // .gitattributes, which can rewrite infra/ on checkout (line endings, encodings).
  it("covers .github/, infra/ and .gitattributes", () => {
    const owners = read(".github/CODEOWNERS");
    for (const path of ["/.github/", "/infra/", "/.gitattributes"]) {
      expect(owners).toMatch(new RegExp(`^${path.replace(/[.]/g, "\\.")}\\s+@krmrn42$`, "m"));
    }
  });
});

/**
 * Step 1 of a Deploy run applies this commit's configuration while the services still run the
 * images production runs now, the code of the last deploy of main. So at every point of the run
 * the code serving accepts production's configuration only if that older code starts with this
 * commit's configuration, and serves what Terraform points Google at. A pull request that would
 * break that fails here, and is split: the code stops needing a setting in one deploy, the
 * configuration drops it in a later one.
 *
 * The configuration is Terraform's own evaluation of infra/ at its defaults (terraform-env.ts):
 * names and values. Only secret contents and three resource attributes are stand-ins, from
 * closed lists checked here. Known risk, accepted by the owner on 2026-12-07 (PR #433): the
 * deployed code is taken to be origin/main's, which it is not after a failed or replaced Deploy
 * run, or a rollback.
 */
describe("the code serving during step 1 accepts the configuration step 1 applies", () => {
  const ref = deployedRef();
  let infra: Infra;
  let deployed: Awaited<ReturnType<typeof configAt>>;
  const evaluated: Infra[] = [];
  /** infra/ with one edit, as Terraform evaluates it. */
  const edited = (file: string, from: RegExp, to: string) => {
    const result = evaluateInfra({ edits: { [file]: (text) => text.replace(from, to) } });
    evaluated.push(result);
    return result;
  };
  beforeAll(async () => {
    infra = evaluateInfra();
    evaluated.push(infra);
    deployed = await configAt(ref);
  }, 120_000);
  afterAll(() => {
    for (const e of evaluated) e.cleanup();
    deployed?.cleanup();
  });

  /** A worker that serves POST at this path (apps/worker/src/app.ts). */
  const serves = (source: string, path: string) =>
    new RegExp(`app\\.post\\(${JSON.stringify(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(
      source,
    );

  it("reads what Terraform mounts, and the values, at the variables' defaults", () => {
    const mounted = mountedEnv(infra);
    expect(mounted.web).toEqual(
      expect.arrayContaining(["DATABASE_URL", "GOOGLE_CLIENT_ID", "STRIPE_PRICE_ID"]),
    );
    // Empty or unset defaults leave a variable out.
    expect(mounted.web).not.toContain("POSTHOG_PROJECT_KEY");
    expect(mounted.web).not.toContain("STRIPE_AUTOMATIC_TAX");
    expect(mounted.worker).not.toContain("VOYAGE_REQUESTS_PER_MINUTE");
    expect(mounted.worker).toContain("RESEND_API_KEY");
    expect(mounted.mcp).not.toContain("STRIPE_SECRET_KEY");
    expect(infra.plain.worker.FREE_DAILY_EMBED_BYTES).toBe("200000000");
    expect(infra.plain.web.WORKER_URL).toBe("https://worker-671821410117.us-central1.run.app");
    expect(infra.plain.web.TASKS_QUEUE).toBeNull();
  });

  it("takes stand-ins only for secret contents and for values known only after apply (closed lists)", () => {
    const secretIds = new Set(SERVICES.flatMap((s) => Object.values(infra.secretEnv[s])));
    expect(Object.keys(SECRET_CONTENTS).sort()).toEqual([...secretIds].sort());
    const unknown = SERVICES.flatMap((s) =>
      Object.entries(infra.plain[s])
        .filter(([, v]) => v === null)
        .map(([k]) => k),
    );
    expect([...new Set(unknown)].sort()).toEqual(Object.keys(AFTER_APPLY).sort());
    for (const name of Object.keys(AFTER_APPLY)) {
      const service = SERVICES.find((s) => name in infra.plain[s])!;
      expect(infra.evaluate(`local.plain_env["${service}"]["${name}"]`), name).toBe(UNKNOWN);
    }
  });

  it("checks after each Deploy run the services infra/ deploys", () => {
    const script = read("infra/ci-apply.sh");
    const listed = /^SERVICES=\(([a-z ]+)\)$/m.exec(script)?.[1]?.split(" ");
    expect(listed?.slice().sort()).toEqual(infra.services.slice().sort());
  });

  it("this commit's code starts with this commit's configuration", () => {
    expect(startErrors(parseConfig, infra)).toEqual({ web: null, mcp: null, worker: null });
  });

  it(`the deployed code (${process.env.DEPLOYED_REF ?? "origin/main"}) starts with this commit's configuration`, () => {
    expect(startErrors(deployed.parseConfig, infra)).toEqual({
      web: null,
      mcp: null,
      worker: null,
    });
  });

  it("the deployed worker serves the path the Scheduler job calls", () => {
    expect(serves(fileAt(ref, "apps/worker/src/app.ts"), infra.tickPath)).toBe(true);
  });

  it("would fail a configuration that drops a setting the deployed code requires", () => {
    const errors = startErrors(
      parseConfig,
      edited("services.tf", /\n\s+DATABASE_URL\s+= "database-url"/, ""),
    );
    expect(errors.web).toContain("DATABASE_URL");
    expect(errors.mcp).toBeNull();
  }, 60_000);

  it("would fail a value the deployed code refuses (FREE_DAILY_EMBED_BYTES of 100000000)", () => {
    const lowered = edited(
      "variables.tf",
      /(variable "free_daily_embed_bytes" \{[^}]*default\s*=\s*)200000000/,
      "$1100000000",
    );
    expect(lowered.plain.worker.FREE_DAILY_EMBED_BYTES).toBe("100000000");
    expect(startErrors(deployed.parseConfig, lowered).worker).toMatch(
      /FREE_DAILY_EMBED_BYTES: must be more than 175000000/,
    );
  }, 60_000);

  it("would fail an optional secret commented out of optional_secrets_ready", () => {
    const commented = edited(
      "variables.tf",
      /(variable "optional_secrets_ready" \{[\s\S]*?)"google-client-secret",/,
      '$1# "google-client-secret", (no version yet)',
    );
    expect(mountedEnv(commented).web).toContain("GOOGLE_CLIENT_ID");
    expect(mountedEnv(commented).web).not.toContain("GOOGLE_CLIENT_SECRET");
    expect(startErrors(deployed.parseConfig, commented).web).toMatch(
      /GOOGLE_CLIENT_ID: sign-in with Google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET together/,
    );
  }, 60_000);

  it('would fail an empty default with a comment (`default = "" # later`) that drops what the code requires', () => {
    const later = edited(
      "variables.tf",
      /(variable "github_app_slug" \{[^}]*default\s*=\s*)"stillshoko"/,
      '$1"" # later',
    );
    expect(mountedEnv(later).web).not.toContain("GITHUB_APP_SLUG");
    // No code requires the slug today; code that did would not start.
    const requiresSlug = (env: Record<string, string | undefined>) => {
      if (!env.GITHUB_APP_SLUG) throw new Error("GITHUB_APP_SLUG: required");
      return parseConfig(env);
    };
    expect(startErrors(requiresSlug, infra).web).toBeNull();
    expect(startErrors(requiresSlug, later).web).toBe("GITHUB_APP_SLUG: required");
  }, 60_000);

  it("would fail a Scheduler path the deployed worker does not serve", () => {
    const moved = edited(
      "variables.tf",
      /(variable "worker_tick_path" \{[^}]*default\s*=\s*)"[^"]*"/,
      '$1"/internal/tock"',
    );
    expect(moved.tickPath).toBe("/internal/tock");
    expect(serves(fileAt(ref, "apps/worker/src/app.ts"), moved.tickPath)).toBe(false);
  }, 60_000);

  it("reads every file Terraform loads from infra/, not only *.tf (a values file)", () => {
    const dir = mkdtempSync(join(tmpdir(), "infra-src-"));
    dirs.push(dir);
    copyInfra(dir);
    writeFileSync(
      join(dir, "limits.auto.tfvars.json"),
      JSON.stringify({ free_daily_embed_bytes: 100000000 }),
    );
    const limited = evaluateInfra({ dir });
    evaluated.push(limited);
    expect(limited.plain.worker.FREE_DAILY_EMBED_BYTES).toBe("100000000");
    expect(startErrors(deployed.parseConfig, limited).worker).toMatch(/FREE_DAILY_EMBED_BYTES/);
  }, 60_000);

  it.each([
    [
      "a brace in a comment, before a third source of env",
      /(version = "latest"\n {12}\}\n {10}\}\n {8}\}\n {6}\}\n)/,
      '$1      # see kb/infra.md }}}\n      dynamic "env" {\n        for_each = each.key == "worker" ? { VOYAGE_REQUESTS_PER_MINUTE = "3/min" } : {}\n        content {\n          name  = env.key\n          value = env.value\n        }\n      }\n',
    ],
    [
      "a commented-out env line",
      /(\n\s+dynamic "env" \{\n\s+for_each = local\.plain_env)/,
      "\n      # env from elsewhere$1",
    ],
    [
      "another source of env",
      /for_each = local\.plain_env\[each\.key\]/,
      "for_each = local.public_urls",
    ],
    ["a commented-out Scheduler uri", /(\n\s+uri\s+=)/, '\n    # uri = "https://elsewhere"$1'],
  ])("refuses to read services.tf with %s", (_, from, to) => {
    expect(() => edited("services.tf", from, to)).toThrow(/terraform-env\.ts reads only/);
  });

  it("refuses to read services.tf with an escaped block label and an iterator (reviewer L2)", () => {
    // HCL decodes "env" to "env"; with an iterator no line of the block says env.
    expect(() =>
      edited(
        "services.tf",
        /(version = "latest"\n {12}\}\n {10}\}\n {8}\}\n {6}\}\n)/,
        '$1      dynamic "\\u0065nv" {\n        for_each = each.key == "worker" ? { VOYAGE_REQUESTS_PER_MINUTE = "3/min" } : {}\n        iterator = e\n        content {\n          name  = e.key\n          value = e.value\n        }\n      }\n',
      ),
    ).toThrow(/terraform-env\.ts does not read/);
  });

  it.each([
    [
      "zz_override.tf",
      'resource "google_cloud_run_v2_service" "svc" {\n  ingress = "INGRESS_TRAFFIC_ALL"\n}\n',
    ],
    [
      "override.tf.json",
      JSON.stringify({
        resource: { google_cloud_scheduler_job: { tick: { paused: false } } },
      }),
    ],
  ])(
    "refuses an override file in infra/ (%s), which Terraform merges in (reviewer L2)",
    (name, text) => {
      const dir = mkdtempSync(join(tmpdir(), "infra-src-"));
      dirs.push(dir);
      copyInfra(dir);
      writeFileSync(join(dir, name), text);
      expect(() => evaluated.push(evaluateInfra({ dir }))).toThrow(
        /terraform-env\.ts does not read override files/,
      );
    },
    60_000,
  );
});
