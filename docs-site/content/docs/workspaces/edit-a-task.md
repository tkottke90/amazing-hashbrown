---
title: Edit a task
order: 13
updated: 2026-12-14
---

Click a card on the [task board](/docs/workspaces/task-board/) to open the **Task details** drawer. Changes apply when you select **Save changes**.

![The task drawer open on a task, with title, description, outcome, plan and assignment fields](/img/docs/workspace-task-drawer-light.png 'Click a card to open the task drawer.')

## What the task says

- **Title** and **Description**: what needs to be done.
- **Outcome**: a clear definition of done. The agent works toward it.
- **Plan**: an ordered list of steps. **Add a step** adds one, steps can be dragged to reorder, and each can be ticked off. The sparkle button (**Generate plan with AI**) drafts a plan for you.

## Where it sits

- **Move to**: moves the task to another lane. See [The task board](/docs/workspaces/task-board/).
- **Status**: the task's current state.
- **Depends on**: make this task wait for another. **Require success** means the other task must finish successfully, and **OK if paused** lets this task proceed while that one is paused.
- **Assigned to**: **Unassigned**, **User** or **Agent**. The agent only picks up tasks assigned to it; a task assigned to **User** is never run by the agent, and only you can close it.
- **Due date**
- **Model**: the model the task runs on. **System default** follows your [model settings](/docs/settings/model-settings/).
- **Workspace**: the workspace the task belongs to.

## Trigger

**Trigger** sets how a run starts: **Manual**, **Webhook**, **Scheduled (once)** or **Scheduled (repeat)**. The two scheduled kinds are covered in [Schedule a task](/docs/workspaces/schedule-a-task/).

A **Webhook** task gets its own URL once it is saved. Copy it with the copy button; **Regenerate URL** replaces it and invalidates the old one.

## Tracker

**Tracker** links the task to an issue in a configured tracker: pick the tracker, then paste the issue's URL. Where the tracker supports it, **Create new … item** creates the issue instead. Trackers are set up in [Issue trackers](/docs/settings/workspaces/issue-trackers/).

## When a task is stuck

A blocked task whose last run handed off shows **Why this got stuck**, with the agent's note, and a **Hand-Off Guidance** box to tell the agent how to approach it differently. An **Externally blocked** badge means the agent needs something only you can do first.

## Archive and the task report

**Archive** hides a finished task from the board and the Inbox; **Unarchive** brings it back. **Task Report** opens a [task report](/docs/activity-and-reports/task-reports/) on the task's runs. Each run, and how it ended, is listed in the task's run history.
