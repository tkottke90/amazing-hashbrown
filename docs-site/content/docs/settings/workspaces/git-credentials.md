---
title: Git credentials
order: 2
updated: 2026-12-14
---

The **Git** tab holds a GitHub personal access token. The app uses it to authenticate git operations for workspaces and projects over HTTPS: clone, fetch, sync and push.

It is separate from the [issue tracker](/docs/settings/workspaces/issue-trackers/) token, which only talks to the issue API. To use one token for both, point both at the same environment variable.

#### In the app

1. Open **Settings → Workspaces** and select the **Git** tab.
2. Enter the **Personal access token**, or turn on the switch that sources it from an environment variable and give a name such as `GH_TOKEN`.
3. Leave the field blank to keep the saved value.
4. Select **Save changes**.

#### In config.yaml

```yaml
workspaces:
  git:
    github:
      token: ${GH_TOKEN}
```

The token is sent to GitHub on every git operation. Give it the smallest scope that works, and prefer the `${GH_TOKEN}` form so it never sits in `config.yaml`.
