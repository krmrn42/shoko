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
import { afterEach, describe, expect, it } from "vitest";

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

/** One stand-in for gh, terraform and gcloud: logs its name and arguments, answers from env. */
const STUB = `#!/usr/bin/env bash
name="$(basename "$0")"
printf '%s %s\\n' "$name" "$*" >> "$STUB_CALLS"
case "$name" in
  gh)
    [ -n "\${STUB_GH_FAIL:-}" ] && exit 1
    case "$*" in
      *commits/main*) echo "$STUB_TIP" ;;
      *compare/*) cat "$STUB_COMPARE" ;;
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
      *"services describe web"*) echo "us-central1-docker.pkg.dev/stillshoko/shoko/web:$STUB_RUN_WEB" ;;
      *"services describe mcp"*) echo "us-central1-docker.pkg.dev/stillshoko/shoko/mcp:$STUB_RUN_MCP" ;;
      *"services describe worker"*) echo "us-central1-docker.pkg.dev/stillshoko/shoko/worker:$STUB_RUN_WORKER" ;;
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
  writeFileSync(compare, JSON.stringify(options.compare ?? { status: "identical", files: [] }));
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
      STUB_RUN_WEB: RUNNING.web,
      STUB_RUN_MCP: RUNNING.mcp,
      STUB_RUN_WORKER: RUNNING.worker,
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

  it("creates the counts job only once its secret has a version, and moves the migrate job first", () => {
    expect(tf).toMatch(/count\s+= var\.deploy_services && var\.counts_secret_ready \? 1 : 0/);
    expect(tf).toMatch(/variable "counts_secret_ready" \{[^}]*default\s*= false/);
    expect(tf).toMatch(
      /migrate_image_tag = var\.migrate_image_tag != "" \? var\.migrate_image_tag : var\.worker_image_tag/,
    );
    expect(tf).toContain('image   = "${local.registry}/worker:${local.migrate_image_tag}"');
  });
});
