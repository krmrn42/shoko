---
title: Troubleshooting
description: Fixes for sign-in loops, empty library lists, failed syncs and missing results.
---

# Troubleshooting

## I cannot sign in

- No verification email: check spam, then press **Send the link again** (it appears after you sign up, and when sign-in says "Wrong email or password"). "We could not send the email" means sending failed on our side; try again in a minute.
- Sign-in says "Wrong email or password" right after signing up: you have not opened the verification link yet. Until then sign-in answers as for a wrong password, whatever you type.
- The verification link took you to "Choose your password": you opened it in a different browser or device from the one you signed up in (or someone else signed up with your address). Choose a password there; that verifies the address and signs you in on that device. Opened in the browser you signed up in, the link signs you in directly.
- An invitation said "We did not email it": too many invitations went out recently from you, your organization or to that address. Copy the link from the Members page and send it yourself.
- "That verification link did not sign you in.": a link works once, for 24 hours, and only exactly as we sent it; it also stops working when the address is verified another way, for example by signing in with Google. Sign in; if the address still needs verifying, sign-in offers to send a new link.
- Your Google account's email address changed. A Shoko account belongs to its address, so **Continue with Google** now opens the Shoko account of the new address if there is one (**Settings**, **Account** says so when it happens, and we email both addresses). The account for the earlier address is unchanged, except that this Google account no longer opens it: sign in to it with that address and its password; if it never had one, use **Forgot password?**, which sends a link to that address.
- An email says "A Google account was added to your Shoko account": a Google account that Google says holds your address signed in to your account and was not one of its ways to sign in until then, so it became one. This email is sent every time a Google account is added. The email names it by the name Google gave us. Nothing was removed: your password, any Google account added earlier, signed-in browsers, API keys and connected clients are as they were. If it was you (your first **Continue with Google**, or your organization moved to a new Google Workspace), there is nothing to do. If you do not recognise it (for example, it belongs to someone who had this address before you), remove it: see the next point. If the account has a password you did not choose, replace it as well with **Forgot password?**, which also signs out every browser. API keys and connected AI clients set up earlier keep working whoever set them up: review them on **Agents** and **Connect**.
- See or remove the Google accounts that sign in to your account: open **Settings**, then **Account**, and find **Ways to sign in**. The list shows whether the account has a password and every Google account, with the name Google gave us, when it was added and last used, and **This browser** on the one you are signed in with now. Press **Remove** next to one, then confirm it is you:
  - If the account has a password, type it and press **Remove this Google account**.
  - If it has no password, you confirm with Google instead: press **Continue with Google**, sign in with another Google account from the list, and press **Remove** again within 5 minutes. A Google account cannot confirm its own removal. If Google or Shoko refuses that sign-in, you come back to **Settings** with the reason; the messages are the ones listed under **Continue with Google** below.
  - "The only way to sign in" stands in place of **Remove** when the account has no password and no other Google account. Set a password first (**Profile** on the same page, **Email me a link to set a password**).
  - "That is not your password.": type the password of this Shoko account, not your Google password. Forgot it? Sign out and use **Forgot password?**.
  - "Confirm with your password, or sign in with another Google account of this Shoko account and try again within 5 minutes.": more than 5 minutes passed since you signed in with Google. Press **Remove** and **Continue with Google** again.
  - "Enter your password.": the password field was empty.
  - "Your password is still being checked. Press the button once more.": the button was pressed several times at once and an earlier press is still being checked. Press it once more. (Rarely this shows for up to a minute after a failure on our side; wait a minute and press once.)
  - "Too many wrong passwords from this browser.": 5 wrong passwords were typed in this browser within 15 minutes, so it is not asked again for now. Sign out and sign in again, then try once more, or wait 15 minutes. If you forgot the password, use **Forgot password?** on the sign-in page. Wrong passwords typed in another browser never stop yours.
  - After removing: every other browser is signed out and we send the email "A Google account was removed from your Shoko account". The line above the list says whether that email was sent. The removed account stays in the list marked **Removed** and cannot sign in (the list keeps the 10 most recently removed). To let it in again, press **Allow again** and confirm the same way; we send the email "A removed Google account may sign in to your Shoko account again", and it is added back the next time it signs in.
