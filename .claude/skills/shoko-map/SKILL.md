---
name: shoko-map
description: Where things are in the Shoko repository, the third-party services, and the design, UI and infrastructure canon every change follows. Load before reading or changing code.
---

# Shoko map

Goal: change the right place the first time, and keep the properties customers rely on: tenant isolation, read-only access to sources, honest limits, a calm, monochrome, ink-on-paper product.

Detail lives in `kb/`: `decisions.md` (why), `architecture.md` (C4, data model, flows), `dev-guide.md` (rules, where to add things, sync and search internals), `infra.md` (production, runbooks, every verification), `security-review.md` (what attackers already tried). Read the section you need; do not re-derive it.

## Where

| Path | Holds |
|---|---|
| `apps/web` | Next.js: `(marketing)`, docs, dashboard `(app)/app`, `/api/auth` (OAuth authorization server), `/api/github/*`. Text in `content/docs` and `content/pages` |
| `apps/mcp` | Hono MCP endpoint, stateless Streamable HTTP; verifies tokens and `shk_` keys |
| `apps/worker` | Hono ingestion: `/sync`, `/internal/tick`, deletion. Private ingress |
| `packages/access` | The only read-access check |
| `packages/auth` | Better Auth setup, sign-up proofs, limits, token verification |
| `packages/db` | Drizzle schema, migrations, test fixtures |
| `packages/search` | turbopuffer, chunking, embedders, grep pool |
| `packages/connectors` | One `Connector` per source, `HttpClient`, GitHub App |
| `packages/mcp-tools` | Tool definitions over access + search |
| `packages/billing` | Plans, limits, metering, Stripe |
| `packages/config` | Typed env per service, logger, canonical host |
| `packages/ui` | Design system |
| `infra/` | Terraform, `deploy.sh` |
| `kb/` | Knowledge base; `server.json` at the root is the MCP registry entry |

## Services

Neon Postgres · turbopuffer (index) · Voyage `voyage-4-lite` (embeddings, training opt-out on) · Resend (email) · Stripe (live) · GitHub App `stillshoko` · GCP project `stillshoko`: Cloud Run, Cloud Tasks, Scheduler, Secret Manager · Route 53 (DNS only). Any public claim about a vendor needs its source in `kb/research/`.

## Design canon

- **Access.** A library id becomes a namespace only after `@shoko/access` returned it. Never trust an organization id, namespace or filter from input. Missing and forbidden answer alike.
- **Tenancy in the schema.** Every table carries `organization_id`; parents are referenced by `(id, organization_id)`.
- **Read-only at the source.** Request the narrowest read scope; tokens are encrypted, minted late, held by the worker only.
- **Sources connect by authorization, never a pasted key** (D25); a provider can be connected many times.
- **Enumeration-safe auth.** Identical answers for known and unknown addresses; limits count before work; address keys through `addressKey`. Read `security-review.md` before touching sign-up, verification, reset or invitations.
- **Fix the class, not the instance.** A bug in one path means checking its siblings.
- **Limits are rules, tested row by row** (`dev-guide.md`, "What a sync may do").
- **Config** through `getConfig()` inside handlers; a service declares each variable it reads, and `infra/services.tf` mounts exactly those.
- **Migrations** are append-only; the journal `when` must be later than the last applied or Drizzle silently skips it. Before merge a branch's own migration may be regenerated in place; then drop and re-create any local database that ran the earlier version.
- **Logs** are JSON through `createLogger`; never tokens, addresses or query text.
- **Errors an agent or user reads say what to do next.**

## UI and UX canon

- Ink on paper, light and dark (D21): the six tokens `bg`, `wash`, `fg`, `muted`, `edge`, `rule`, and nothing else. IBM Plex Sans and Mono. No accent colour, shadow or radius, except in a third party's mark (next rule). State is shown by weight, tone, edges, inversion and words.
- Box only what you act on: inputs, buttons, checkboxes, badges and link tiles get an `edge`; a ghost button (a quiet row action: Remove, Cancel, Copy on a code block) is the one control without. Everything else separates by space, then a `rule`, then a `wash` well. Inversion is for the one primary action, "needs attention" and errors.
- A third party's mark or button is shown as its owner's brand guidelines require (colours, shape, typeface, wording, clear space), from local files in `@shoko/ui` (`third-party.css`), never restyled to ours and never fetched from the owner; read the owner's current page first and cite it with the date in D21a. No official file or no permission: a neutral glyph and the name.
- Sizes, spacing and widths come only from the closed scales in `styles.css` (D21). A step outside them generates no CSS and fails `scales.test.ts`. A new step is a library change and needs its reason.
- Build from `@shoko/ui` primitives; a new primitive goes there, not in an app.
- One obvious path per task. No dead controls, no choice the product can make itself, no field we can derive.
- Words a non-engineer acts on: name the thing, say what happens next, quote limits with numbers.
- Every screen works on a phone, by keyboard, and with no data yet.
- Look at a screenshot of what you built before calling it done.

## Infra canon

- Everything is Terraform in `infra/`; the console is for reading.
- A merge to `main` is deployed automatically (`shoko-deploy`). Never deploy a branch. By hand, for what the workflow cannot do: `release`, as `shoko-deploy` "What stays manual" says. Migrations run before new code serves, so the code already running must work on the new schema.
- Scale to zero; no always-on resource; least privilege per service account; a secret is mounted only where it is read.
- Always pass `--project stillshoko` to gcloud. AWS is the Route 53 zone for `stillshoko.com` only: read and upsert records, nothing else.
- Every production check is recorded in `kb/infra.md` under a dated heading.
