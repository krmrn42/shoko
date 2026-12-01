# Test accounts for agents

What agents use to check their own work against real vendors, where it is kept, and who may use it (issue #218, owner decisions of 2026-11-28 on #214 D and #218). Nothing here is ever printed, logged, committed or pasted; it is passed by file path.

| Means | Where | Who may use it | For |
|---|---|---|---|
| GitHub organization `testshoko` | github.com/testshoko | `release`, `journey-tester` | The only organization an agent may install an app in, create or delete repositories in, or change settings of. `stillshokobot` is an owner of it (since 2026-12-01) |
| GitHub account `stillshokobot` | the three items below | `release`, `journey-tester` | The only GitHub account an agent may act as. Never the owner's account, never another organization; its own personal account only as the Rules below allow |
| its browser session | `~/.config/shoko/browser/stillshokobot/` (mode 700), a Chromium profile | through `stillshokobot.mjs` only | GitHub's web pages: installing an app, approving an authorization, "Confirm access" |
| its passkey | `~/.config/shoko/github/stillshokobot-passkey.json` (mode 600) | through `stillshokobot.mjs` only | Signs the profile in again when the session lapses, and answers "Confirm access", from a virtual security key in Chromium. No password or 2FA code is stored |
| its token | `~/.config/shoko/github/stillshokobot-token` (mode 600), classic, scope `repo` | `release`, by `Authorization` header, never on a command line | The REST API: repositories in `testshoko`, adding and removing repositories on an installation (`/user/installations/...`). A copy is the Secret Manager secret `smoke-test-github-pat`, for `scripts/smoke-prod.sh --webhook` (owner, 2026-12-01, #51): a new token goes to both |
| Stripe test-mode key | `~/.config/shoko/stripe-test-key` (mode 600); in CI the repository secret `STRIPE_TEST_KEY` | the Stripe test-mode run only | `kb/dev-guide.md`, "Stripe test-mode run" |
| Google | no account | | Below |

`~/.config` is `$XDG_CONFIG_HOME` when that is set.

## stillshokobot

```sh
node .claude/tools/test-accounts/stillshokobot.mjs setup   # the owner, once, and again when check fails
node .claude/tools/test-accounts/stillshokobot.mjs check   # signed in (by session or passkey), and the token's login and scopes (not its rights in testshoko)
```

**Setup** opens a Chromium window on the profile and walks the owner through three steps in it: sign in as `stillshokobot` (password and 2FA as usual; neither is kept), add a passkey under "Passkeys" (the window's own virtual security key answers it, and the script saves that key), and create the classic token with the `repo` scope, which the owner pastes into the terminal without it being shown. It ends with `check`.

**From a Playwright script:**

```js
import { openAsBot, ensureSignedIn, confirmAccessIfAsked } from "../../.claude/tools/test-accounts/stillshokobot.mjs";
const { context, page } = await openAsBot(); // headless; every page gets the security key
await ensureSignedIn(page); // the saved session, else the passkey; throws if neither works
// ... GitHub pages as stillshokobot; after a sensitive step: await confirmAccessIfAsked(page)
await context.close();
```

One browser at a time: Chromium locks a profile while it is open. Use `playwright-core` from the repository (`pnpm install`) and the system Chromium (`E2E_CHROMIUM` names another).

**Rules.** Act only in `testshoko`. One exception (owner, 2026-12-01, #123): a check that needs an app installed on, and uninstalled from, an account other than `testshoko` uses `stillshokobot`'s personal account, and reverses everything in the same check: the app uninstalled, what it created there and in Shoko deleted, the account as it started. Never change `stillshokobot`'s own settings (password, 2FA, passkeys, emails, tokens): that is the owner's `setup`. Delete what a check created there unless the brief says to keep it. When `check` fails, the agent reports it as an owner action ("run stillshokobot setup") and does not work around it.

**The passkey's signature counter** is set to the current time in seconds each time the key is loaded, so it grows from one use to the next without writing back to the file; a site that sees a counter go down may take the key for a clone.

## Google

No agent has a Google account, and none is made: Google asks for a phone for a new account and often refuses sign-ins from an automated browser. What can be simulated is simulated:

| Where | What an agent checks | How |
|---|---|---|
| Local stack | The whole flow, Shoko's side: sign-in and sign-up, a new account, a Workspace account, the same address under a second Google account, an unverified address, a refused address, Cancel, Google failing, and a sign-in that started from an MCP authorization request (#196, check 1) | The fake Google the stack serves (`shoko-dev-stack`); `journey-tester` |
| Production, up to Google's page | Shoko sends the browser to `accounts.google.com` with the production client id, `redirect_uri` `https://stillshoko.com/api/auth/callback/google`, scopes `openid email profile`, `prompt=select_account`, a `state` and a PKCE challenge; Google answers that URL with its sign-in page, not an error (`redirect_uri_mismatch`, `invalid_client`, `deleted_client`) | `release`: start "Continue with Google" in a browser and stop on Google's page, or `POST /api/auth/sign-in/social` and fetch the URL it returns |
| Production, Shoko's callback | A callback with `error=access_denied`, with no `state`, and with a `state` that is not this browser's ends on Shoko's sign-in page with its message, and signs nobody in | `release`, from a browser with no session |

What is left is a real Google account finishing the sign-in, which tests Google's settings for the client (consent screen, publishing status), not Shoko's code. It is an owner check, listed in the lead's `What you need to do`, only when those settings or the client's secret change.
