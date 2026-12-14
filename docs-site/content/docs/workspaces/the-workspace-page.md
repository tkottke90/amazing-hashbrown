---
title: The workspace page
order: 5
updated: 2026-12-14
---

Select a workspace in the list to open it. The header shows its name, a status dot and where it lives on disk. Below are four tabs: **Overview**, **Tasks**, **Files** and **Chat**.

![A workspace page showing the Overview, Tasks, Files and Chat tabs](/img/docs/workspace-overview-light.png 'A workspace has four tabs: Overview, Tasks, Files and Chat.')

## The tabs

- **Overview**: the **Goal** (when set) and the description. A [project](/docs/workspaces/projects/) also shows its **Win condition**, **Status** and due date.
- **Tasks**: the [task board](/docs/workspaces/task-board/). The tab label carries the task count.
- **Files**: the [file browser and editor](/docs/workspaces/files/), with [git controls](/docs/workspaces/git/) when the workspace tracks a remote.
- **Chat**: the [workspace chat](/docs/workspaces/workspace-chat/).

The selected tab is kept in the page address (`#tasks`, `#files`, and so on), so a link opens the same tab.

## Header buttons

On a wide screen the header has **Edit**, **Retrospective** and **Delete**. A project also gets **Close project** and **Abandon**.

- **Edit** opens [workspace settings](/docs/workspaces/edit-a-workspace/).
- **Retrospective** generates a [retrospective report](/docs/activity-and-reports/workspace-retrospectives/) on the workspace's chat and task runs.
- **Delete** removes the workspace. See [Edit a workspace](/docs/workspaces/edit-a-workspace/) for what that deletes.

## On a phone

On a narrow screen the buttons move into an **Actions** sheet opened from the header, and a **Details** sheet shows the location and git remote. The tab bar sits at the bottom, with an add button that reads **New task** on most tabs and **Upload file** on Files.

## Status dot

A workspace shows **Active**. A project shows **Active**, **Closing** while you are partway through the close steps, or **Closed**.
