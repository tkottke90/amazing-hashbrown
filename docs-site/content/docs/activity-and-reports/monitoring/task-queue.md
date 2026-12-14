---
title: Task queue
order: 1
updated: 2026-12-14
---

The **Task Queue — all workspaces** section of [Monitoring](/docs/activity-and-reports/monitoring/) lists every task that is waiting to run or running, from every workspace and from the Inbox. It is the same data as the Queue lane on each [task board](/docs/workspaces/task-board/), in one table. Tasks that need attention, failed or are blocked are not here.

## Columns

- **Task**: the title.
- **Workspace**: which workspace it belongs to.
- **Provider**: the provider and model the task is pinned to, shown as `provider · model`. **System default** means it uses whatever the configured default is when it runs.
- **Status**: **Running** or **Queued**.
- **Elapsed**: how long it has been in that state, counting up each second.
- **Actions**: **Pause** and **Cancel**.

If nothing is queued the section says "Nothing in the queue right now."

## Open a task

Select a row to open the task drawer. See [Edit a task](/docs/workspaces/edit-a-task/).

## Switch the provider

The **Provider** button opens a provider and model picker. Choosing one pins the task to it and the change applies immediately. This is for moving a queued task off an overloaded provider instead of cancelling it. While a task is running the button is disabled ("Can't switch provider while running — pause or cancel instead"). You can also drag a queued task onto another provider in [Provider activity](/docs/activity-and-reports/monitoring/provider-activity/).

## Pause or cancel

**Pause** appears only on a running task. **Cancel** asks "Cancel this task? In-progress work will be discarded." before it acts.
