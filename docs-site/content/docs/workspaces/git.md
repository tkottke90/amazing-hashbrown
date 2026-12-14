---
title: Git
order: 10
updated: 2026-12-14
---

A workspace created with **Git repository** turned on tracks a remote. Its git controls sit in the header of the [Files tab](/docs/workspaces/files/).

## What the controls show

- A **branch** menu with the current branch. It lists local and remote branches; choose one to check it out.
- **↑N ↓N** when the branch is ahead of or behind its remote: commits you have not pushed, and commits you have not pulled.
- A loading note, "Loading git status…", while it checks.

## Sync, push and branches

- **Sync** fetches from the remote and then fast-forwards the current branch. It only fast-forwards: if your history has diverged, it stops and shows git's own error instead of merging or overwriting anything.
- **Push** pushes the current branch to the remote.
- **New branch** reveals a name field (`new-branch-name`). Enter a name and select **Create**; **Cancel** closes the field.

Errors from git appear next to the controls.

## Credentials

Fetching and pushing over HTTPS needs a GitHub personal access token. Set it in [Git credentials](/docs/settings/workspaces/git-credentials/); the app uses it for clone, fetch, sync and push.

## What these controls do not do

There is no commit button, no merge and no conflict resolution here. Commits come from the agent or from you outside the app.
