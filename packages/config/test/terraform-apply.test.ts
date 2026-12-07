/**
 * Issue #326 part 2: a merge to main applies all of infra/, from terraform-apply.yml only, as
 * terraform-applier, with no -target; migrations run before any service serves a new image;
 * and a commit that is not what main ships now applies nothing.
 *
 * infra/ci-apply.sh runs here against stand-ins for gh, terraform and gcloud on PATH, which
 * record every call. Then the workflows and Terraform are read for the rules that keep the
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
      *" apply "*)
        n="$(grep -c ' apply ' "$STUB_CALLS")"
        [ "$n" = "\${STUB_FAIL_APPLY:-0}" ] && { echo "Error: apply failed" >&2; exit 1; }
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
      *"jobs execute migrate"*) [ -n "\${STUB_FAIL_MIGRATE:-}" ] && exit 1; echo "Execution migrate-x completed." ;;
    esac ;;
esac
`;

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
  for (const name of ["gh", "terraform", "gcloud"]) {
    writeFileSync(join(bin, name), STUB);
    chmodSync(join(bin, name), 0o755);
  }
  const calls = join(dir, "calls");
  const output = join(dir, "output");
  const compare = join(dir, "compare.json");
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

  it("creates the counts job only once its secret has a version, and moves the migrate job first", () => {
    expect(tf).toMatch(/count\s+= var\.deploy_services && var\.counts_secret_ready \? 1 : 0/);
    expect(tf).toMatch(/variable "counts_secret_ready" \{[^}]*default\s*= false/);
    expect(tf).toMatch(
      /migrate_image_tag = var\.migrate_image_tag != "" \? var\.migrate_image_tag : var\.worker_image_tag/,
    );
    expect(tf).toContain('image   = "${local.registry}/worker:${local.migrate_image_tag}"');
  });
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
