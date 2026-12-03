# GitHub: read-only access for an unattended job (sources for G1 to G13 of #318)

Read 2026-12-03 from docs.github.com, by `curl` of each page's HTML (the raw page, not a summarising fetch tool), text extracted and searched for each sentence. Requested for #334 (Part of #318).

How to read this file: **Quote** is the sentence as it stands on the page that day. **Inference** is the researcher's own reading and is labelled as such. No page shows a last-updated date (searched each page's HTML for one: none), so "date read" is the only date there is. Docs change without notice; re-check on the day a page ships.

## Verdicts

| # | Verdict | Note |
|---|---|---|
| G1 | supported | |
| G2 | supported | page adds a sentence after it: tokens always include read-only access to all public repositories |
| G3 | supported | |
| G4 | supported | page adds: owners of the organization are auto-approved |
| G5 | supported | |
| G6 | supported | |
| G7 | supported | page adds: HTTPS only, not SSH |
| G8 | supported | |
| G9 | supported | page now says "client ID" is the recommended `iss` value; see gaps |
| G10 | supported | page adds a requirement: the app needs the "Contents" repository permission |
| G11 | supported | |
| G12 | supported | |
| G13 | supported | |
| (d) | supported | "sign a JSON Web Token (JWT)" with the private key, on the private-keys page |
| (f) | supported | "Private keys do not expire and instead need to be manually revoked." |
| (h) | not found | no sentence says a read-only Contents permission is enough to clone; see below |

No G was `changed`: every sentence is on its page as #318 quotes it.

## Sources

Pages (all `https://docs.github.com/en/...`):

- PAT = `authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens`, title "Managing your personal access tokens".
- INST = `apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app`
- JWT = `apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app`
- AUTH = `apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation`
- DK = `authentication/connecting-to-github-with-ssh/managing-deploy-keys`, title "Managing deploy keys"
- PK = `apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps`
- BP = `apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app`
- PERM = `apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app`

## Quoted facts (G1 to G13)

### G1: a fine-grained token covers one owner only. Supported.
- URL: PAT. Section: "About personal access tokens" > "Types of personal access tokens" > "Fine-grained personal access tokens".
- Quote: "Each token is limited to access resources owned by a single user or organization."
- Also on the page (step 9 of creating one): "The token will only be able to access resources owned by the selected resource owner."

### G2: you select which repositories. Supported.
- URL: PAT. Section: "Creating a fine-grained personal access token", step 11 (counting the numbered steps from "Verify your email address").
- Quote: "Under Repository access, select which repositories you want the token to access. You should choose the minimal repository access that meets your needs. Tokens always include read-only access to all public repositories on GitHub."
- Step 12 on the page: "If you selected Only select repositories in the previous step, under the Selected repositories dropdown, select the repositories that you want the token to access."

### G3: tied to a person; inactive when access is lost. Supported.
- URL: PAT. Section: "Types of personal access tokens".
- Quote: "Both fine-grained personal access tokens and personal access tokens (classic) are tied to the user who generated them and will become inactive if the user loses access to the resource."

### G4: organization approval; reads only public resources until approved. Supported.
- URL: PAT. Section: "Creating a fine-grained personal access token", the paragraph after "Click Generate token" (step 14).
- Quote: "If you selected an organization as the resource owner and the organization requires approval for fine-grained personal access tokens, then your token will be marked as pending until it is reviewed by an organization administrator. Your token will only be able to read public resources until it is approved. If you are an owner of the organization, your request is automatically approved."
- On the page "pending" is code-formatted.

### G5: permission levels; lifetime can be unlimited unless a policy caps it. Supported.
- URL: PAT. Section: "Creating a fine-grained personal access token", step 7, and "Pre-filling fine-grained personal access token details using URL parameters" > "Supported query parameters".
- Quote (step 7): "Under Expiration, select an expiration for the token. Infinite lifetimes are allowed but may be blocked by a maximum lifetime policy set by your organization or enterprise owner."
- Quote (parameters table, `<permission>` row): "The permissions the token should have. Permissions can be set to read, write, or admin, but not every permission supports each of those levels."
- Also (`expires_in` row): "Days until expiration or none for non-expiring. If not provided, the default is 30 days, or less if the target has a token lifetime policy set." This is the default when pre-filling by URL, not when creating by hand.

