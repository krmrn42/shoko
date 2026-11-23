---
name: shoko-dev-stack
description: Run an isolated local Shoko (web, MCP, worker, database, fake vendors) with seeded test accounts, and click through it with Playwright. Load when you need the app running or a user journey validated.
---

# Local stack and journeys

Goal: any agent can have a private, realistic Shoko running in a minute and prove a user journey works, without touching another agent's data, a real vendor or production.

## Stack

```sh
pnpm stack up      # own database, free ports, migrations, seed, all three apps; prints URLs
pnpm stack status  # URLs, ports, database (also in .stack.json)
pnpm stack mail <address>   # latest email sent to that address, with its links
pnpm stack down    # stop and drop the database
```

One stack per worktree, named after it. Vendors are faked: in-memory search index, fake embedder, email to the console, no Stripe, GitHub mocked. The seed refuses any database that is not local.

## Test accounts

All have the password `shoko-dev-password` and sign in through the normal form. There is no test-only login path in the product.

| Account | Is |
|---|---|
| `owner@acme.test` | Owner of Acme: one ready library with content, one agent with an API key (printed by `stack up`), a group with a grant |
| `admin@acme.test` | Admin of Acme |
| `member@acme.test` | Member of Acme with no grant: must see no library |
| `owner@other.test` | Owner of another organization: must see nothing of Acme |
| `new@fresh.test` | Not registered: use for sign-up; read the verification link with `pnpm stack mail` |

## Validating a journey

- State the journey as the user's goal and the observable result ("a member without a grant cannot find the library by search").
- Drive the real UI with Playwright as that account. Assert on what the user sees, not on the database.
- Capture desktop, phone (390 px wide) and dark screenshots of each new or changed screen into your scratch folder, and look at them against the UI canon in `shoko-map`.
- Check the browser console and the three app logs for errors.
- Report per step: did, saw, verdict. A journey you could not finish is a failure with its reason, never a pass.

To have a journey checked independently, give the `journey-tester` agent the branch, the journey and the expected result.

Production journeys belong to the `release` agent: throwaway `delivered+<tag>@resend.dev` account, verified through its real email, deleted afterwards.
