# "If this changes, that must change" checks (LINT.IfChange / LINT.ThenChange) for pull requests

Read on 2026-12-07 for issue #326. Repo data (stars, issues, releases, licence) is from the GitHub API on that day; behaviour is from each repo's README and source, read by `gh api` / `curl` of the raw files. **Nothing was executed:** downloading and running a third-party release binary was refused by the session's permission classifier, so exit codes and error handling below are from source, not from a run.

## Answer

- Yes. `simonepri/ifttt-lint` (MIT, Rust, a composite GitHub Action) implements Google's `LINT.IfChange` / `LINT.ThenChange` syntax, supports TypeScript, Terraform (`#`, `//`), YAML and Markdown (`<!-- -->`), labelled blocks and cross-file targets, runs on `pull_request` with no secrets and sends nothing to a vendor.
- Google's own linter, used by Chromium and TensorFlow, is not available outside Google. Trunk's `if-change-then-change` is a different, weaker syntax and has no Action.
- Recommendation: adopt `simonepri/ifttt-lint` now, pinned by commit SHA, on `pull_request`. Caveats below (young project, builds from source on every run, one mutable inner action).

## What is Google's original, and can we use it

| Question | Finding | Source |
|---|---|---|
| Is the Google/Chromium linter usable by us | The Chromium guide's own heading: "Gerrit IfThisThenThat Lint (Googler-only)". It runs in Gerrit. | https://www.chromium.org/chromium-os/developer-library/guides/development/keep-files-in-sync/ (read 2026-12-07) |
| Skip convention it defines | `NO_IFTTT=<reason>` in the commit message | same page |
| Same syntax elsewhere | `ifttt-lint`: "Open-source reimplementation of Google's internal IfThisThenThat linter"; its README says Chromium, TensorFlow and Fuchsia use the pattern | https://github.com/simonepri/ifttt-lint (readme.md) |

So "Google-style implementations usable outside Google" means the reimplementations below.

## Candidates

| | **simonepri/ifttt-lint** | derhnyel/ifttt | slnc/ifchange | trunk-io/toolbox (`if-change-then-change`) |
|---|---|---|---|---|
| Licence | MIT | MIT | MIT | MIT |
| Cost / account / token | Free. No account, no token. Action uses only the checkout. | Free. None. | Free. None. Action reads releases with `github.token` (default). | Free binary. Intended use is through the `trunk` CLI (`trunk check enable trunk-toolbox`); whether `trunk` needs a login was **not verified** (pricing page is silent on the CLI). |
| Code sent to a vendor | No. Runs on the runner. It fetches the Rust toolchain and crates (`cargo install --path`) at run time. | No. Builds Go from source on the runner. | No. Downloads a release binary from GitHub. | Not for the standalone binary; Trunk CLI telemetry **not verified**. |
| Stars / open issues | 32 / 1 | 3 / 6 | 7 / 2 | 34 / 2 |
| Last release | v0.11.3, 2026-10-26 (previous v0.11.2, 2026-09-28). Last push 2026-10-26. | v0.2.1, 2026-10-06. Pushed 2026-12-07. | v0.3.3, 2026-11-21. Pushed 2026-12-07. | 0.7.0, 2026-04-21. Pushed 2026-11-19. |
| Maturity | 0.x; says it ran on Chromium (0.9 s) and TensorFlow (0.2 s) structurally. Used in `bazel-contrib/rules_python` PR #4460 (state not checked). | 0.x, young (first releases Oct 2026), very fast-moving. | 0.x ("during 0.x, minor versions may include breaking changes"). | Mature repo, but the rule is a side feature. |
| Marker syntax | Google's: `LINT.IfChange(label)` ... `LINT.ThenChange(//path:label, //other)`; `:label` for same file. Whole file or labelled block. Multiple targets. | Google's, plus `LINT.Match`, `Disable`/`Enable`/`Ignore`, cross-repo `github://` targets. | Google-like but its own: `LINT.IfChange("x")`, `LINT.ThenChange(path#label)`, target needs `LINT.Label`/`EndLabel`; directory targets. | `// IfChange` ... `// ThenChange <file>`: regex `^\s*(//\|#)\s*ifchange` so `LINT.` prefixed markers do **not** match; whole-file targets only; no `<!-- -->`. |
| Works in TS / HCL / YAML / Markdown | Yes: TS `//`; Terraform "(`#`, `//`, `/*`)"; YAML `#`; Markdown `<!-- -->`. Directives in fenced Markdown code blocks are ignored. | Yes (per its supported-files doc, not read in full). | Yes (`.ts`, `.tf`, `.hcl`, `.yml`, `.md` in its list). | TS and HCL/YAML yes (`//`, `#`); Markdown no. |
| PR diff | Action: `ifttt-lint --diff "${BASE_SHA}...${HEAD_SHA}"` with the PR's base and head SHAs, after `git fetch` of both and an unshallow fallback. | `--diff main...HEAD`; README says check out the PR head with `fetch-depth: 0`. | `git diff --merge-base origin/$BASE_REF HEAD` piped to the tool. | Compares to an upstream ref via libgit2 (`modified_since(upstream)`); no Action to wire it. |
| `pull_request`, no secrets | Yes. On `push` it instead runs structural checks on all files. | Yes. | Yes. | n/a (no Action). |
| Skip / override | `NO_IFTTT=<reason>` in any commit message in the PR range suppresses the diff check for the whole range; structural checks and deleted-file checks still run. `--ignore <glob>` for permanent ones. No label support. | `NO_IFTTT=<reason>` in any commit of the range, and `LINT.Disable/Ignore("rule")` comments. | None found; only `--warn` (exit 0) and `-i` ignores. A label skip would be our own `if:` in the workflow. | None found. |
| Fails closed | Exit 1 on any finding (warnings are printed as `warning:` and still exit 1); exit 2 on fatal errors (bad diff, I/O, missing git). Unpaired or malformed directives and missing target files or labels are reported. From `src/cli.rs`, not run. | Documented exit 2 on conflicts; not read in full. | Exit 1 lint errors, 2 fatal. | Reports `MissingThen`/`MissingIf` as diagnostics. |
| Pin by commit SHA | Yes. `v0.11.3` is an annotated tag; the commit is `26734f904fa1216c78ec3d177c77f6a89e020fa9`. Inner step `dtolnay/rust-toolchain@stable` is a **branch ref we cannot pin**. | Yes; its inner `actions/setup-go` is itself SHA-pinned. | Yes for the action. Default installs "latest" release unless `version` is set; no checksum check in the script. Releases carry SLSA provenance (its README). | No Action. Release assets exist for x86_64 Linux. |