### G6: GitHub advises an App for long-lived integrations. Supported.
- URL: PAT. Section: "About personal access tokens".
- Quote: "Personal access tokens are intended to access GitHub resources on behalf of yourself. To access resources on behalf of an organization, or for long-lived integrations, you should use a GitHub App."
- Also on the page, in the note before the steps: "There is a limit of 50 fine-grained personal access tokens you can create. If you require more tokens or are building automations, consider using a GitHub App for better scalability and management."
- Also DK, section "Deploy keys": "For enhanced security and fine-grained control over repository access and permissions, we recommend using a GitHub App instead."

### G7: a token works for Git over HTTPS (clone). Supported.
- URL: PAT. Section: "Using a personal access token on the command line".
- Quote: "Once you have a personal access token, you can enter it instead of your password when performing Git operations over HTTPS."
- Same section: "For example, to clone a repository on the command line you would enter the following git clone command." and "Personal access tokens can only be used for HTTPS Git operations. If your repository uses an SSH remote URL, you will need to switch the remote from SSH to HTTPS."

### G8: App token lifetime; narrowed by repositories and permissions; starts from a JWT. Supported.
- URL: INST. Section: "Generating an installation access token".
- Quote (step 1): "Generate a JSON web token (JWT) for your app."
- Quote: "Optionally, you can use the repositories or repository_ids body parameters to specify individual repositories that the installation access token can access." Next sentences: "If you don't use repositories or repository_ids to grant access to specific repositories, the installation access token will have access to all repositories that the installation was granted access to. The installation access token cannot be granted access to repositories that the installation was not granted access to. You can list up to 500 repositories."
- Quote: "Optionally, use the permissions body parameter to specify the permissions that the installation access token should have. If permissions is not specified, the installation access token will have all of the permissions that were granted to the app. The installation access token cannot be granted permissions that the app was not granted."
- Quote: "The installation access token will expire after 1 hour."
- #318's text said `repositories` or `repository_ids`; the page says so too.

### G9: the job needs the app's private key and ID. Supported.
- URL: JWT. Section: "Generating a JSON Web Token (JWT)" ("About JSON Web Tokens (JWTs)" for the algorithm).
- Quote: "Most programming languages have a package that can generate a JWT. In all cases, you must have a private key and the ID of your GitHub App."
- Quote: "Your JWT must be signed using the RS256 algorithm and must contain the following claims."
- Same page, `exp`: "The time must be no more than 10 minutes into the future."

### G10: an App token can clone. Supported, with a condition #318 does not state.
- URL: AUTH. Section: "Authenticating as a GitHub App installation" > "About authentication as a GitHub App installation".
- Quote: "You can also use an installation access token to authenticate for HTTP-based Git access. Your app must have the "Contents" repository permission. You can then use the installation access token as the HTTP password. Replace TOKEN with the installation access token: git clone https://x-access-token:TOKEN@github.com/owner/repo.git."
- Corroborated on PERM: "If you want your app to use an installation or user access token to authenticate for HTTP-based Git access, you should request the "Contents" repository permission."

### G11: deploy keys: read-only by default, one repository, no reuse. Supported.
- URL: DK. Section: "Deploy keys" > "Pros of deploy keys", "Cons of deploy keys", "Using multiple repositories on one server".
- Quote: "Deploy keys are read-only by default, but you can give them write access when adding them to a repository."
- Quote: "Deploy keys only grant access to a single repository. More complex projects may have many repositories to pull to the same server."
- Quote: "You can't reuse a deploy key for multiple repositories."
- Same section: "Deploy keys with write access can perform the same actions as an organization member with admin access, or a collaborator on a personal repository."

### G12: deploy key drawbacks. Supported.
- URL: DK. Section: "Deploy keys" > "Cons of deploy keys".
- Quote: "Deploy keys are usually not protected by a passphrase, making the key easily accessible if the server is compromised."
- Quote: "Deploy keys are credentials that don't have an expiry date."
- Quote: "Deploy keys aren't linked directly to organization membership. If the user who created the deploy key is removed from the repository, the deploy key will still be active as it isn't tied to the specific user, but rather to the repository."

### G13: one key pair per repository. Supported.
- URL: DK. Section: "Deploy keys" > "Using multiple repositories on one server".
- Quote: "If you use multiple repositories on one server, you will need to generate a dedicated key pair for each one."

## #318's inferences

Facts from a page and the researcher's own readings are kept apart below.

