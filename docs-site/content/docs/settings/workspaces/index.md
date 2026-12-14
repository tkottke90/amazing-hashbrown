---
title: Workspaces settings
order: 3
updated: 2026-12-14
---

**Settings → Workspaces** holds the credentials workspaces use to reach outside services. It has two tabs:

- **Trackers**: tokens for linking tasks to issues in an external tracker. See [Issue trackers](/docs/settings/workspaces/issue-trackers/).
- **Git**: a token for cloning and syncing repositories over HTTPS. See [Git credentials](/docs/settings/workspaces/git-credentials/).

For workspaces themselves, see [Workspaces and tasks](/docs/workspaces/workspaces-and-tasks/).

Both tokens can be kept out of `config.yaml` by naming an environment variable instead of pasting the token. Both tabs use **Save changes**.
