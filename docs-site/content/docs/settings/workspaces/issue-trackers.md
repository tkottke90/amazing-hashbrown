---
title: Issue trackers
order: 1
updated: 2026-12-14
---

A tracker lets a task link to an issue in an external system. The **Trackers** tab lists the trackers the server has loaded: **GitHub** and **Todoist**. Each row shows **Not configured**, **Link only** (the token can read but not create) or **Link & create**.

A tracker token is sent to that service whenever the app talks to it. See [Your data](/docs/concepts/your-data/).

## Configure a tracker

#### In the app

1. Open **Settings → Workspaces** and select the **Trackers** tab.
2. Select **Configure** on a tracker.
3. In the dialog, enter the **Personal access token** (GitHub) or **API token** (Todoist). Turn on the switch that sources the token from an environment variable to give the name of a variable, such as `GH_TOKEN`, instead of the token itself.
4. Leave a field blank to keep the saved value. The dialog marks a stored value **Currently set**.
5. Select **Save changes**.

The dialog then tells you what the token can do. For GitHub, a fine-grained token needs **Issues: Read and write** on each repository to create issues. A classic token needs the `repo` scope.

#### In config.yaml

```yaml
workspaces:
  tasks:
    trackers:
      github:
        token: ${GH_TOKEN}
      todoist:
        token: ${TODOIST_TOKEN}
```

A token written as `${NAME}` is read from the environment variable `NAME` when the API starts. A variable that is not set is rejected. A literal token works, but is stored in `config.yaml` as plain text.
