---
title: GitHub
description: Index a public repository by URL, or a private one with a fine-grained token.
---

# GitHub

One library is one repository, on a branch you choose (the default branch if you leave it empty).

## Public repository

Paste the repository as `owner/name` or a github.com URL. There is nothing to authorize.

Every sync first checks that the repository is still public. If it was made private, the sync stops, adds nothing, and the library says so. What was indexed while it was public stays searchable until you delete the library; to keep syncing the repository, add it as a private repository with a token.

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

Text files in the repository: documentation, configuration and source code, at the head of the branch. Each file is indexed under its path in the repository, for example `docs/setup.md`, with a link to the file on GitHub.

## What is skipped

- Binary files: by extension (images, audio, video, archives, fonts, PDFs, Office files, compiled code, databases, model weights) and by content.
- Files in dependency, vendored and build directories: `node_modules`, `vendor`, `bower_components`, `jspm_packages`, `Pods`, `Carthage`, `.yarn`, `.pnpm-store`, `.venv`, `venv`, `site-packages`, `__pycache__`, `.tox`, `.bundle`, `elm-stuff`, `.terraform`, `dist`, `build`, `out`, `target`, `obj`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `.parcel-cache`, `.cache`, `.gradle`, `coverage`, `.nyc_output`, `DerivedData`, `__snapshots__`, and `.git`, `.hg`, `.svn`, `.idea`. A directory with one of these names is skipped wherever it is in the tree.
- Lockfiles, such as `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `Cargo.lock`, `poetry.lock` and `go.sum`, and `.DS_Store`.
- Generated files: names ending in `.min.js`, `.min.mjs`, `.min.css`, `.bundle.js`, `.chunk.js`, `.map`, `.snap`, `.pb.go`, `_pb2.py` or `.designer.cs`, and JavaScript or CSS files whose lines average over 300 characters.
- Files larger than 1 MB (1,000,000 bytes), and empty files.
- Files that are not valid UTF-8.
- Symbolic links, submodules, and Git LFS files (only the pointer is in the repository).

Issues, pull requests, discussions and wikis are not indexed.

The library page shows how many files each sync skipped for size or content. Files skipped by their path are not counted.

## How syncing works

Each sync first asks GitHub whether the branch has a new commit. If not, nothing else happens. If it has, Shoko compares the files of the two commits and updates only what changed: new, edited, deleted, moved and renamed files, also after a force push. So at hourly and every-5-minutes syncs, deleted files leave search at the next sync. Once a day Shoko also reads the whole repository. See [Sync and limits](/docs/sync-and-limits).

## Permissions

Anyone you grant this library to can search all of it. See [Teams and access](/docs/teams-and-access).
