---
title: Inbox
order: 3
updated: 2026-12-16
---

**Inbox** in the sidebar is the one place to find everything that needs you, whichever workspace it is in. The number next to it counts the tasks waiting on you right now.

A task is listed here when:

- it belongs to no workspace. These are your own to-do list, and the agent can see and work on them too; or
- it belongs to a workspace and is assigned to you, or is on the board's **Attention** lane (waiting on your answer, failed, paused, a failed dependency, a paused schedule, or blocked on something only you can do).

A workspace task leaves the Inbox as soon as it stops needing you: answer the question, retry it, or mark it Done. A Done workspace task never appears here. Tasks that sit in a workspace without needing you stay on that workspace's [task board](/docs/workspaces/task-board/).

![The Inbox page with tasks grouped under Due soon and No due date](/img/docs/inbox-light.png 'The Inbox: tasks without a workspace, grouped by whether they have a due date.')

## Reading the list

Tasks are grouped into **Due soon**, sorted by due date, and **No due date**. Each row shows:

- **Task**: the title, an **Archived** badge when it is archived, and the outcome underneath if one is set.
- **Workspace**: the workspace the task belongs to, or a dash.
- **Reason**: why it needs you, such as _Waiting on your answer_, _Failed_ or _Assigned to you_. A task with no workspace that does not need you has no reason.
- **Assigned**: who the task is assigned to, or a dash.
- **Trigger**: how it starts (for example Manual or scheduled), with the next fire time under it for a scheduled task.
- **Status**, **Due** and **Actions**.

The sidebar number counts only the tasks that need you, not every row, so it reaches zero when you are caught up. A task with no workspace that is running or done is listed but not counted. When there is nothing here the page says "Nothing needs you right now".

## Open, create and edit

Select a row to open the task drawer, described in [Edit a task](/docs/workspaces/edit-a-task/). **New task** opens the same drawer empty. In the drawer's **Workspace** field you can move a task into a workspace; it then stays in the Inbox only while it needs you.

To act on a row, open it. The drawer has the same controls as the board: answer the agent's question, retry a failed task, mark a paused one unblocked, or mark a to-do Done.

## Archive a finished task

A row in the Done lane has an archive button (**Archive**, or **Unarchive** once archived). This applies to tasks with no workspace. Archived tasks, and Done tasks older than the retention window, are hidden. The window is five days by default and is set in [Agent behavior](/docs/settings/agent-behavior/).

The **Show archived** switch brings both kinds back. It resets to off every time you open the page.