- "Google accounts were allowed again 3 times on this account in the last hour.": **Allow again** works 3 times an hour per account. Wait an hour, then allow it. Removing a Google account and **Sign out everywhere else** are not limited.
- An email says "Many changes to the ways to sign in to your Shoko account": within an hour, Google accounts on your account were allowed again, or moved to another Shoko account, 20 times. The email describes the latest of these changes. For the rest of that hour such repeats are not emailed one by one; a Google account that is removed, and one that is added, are still emailed every time. Open **Settings**, **Account**, **Ways to sign in** and look at what is there now. If you did not make these changes, choose a new password with **Forgot password?** (it signs out every browser), remove any Google account you do not recognise, press **Sign out everywhere else**, and write to support@stillshoko.com.
- Sign out the other browsers: **Settings**, **Account**, **Ways to sign in** says how many other browsers are signed in to your account. Press **Sign out everywhere else** and confirm it is you as above; every browser except the one you are using is signed out, and your password stays as it is. (The box "Also sign out my other browsers when the password changes" under **Profile** does the same as part of changing the password.) API keys and connected AI clients keep working. Do this when someone else may still be signed in, for example a person who had your address before you.
- Forgot the password: **Forgot password?** on the sign-in page. The link works once, for 1 hour. Setting a new password signs you out everywhere.
- You signed up with **Continue with Google** and have no password: keep using **Continue with Google**. To also sign in with your email address, open **Settings**, then **Account**, and press **Email me a link to set a password**. Open the link in the email "Set a password for your Shoko account" and choose the password there; that signs you out everywhere, and the link works once, for 1 hour. **Forgot password?** on the sign-in page does the same.
- **Continue with Google** brought you back to sign-in with a message. Nothing was created; what to do depends on the message:
  - "Sign-in with Google was cancelled.": you pressed Cancel at Google. Press **Continue with Google** again.
  - "Google has not verified this email address.": Shoko signs you in with Google only for an address Google has verified. Verify the address in your Google account, choose another Google account, or create a Shoko account with your email and a password.
  - "Shoko cannot accept this address through Google.": **Continue with Google** works for addresses that end in @gmail.com and for Google Workspace accounts. Your Google account is neither, so sign in or create your account with that email address and a password instead.
  - "This Google account no longer matches your Shoko account.": the email address of your Google account changed since you last signed in, and a Shoko account belongs to its address. Sign in to the old account with its email address and password; **Forgot password?** sets one if you have none. Or create a Shoko account with the new address: once that address is verified, **Continue with Google** opens the new account.
  - "This Google account was removed from your Shoko account.": someone signed in to the Shoko account for this address and removed this Google account in **Settings**, **Account**. Sign in with the account's password (or **Forgot password?**) or with another Google account that holds the address; to use this one again, open **Settings**, **Account**, **Ways to sign in**, and press **Allow again** next to it.
  - "This Shoko account already has 10 Google accounts.": a Shoko account can be opened by at most 10 Google accounts, so this one was not added. Sign in with the account's password or with one of those Google accounts, open **Settings**, **Account**, **Ways to sign in**, remove one that is no longer used, then press **Continue with Google** again.
  - "Too many Google accounts were added to this Shoko account in the last hour.": an account accepts 10 newly added Google accounts an hour. Try again in an hour, or sign in with the password or a Google account the account already has.
  - "Sign-in with Google was started twice.": two sign-ins for the same address arrived at once (a double click, or two tabs). Press **Continue with Google** once more.
  - "That sign-in link was already used or has expired.": you opened an old page from the trip to Google, or spent more than 5 minutes there. Press **Continue with Google** to start again.
  - "Shoko cannot use this email address.": the address has more than 254 characters, or letters outside unaccented English ones. Choose another Google account, or sign up with a different address.
  - "Too many accounts were created from your network.": at most 5 new accounts an hour can be created from one network. Try again in an hour. Signing in to an account you already have is not limited this way.
  - "This address has a Shoko account that is waiting for email verification.": use **Forgot password?** to choose a password for it; after that **Continue with Google** opens the same account.
  - "Sign-in with Google did not work.": Google or Shoko failed. Try again, or sign in with your email and password.

## The agent gets a 401 or keeps asking me to sign in

- The browser shows "Could not connect the application": the application's request to connect could not be accepted, and nothing was connected. "Shoko does not know this application" means its registration is gone: remove Shoko from the application and add it again. "The application gave an address Shoko does not trust" means the request asked to send you somewhere that is not registered for that application: if you followed a link someone sent you, do not use it again. For anything else, go back to the application and connect again. The page shows an error code (for example `invalid_scope`); quote it if you ask for help. Until you have allowed an application on Shoko's consent page, Shoko shows its errors on this page and never sends you on to the application's address, so a link that only looks like a connection cannot take you anywhere else.
- Interactive client: remove the server from the client and add it again, then sign in once. Make sure you complete the consent screen in the browser.
- API key: check that the variable is set in the process that starts the client, that the header is exactly `Authorization: Bearer shk_...`, and that the key was not revoked.
- Using a header and OAuth together: when a client has an `Authorization` header configured it may not fall back to OAuth. Use one or the other.

## `list_libraries` returns nothing

You have not been granted a library. Owners and admins see every library in their organization. Members and agent identities need to be in a group that has a grant. Ask an admin, or see [Teams and access](/docs/teams-and-access). If you just added a library, it also needs to exist in the organization you signed in to.

## A tool says the library is not accessible

The error is `Library not found or not accessible`. Shoko gives it for a library that does not exist, one you may not read, and one being deleted. Run `list_libraries` and use an id or name from it.

## A library is stuck or failed to sync

Open the library in the dashboard and read the last error. The usual causes:

