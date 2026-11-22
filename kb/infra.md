# Infrastructure

Google Cloud project **`stillshoko`** (display name "Shoko"), project number **671821410117**, billing account `019291-2CC1C9-145786`, region `us-central1`. Terraform in `infra/`, state in `gs://stillshoko-tfstate` (versioned, uniform access, public access prevented). Decisions: D8, D13, D14, D15, D23.

## What exists

| Thing | Name |
|---|---|
| Service accounts | `web-runtime`, `mcp-runtime`, `worker-runtime`, `tasks-invoker`, `deployer` (all `@stillshoko.iam.gserviceaccount.com`). Names are `*-runtime` because account ids need 6+ characters. |
| Artifact Registry | Docker repo `us-central1-docker.pkg.dev/stillshoko/shoko`; keeps the 5 most recent versions, deletes untagged after 3 days |
| Cloud Tasks queue | `sync-jobs` (not `sync`: that name was reserved by an earlier deleted queue for a week). 2 dispatches/s, 3 concurrent, 5 attempts, backoff 10s to 300s |
| Workload Identity Federation | pool `github`, provider `github`, condition `assertion.repository == "krmrn42/shoko"`, bound to `deployer` |
| Budget | "Shoko monthly", $5, alerts at 50%, 90%, 100% of actual spend, emails billing admins |
| APIs | run, artifactregistry, secretmanager, cloudtasks, cloudscheduler, iam, iamcredentials, sts, cloudresourcemanager, aiplatform, billingbudgets, monitoring, logging (plus serviceusage, cloudbilling) |

Secrets (containers; Terraform never sees values) and who may read them:

| Secret | Env var | Readers | Value |
|---|---|---|---|
| `database-url` | DATABASE_URL | web, mcp, worker | none yet (owner action 3) |
| `better-auth-secret` | BETTER_AUTH_SECRET | web, mcp | generated |
| `token-encryption-key` | TOKEN_ENCRYPTION_KEY | web, worker | generated, 32 random bytes base64 |
| `turbopuffer-api-key` | TURBOPUFFER_API_KEY | mcp, worker | none yet |
| `voyage-api-key` | VOYAGE_API_KEY | mcp, worker | none yet (owner action 4) |
| `resend-api-key` | RESEND_API_KEY | web | none yet |
| `stripe-secret-key` | STRIPE_SECRET_KEY | web, worker | none yet |
| `stripe-webhook-secret` | STRIPE_WEBHOOK_SECRET | web | none yet |
| `worker-shared-secret` | WORKER_SHARED_SECRET | web, worker | generated |

Other bindings: `web` and `worker` are Cloud Tasks enqueuers on `sync-jobs` and may act as `tasks-invoker`; `mcp` and `worker` have `roles/aiplatform.user`; `deployer` has `artifactregistry.writer` on the repo, `run.developer` on the project, `serviceAccountUser` on the three runtime accounts, and `storage.objectAdmin` on the state bucket only.

```mermaid
flowchart LR
  GH[GitHub Actions krmrn42/shoko] -->|OIDC token| WIF[WIF pool github]
  WIF -->|workloadIdentityUser| DEP[deployer]
  DEP -->|push| AR[Artifact Registry shoko]
  DEP -->|deploy revisions| RUN[Cloud Run web, mcp, worker]
  WEB[web-runtime] -->|enqueue| Q[Cloud Tasks sync-jobs]
  Q -->|OIDC as tasks-invoker| RUN
  SCH[Scheduler worker-tick] -->|OIDC as tasks-invoker| RUN
```

## Plan and apply

You need your own gcloud login and ADC (`gcloud auth application-default login`). The Terraform provider bills API calls to the project (`user_project_override`), which is what lets the budgets API accept user credentials.

```sh
infra/bootstrap.sh          # idempotent; project, billing link, base APIs, state bucket
cd infra
terraform init
terraform plan
terraform apply
```

Never change your default gcloud project for this; pass `--project=stillshoko`.

## Deploy workflow

`.github/workflows/deploy.yml`, `workflow_dispatch` only. It exchanges a GitHub OIDC token for a short-lived `deployer` identity through WIF (no keys, no secrets in GitHub), builds `apps/{web,mcp,worker}/Dockerfile` with the repo root as context, pushes tags `<sha12>`, then runs a targeted `terraform apply -refresh=false -target=google_cloud_run_v2_service.svc` with the new tags. Non-secret settings are GitHub repository variables: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`.

The deployer cannot read secrets or change IAM, so the first creation of the services (which adds public and private invoker bindings) and the Scheduler job is done locally by the owner, after the first images are pushed:

```sh
terraform apply -var deploy_services=true -var web_image_tag=... -var mcp_image_tag=... -var worker_image_tag=...
```

Add `-var 'optional_secrets_ready=["voyage-api-key"]'` (and the others) once those secrets have values; Cloud Run refuses to deploy a reference to a secret with no version. Set `embedding_provider=voyage` at the same time if wanted.

## Add a secret value

```sh
printf %s "$VALUE" | gcloud secrets versions add stripe-secret-key --project=stillshoko --data-file=-
```

Keep one active version per secret: disable the old one afterwards (`gcloud secrets versions disable N --secret=NAME --project=stillshoko`). Cloud Run reads `latest`, so redeploy (or wait for a new instance) to pick up a change.

## Tear down

```sh
cd infra && terraform destroy          # then:
gcloud projects delete stillshoko      # removes everything, including the state bucket, after 30 days
```

`terraform destroy` leaves the state bucket and APIs (`disable_on_destroy = false`). Deleting the project is the clean exit.

## Deliberately not created yet

- Cloud Run services `web`, `mcp`, `worker`, their invoker bindings and the `worker-tick` Scheduler job (written in `infra/services.tf`, gated by `deploy_services = false`; no images exist).
- Custom domain, DNS, TLS (D19 is open).
- Secret values for database, turbopuffer, Voyage, Resend and Stripe (owner actions).
- Monitoring alerts and dashboards (no paid monitoring, D23).
- Anything with a standing cost: load balancer, NAT, VPC connector, database, min instances above zero.

## For the app code

`services.tf` sets these env vars on every service that has the secret: DATABASE_URL, BETTER_AUTH_SECRET, TOKEN_ENCRYPTION_KEY, TURBOPUFFER_API_KEY, VOYAGE_API_KEY, RESEND_API_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, WORKER_SHARED_SECRET, plus plain EMBEDDING_PROVIDER, TURBOPUFFER_REGION, WEB_PUBLIC_URL, MCP_PUBLIC_URL, WORKER_URL, GCP_PROJECT_ID, TASKS_QUEUE (`sync-jobs`), TASKS_LOCATION, TASKS_INVOKER_SA. Reconcile with `packages/config`. The Scheduler job POSTs to `WORKER_URL` + `/internal/tick` (variable `worker_tick_path`) with an OIDC token whose audience is the worker URL; the worker must also verify the audience on Cloud Tasks calls.