### (d) "The job signs a JSON web token". Supported by a page sentence.
- URL: PK. Section: "About private keys for GitHub Apps".
- Quote: "After you create a GitHub App, you'll need to generate a private key in order to make requests to the GitHub API as the application itself. For example, you need a private key to sign a JSON Web Token (JWT) in order to request an installation access token."
- Also JWT: "Your JWT must be signed using the RS256 algorithm". Its code samples read `JWT.encode(payload, private_key, "RS256")`.

### (f) "The private key is the long-lived secret". Supported by a page sentence.
- URL: PK. Section: "About private keys for GitHub Apps".
- Quote: "Private keys do not expire and instead need to be manually revoked."
- Also BP, section "Private keys": "The private key for your GitHub App grants access to every account that the app is installed on. It must be stored securely and never shared broadly."
- Contrast, same pages: installation tokens last 1 hour (G8) and the JWT at most 10 minutes (G9).

### (h) "Clone" with a read-only Contents permission, options 1 and 2. Not found as one sentence.
What the pages do say, each part separately:
- Option 2 (App): AUTH (G10) says an installation token authenticates Git over HTTP when the app has the "Contents" repository permission, with a `git clone` example. It does not say which level (read or write) is enough. DK, section "GitHub App installation access tokens": "For example, you can generate a token with read-only access to a repository's contents." That sentence says a read-only contents token can exist; it does not say it can clone.
- Option 1 (fine-grained PAT): G7 says a token works for Git over HTTPS and shows `git clone`. PAT's URL-parameters section offers a template named "Read repository contents" (`&contents=read`, "Just contents:read"). No sentence says that a `contents=read` token can clone.
- Inference (the researcher's, not on any page): a Contents-read token can clone a private repository. It follows from the pages above and is how Git over HTTPS is commonly used, but I did not test it and found no sentence for it. Shoko's page should either drop "read-only" from the "Clone" cells, test it on the day, or state "Contents: read" as the permission the token is given, without saying the docs promise clone works.

Not found: GitHub's statement that read-only Contents suffices to clone, in the seven pages read (PAT, INST, JWT, AUTH, DK, PK, PERM) and in the "Permissions required for fine-grained personal access tokens" and "Permissions required for GitHub Apps" tables (they list REST endpoints; `GET /repos/{owner}/{repo}/tarball/{ref}` is read, but nothing on Git over HTTP).

### Others of #318's list, not asked, noted for the marketer
- (a), (b), (c), (e), (g), (i) were not part of this ticket and are not sourced here. Partial support found on the way: for (e), DK: "you can generate a token with read-only access to a repository's contents" and INST's `permissions` parameter. For (c), G3 (leaving the organization is one way of losing access) and G12 (a deploy key stays active when its creator is removed). For (i), DK: "installation access tokens are decoupled from any GitHub user, which makes them comparable to "service tokens"." That is not a statement about third parties.

## Documentation gaps and things that moved

1. No page shows a last-updated date. Pages are versioned only by what they say that day.
2. JWT page uses "client ID" as the recommended `iss` (the same page's G9 sentence says "ID of your GitHub App", and the example says "Replace YOUR_CLIENT_ID with the ID of your app"). "App ID" and "client ID" are both valid there; a page of ours should say which it means.
3. INST has a new note: "Starting April 27, 2026, GitHub began a staged rollout of a stateless format (ghs_APPID_JWT) to all newly minted GitHub App installation tokens ... If your application expects or relies on installation tokens being exactly 40 characters long, it may not handle this new token format correctly." It matters to any code or text that assumes a fixed token length. (Not verified: whether Shoko's code assumes one; outside this ticket.)
4. The JWT page's API examples send `X-GitHub-Api-Version: 2026-03-10`.
5. G10 carries a condition (the app needs the Contents repository permission) that #318's quote leaves out.
6. G5's "Infinite lifetimes are allowed" is a step-by-step instruction in the UI flow; the URL-parameter default (30 days) differs from it. Do not mix the two.
7. Private key lifetime is stated on PK, not on the JWT page that G9 comes from.
8. Existing `kb/research/connectors.md` section 1.1 covers the same pages in its own words and from a fetcher that truncated some pages; this file's quotes supersede it where they differ. It does not differ on any fact checked here.

## Method and limits

- `curl -sL` of each URL (HTTP 200 on all), HTML tags stripped with a short Python script, then searched. The sentences are from the raw text of the page, not from a model summary.
- Not tested: any live token or clone. Everything here is documentation, not behaviour.