- The token expired or was revoked. Create a new one and replace it.
- The token does not cover the content, such as a Notion integration that pages were never shared with.
- GitHub through the Shoko app: the app was uninstalled or suspended, or the repository was removed from the installation. The library says which. Install the app again and add the repository as a new library, ask an owner to unsuspend it, or add the repository to the installation on GitHub, then press **Sync now**.
- Atlassian: the site address is wrong, or the email is not the account that created the token.
- The organization requires approval for the token and it is still pending.
- There are more libraries than the free plan holds (counted across the free organizations their creator made). See [Sync and limits](/docs/sync-and-limits). A full free plan does not fail a sync; the library shows **Limit reached** instead.
- "Indexing is paused until 00:00 UTC: the free plan indexes up to {{freeDailyMb}} MB of text a day per person": you have indexed that much today across the free organizations you created (deleted libraries count too). The sync resumes by itself after midnight UTC.
- "Free-plan indexing is paused until 00:00 UTC": the free plans' shared daily capacity is used up, which takes many people indexing on the same day. The sync resumes by itself after midnight UTC.
- A GitHub library says it "was added before GitHub repositories went through the Shoko GitHub App": it was added by URL or with a token, which Shoko no longer uses. What was indexed stays searchable. Delete the library and add the repository from **Add library**, **GitHub**.
- The source returned no documents, so Shoko kept the existing index. Check the token's access.

Fix the cause, then press **Sync now** on the library's page (once an hour per library on the free plan, every 5 minutes on a paid plan; the page shows when). Replacing a token starts a sync by itself, within the same limit. Until a sync succeeds, agents can still search what was indexed before.

## Search does not find something I know is there

- It may be newer than the last sync. Check `last_synced_at`.
- It may have been skipped: binaries, lockfiles, vendored, build and generated files, and documents over 1 MB of text are not indexed. See the source page.
- Try `grep` for exact strings, or `glob` to see whether the path is there. Paths are case-sensitive.
- `semantic` mode can miss exact names. Use `hybrid` (the default) or `keyword`.
- The library may show **Limit reached**: the free plan's size limit (or a paid plan's spending limit) is used up, so new documents and changes that make a document larger are not indexed until there is room. Deletions and other changes are still picked up. On a paid plan it can also be the updates limit (the larger of 1 GB and the most text stored, per billing period): changed documents keep their last indexed version until the period resets. The library's page says which. See [Sync and limits](/docs/sync-and-limits).

## A tool says it was rate limited

`Rate limit reached. Retry in N s.` Each person or agent gets about 60 tool calls in a burst, then one per second. An organization as a whole gets about 300 calls in a burst, then five per second, and runs at most two `grep` calls at a time (`Too many grep calls are running for your organization`). Wait and retry.

## Search says keyword results shown, or semantic search allowance used

- `...keyword results shown. Your organization has used today's semantic search allowance (10,000,000 query tokens a UTC day); it resets at 00:00 UTC.` Your organization's `semantic` and `hybrid` searches together used today's 10,000,000 query tokens (a query counts its length in bytes plus 64, so about 80,000 typical questions). `hybrid` still answers, ranked by keyword only; `semantic` returns `Use mode keyword or hybrid, or wait until 00:00 UTC.` Use `keyword` or `grep` until 00:00 UTC, when the allowance starts again. It is the same on every plan.
- `...keyword results shown. Your organization is sending semantic searches faster than Shoko allows (about one a second); retry in a minute.` Your organization's agents together made more than about 66 `semantic` or `hybrid` searches in the last minute. Slow down, use `keyword` for exact words, or retry in a minute.
- `...keyword results shown. Semantic search is busy across Shoko right now; retry later.` (or, in `semantic` mode, `Semantic search is busy across Shoko right now.`) Many organizations searched at once, or the embedding provider is at its limit. Retry later, or use `keyword`.
- `semantic ranking was unavailable for <library>; keyword results shown.` with nothing after it: turning the query into a vector failed for a moment. Retry, or use `keyword`.

## I cannot add a library

On the free plan, one person can add up to {{freeAddsPerDay}} libraries a day (UTC), counting libraries deleted since. The limit resets at 00:00 UTC.

- **Add library** shows no tiles, only "The free plan holds {{freeLibraries}} libraries. Delete one to add another.": the plan is full. Delete a library{{orUpgrade}}. See [Sync and limits](/docs/sync-and-limits).
- "N more fit. You selected M: untick K. Nothing was added.": the GitHub repositories you ticked are more than the free plan still holds. Untick that many and add again; nothing was added in between.

## A library name is refused

- "Use one line of visible characters. This name holds a zero-width space (U+200B) after "Sales": remove it." The name contains a character you cannot see, usually pasted in with the text. The message says which one and what stands before it. Delete the text around that spot and type it again. Emoji and every script are fine.
- "Use 140 characters or fewer."
- "A library with that name exists." Names are compared without case and without invisible characters, so `Team notes` and `team NOTES` are the same name. Choose another.

## ChatGPT or Claude does not show the option to add a server

Adding custom MCP servers depends on your plan and on workspace permissions. Ask your workspace admin.

## Still stuck

Email [{{support}}](mailto:{{support}}) with the client you use, what you expected, and what happened. Do not include keys or tokens.
