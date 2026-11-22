---
title: GitHub
description: Index a public repository by URL, or a private one with a fine-grained token.
---

# GitHub

One library is one repository, on a branch you choose (the default branch if you leave it empty).

## Public repository

Paste the repository as `owner/name` or a github.com URL. There is nothing to authorize.

## Private repository

Shoko reads private repositories with a fine-grained personal access token that you create. It needs read-only access to one repository.

1. In GitHub, click your profile picture, then **Settings**.
2. In the left sidebar, open **Developer settings**, then **Personal access tokens**, then **Fine-grained tokens**.
3. Click **Generate new token** and give it a name.
4. Choose an expiration. Your organization may limit the maximum. When a token expires, Shoko can no longer sync until you replace it.
5. Choose the **resource owner**: your account, or the organization that owns the repository.
6. Under **Repository access**, choose **Only select repositories** and pick the repository.
7. Under **Permissions**, set **Contents** to **Read-only**. **Metadata** is read-only and is added for you.
8. Click **Generate token**, copy it, and paste it into Shoko. GitHub shows it once.

If the owner is an organization that requires approval for fine-grained tokens, the token stays pending until an organization owner approves it, and until then it can read only public repositories. A sync fails with an access error in the meantime.

Give the token no write permissions. Shoko never writes to GitHub.

## What gets indexed

Text files in the repository: documentation, configuration and source code. Each file is indexed under its path in the repository.

## What is skipped

- Binary files.
- Lockfiles, vendored directories (such as `node_modules`) and minified or generated files.
- Files larger than 1 MB of text.
- Git submodule contents and Git LFS file contents (only the pointer text exists in the repository).

Issues, pull requests and discussions are not indexed.

The library page lists what was skipped.

## Permissions

Anyone you grant this library to can search all of it. See [Teams and access](/docs/teams-and-access).
