---
title: Threads, workspaces and tasks
order: 2
updated: 2026-12-14
redirectFrom:
  - /docs/concepts/workspaces-and-tasks/
---

## Threads

A **thread** is one conversation. Threads are stored in the local database and listed on the [Threads](/docs/activity-and-reports/threads/) page. Old threads can be archived, and the sidebar hides threads older than a retention window (seven days by default) to keep the list short. Archived threads can still be viewed, but you cannot answer an agent's question in one.

## Workspaces

A **workspace** groups the work for one project: its tasks, a chat that knows about those tasks, and optionally a dedicated wiki. Create one with `/create-workspace`, or from the **Workspaces** page. Workspace chat carries context across threads, so you do not need to re-explain the project each time a new thread starts.

![The Workspaces page listing three workspaces with their task counts](/img/docs/workspaces-list-light.png 'The Workspaces page lists each workspace with its task count.')

## Tasks

A **task** is a unit of work, usually one the agent can do on its own. A task can also be a to-do assigned to you, which the agent never runs and only you can close; see [The task board](/docs/workspaces/task-board/). Tasks sit on a board with the lanes Backlog, Scheduled, Queue, Needs attention and Done. Create one by asking the agent in a workspace chat, or from the board. A task can also run on a schedule: once at a set time, or repeating on a cron schedule. A repeating task stops after its configured number of runs, pauses itself after repeated failures, and can disable itself when its own agent decides no more runs are needed. You can re-enable it afterwards.

![A workspace task board with one task running in the Queue lane and three waiting in the Backlog lane](/img/docs/workspace-task-board-light.png 'A workspace’s task board, with one task running and three waiting in the Backlog.')

Each time a task runs, that is a **run**, and its conversation is kept so you can see what happened. A run ends when the agent finishes, hits a limit, or asks you something it cannot decide.

## Task files

For a task in a workspace, the app keeps a **task file**: a Markdown file recording the goal, earlier related tasks, notes, the latest outcome and any handoff notes. It is updated on every run, so a new run starts from what earlier runs learned instead of rediscovering it. You can read the file at any time.

## Loop guard

An agent can get stuck repeating the same step. A loop guard enforces a budget on each run. When it triggers, the run gets one narrowed retry and then is escalated to you, which shows up as a task waiting on you.

## Where to look

- [Inbox](/docs/activity-and-reports/inbox/) lists everything waiting on you across all workspaces, plus tasks that belong to no workspace.
- [Monitoring](/docs/activity-and-reports/monitoring/) shows the task queue and what each provider is doing at the moment.
- A [task report](/docs/activity-and-reports/task-reports/) shows every run of a task and how it ended.

## Next

[Create a workspace](/docs/workspaces/create-a-workspace/), then see [the task board](/docs/workspaces/task-board/) for how tasks move.