Sources: each repo's README, `action.yml` and source on GitHub (`simonepri/ifttt-lint`, `derhnyel/ifttt`, `slnc/ifchange`, `trunk-io/toolbox`), repo metadata from `gh api repos/<owner>/<repo>` and `/releases`, all on 2026-12-07. Key quotes:

- simonepri README: "**`pull_request`** — diff validation equivalent to `ifttt-lint-diff`. Validates co-changes across all commits in the PR. Supports `NO_IFTTT` suppression via commit messages."
- simonepri README: "Changes to the directive lines themselves (adding a new pair, renaming a label, adding or removing a `ThenChange` target) do **not** trigger validation — only content between the directives matters."
- simonepri README: "`NO_IFTTT=<reason>` in any commit message in the scanned range suppresses diff-based validation for the entire range. Structural validation and deleted-file reverse lookup always run regardless of `NO_IFTTT`."
- simonepri README: "Nesting `IfChange` blocks is not supported"; directives must "appear alone on their comment line"; multi-line block comments are not scanned.
- simonepri README: "Does it work across repositories? No".
- trunk-toolbox README: "`// IfChange` ... `// ThenChange srcs/robot/picker.rs`", enabled with `trunk check enable trunk-toolbox`.

## Not worth considering

- `jiahao-deepmorph/ifttt`: no licence in the API, 0 stars, looks like a fork.
- `71/ifctc` (MPL-2.0, 2 stars) and `michael-delphos/ifttt-lint` (a fork, last push 2025-11, 0 stars).
- `ebrevdo/ifttt-lint` (TypeScript, MPL-2.0, 30 stars, last release 2026-02-14) and `mathematic-inc/if-changed` (Apache-2.0, 19 stars, v0.3.11): different or older syntax, no `action.yml` at the repo root (404).
- `trunk-io/toolbox`: not Google syntax, whole files only, no Markdown, no skip, no Action. Rejected.
- `derhnyel/ifttt` is the one runner-up: the same syntax, inner actions pinned. Rejected for now only because it is three weeks old as a release, has 3 stars and 6 open issues, and moves daily. Revisit if `simonepri/ifttt-lint` stalls.

## Risks with the recommended one

1. One maintainer, 0.x, releases about monthly. A bump can change behaviour; we pin and bump deliberately.
2. The composite Action runs `cargo install --path` on every run: build time on a GitHub-hosted runner is **not measured**. If it is slow, install the release tarball in `ci.yml` and check its published `.sha256` (assets: `ifttt-lint-x86_64-unknown-linux-gnu.tar.gz` and `.sha256`) instead of using the Action.
3. `dtolnay/rust-toolchain@stable` inside the Action is not pinned and we cannot pin it. It runs with the default `GITHUB_TOKEN` of the job; use `permissions: contents: read`.
4. The skip is a commit-message tag, readable by anyone who can push a branch. It is also the only skip (no label). Our rule would be: a `NO_IFTTT=` needs a reason, and a reviewer reads it.
5. Open upstream issue #58: a Caddyfile `"/*"` wildcard hides later directives. Not relevant to our file types.
6. A marker added in the same PR as the content it guards does not fire (new pair, "the directive is being established"). So the first PR that adds a marker is not checked; later ones are.

## Recommendation

**Adopt `simonepri/ifttt-lint` now.** Pin `simonepri/ifttt-lint@26734f904fa1216c78ec3d177c77f6a89e020fa9 # v0.11.3` as a job in `ci.yml`, on `pull_request` only (the push-to-main structural run is optional), `permissions: contents: read`, `actions/checkout` as already pinned. Start with markers on the known pairs: `packages/config/src/free-embedding.ts` with `infra/variables.tf`, and docs that quote the same value.

```ts
// LINT.IfChange(free_embedding)
export const FREE_EMBEDDING_MODEL = "...";
// LINT.ThenChange(//infra/variables.tf:free_embedding)
```

```hcl
# LINT.IfChange(free_embedding)
variable "free_embedding_model" { default = "..." }
# LINT.ThenChange(//packages/config/src/free-embedding.ts:free_embedding)
```

Fallback if the build time is bad: the same tool as a pinned release tarball with its `.sha256` in `ci.yml`. "Build our own" is not needed: a script would have to rebuild labelled blocks, range diffs and comment parsing for four file types.

## Open questions

- Not run. Before merging the CI job, run it once on a branch with a deliberate one-sided change and confirm it exits 1, and with a malformed marker (missing `ThenChange`) and confirm it also fails. Also time the `cargo install` step.
- Whether `trunk` needs an account was not verified; irrelevant to the recommendation.
- `derhnyel/ifttt` docs (`docs/cli.md`, supported files) were read only in part.
- Whether the repo wants a PR-label skip on top of `NO_IFTTT=`: a decision for the owner; it would be an `if:` condition in `ci.yml`, not a feature of the tool.
