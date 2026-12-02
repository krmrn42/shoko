---
name: shoko-dev-stack
description: Run an isolated local Shoko (web, MCP, worker, database, fake vendors) with seeded test accounts, and click through it with Playwright. Load when you need the app running or a user journey validated.
---

# Local stack and journeys

Goal: any agent can have a private, realistic Shoko running in a minute and prove a user journey works, without touching another agent's data, a real vendor or production.

## Stack

```sh
pnpm stack up      # own database, free ports, migrations, seed, all three apps; prints URLs, accounts, API key
pnpm stack status  # the same, plus whether each service is healthy (also in .stack.json)
pnpm stack mail <address>   # latest email the web app sent to that address: subject and links
pnpm stack up --stripe   # the same with Stripe test mode and a movable clock (kb/dev-guide.md, "Stripe test-mode run"); the test key is read from `~/.config/shoko/stripe-test-key` or the file `STRIPE_TEST_KEY_FILE` names (on the owner's machine the main checkout's `.env`: `shoko-testing`); Stripe's webhooks do not arrive by themselves
pnpm stack down    # stop and drop the database
```

Needs `pnpm install` and the local Postgres (`docker compose up -d`, port 55432); no `.env`. One stack per worktree, named after it; a second `up` changes nothing, and `up` replaces a stack that is not healthy. Code edits reload (`next dev`, `tsx watch`). Logs are in `.stack/logs/` (`web.log`, `mcp.log`, `worker.log`).

Nothing real is contacted: the index is a local fake turbopuffer, embeddings are the fake embedder, email goes to `web.log`, the GitHub App is not configured, Stripe only with `--stripe`. Connecting a source by authorization runs against a fake OAuth provider the stack serves: the "Fake provider" tile on Add library (its URL and controls to revoke or expire grants are printed by `stack up`). Sign-in with Google runs against a fake Google the stack serves ("Continue with Google" on sign-in and sign-up leads to its account chooser): `gina.newcomer@gmail.com` is not registered, `owner@acme.test` is the seeded owner as a Google Workspace account (Google opens that account) and is listed a second time as "Acme Owner (new Workspace)", a different Google account with the same address (it is added to the same Shoko account; Settings, Ways to sign in lists both), `una.unverified@gmail.com` is not verified by Google, `josé.accent@gmail.com` is an address Shoko refuses and `olga@otherbox.test` is one Google is not authoritative for (refused: only Gmail addresses and Workspace accounts sign in with Google); any other address can be typed in (tick "Google Workspace account" unless it is a Gmail address; a "Google account id" of your choosing makes it a different Google account with that address), and Cancel and "Make Google fail" are links there. Nothing is sent to any of these addresses. `STACK_GOOGLE=off pnpm stack up` starts web without a Google client. So adding or syncing a GitHub library does not work in a stack; the seeded libraries were indexed by the real sync engine from documents in `apps/mcp/scripts/stack-seed.ts`. The seed refuses any database that is not local.

## Test accounts

All have the password `shoko-dev-password` and sign in through the normal form. There is no test-only login path in the product.

| Account | Is |
|---|---|
| `owner@acme.test` | Owner of Acme: library `handbook` (ready, 5 documents), group Engineering with the grant, agent `docs-agent` in it with an API key (printed by `stack up`, `seed.apiKey` in `.stack.json`) |
| `admin@acme.test` | Admin of Acme, in Engineering |
| `member@acme.test` | Member of Acme with no grant: must see no library |
| `owner@other.test` | Owner of Other Co, with its own library `notes`: must see nothing of Acme |
| `new@fresh.test` | Not registered: use for sign-up; read the verification link with `pnpm stack mail` and open it in the browser that signed up |

MCP: `POST <mcp url>/mcp` with `Authorization: Bearer <api key>`. `heron` occurs only in Acme's documents and `zeppelin` only in Other Co's, so a leak across organizations is one `grep` away. The product's limits apply and shape a journey: 5 sign-ups an hour from one network address, 3 libraries on the free plan, one manual Sync now per library per hour. `down` then `up` resets everything.

Nothing calls the scheduler: for retries, scheduled syncs and recovery after a provider event, `POST <worker url>/internal/tick` with the shared secret in `.stack.json` (usage is recorded only for the day a tick runs). Stop the stack before `pnpm build` in the same worktree: they share `apps/web/.next`. A new library is readable over MCP only by principals with a grant: `docs-agent` is in Engineering, not Everyone.

## Validating a journey

- State the journey as the user's goal and the observable result ("a member without a grant cannot find the library by search").
- Drive the real UI with Playwright as that account. Assert on what the user sees, not on the database.
- Always headless: the owner works on this machine, and a browser window that opens takes over their screen. A script that launches Chromium through the Playwright library is headless by default; never pass `headless: false`. If it says `Executable doesn't exist`, the build it wants is not installed: run `pnpm exec playwright-core install chromium-headless-shell` once (into the shared `~/.cache/ms-playwright`), rather than an `executablePath` to another build. Use the browser tools only if they run headless, and read the log before the stack goes down.
- Capture desktop, phone (390 px wide) and dark screenshots of each new or changed screen into your scratch folder, and look at them against the UI canon in `shoko-map`. Wait a moment after changing theme or viewport: a transition frame looks like a disabled control.
- Check the browser console and the three app logs for errors. Under `next dev` the console repeats "Applying inline style violates the following Content Security Policy directive"; that one is known and not yours.
- Report per step: did, saw, verdict. A journey you could not finish is a failure with its reason, never a pass.

To have a journey checked independently, give the `journey-tester` agent the branch, the journey and the expected result.

Production journeys belong to the `release` agent (`watch` runs only the read-only MCP half of the smoke test, daily): sync, search and MCP with the standing smoke-test account (`kb/infra.md`, "Production smoke test"); sign-up and deletion with a throwaway `delivered+<tag>@resend.dev` account, verified through its real email, deleted afterwards.
