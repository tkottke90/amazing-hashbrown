---
title: Schedule a task
order: 14
updated: 2026-12-14
redirectFrom:
  - /docs/guides/schedule-a-task/
---

A task can run once at a set time, or repeat on a cron schedule.

## Create one

Open a workspace and ask the agent for the task you want, including when it should run, or create it from the workspace's task board. A scheduled task appears in the **Scheduled** lane until it fires. Check the **Inbox** to see all of your tasks in one list.

## Repeating tasks

A repeating task follows a cron expression and can have a limit on how many times it runs. It stops when that limit is reached. It pauses itself after consecutive failures so a broken task does not keep burning model time. A repeating task's own agent can also end its schedule early when it decides no more runs are needed. You can re-enable a paused or disabled schedule.

If the app was down when a run was due, one catch-up run happens after it starts again. Fire times earlier in the current day than the moment you created the schedule are skipped, and you get a warning at creation.

## Reading the result

Each run keeps its conversation and a summary of how it ended. For a workspace task, the **task file** holds the goal, notes and the latest outcome. A new run reads it first, so repeating tasks build on earlier runs.

## When it needs you

If the task cannot continue, it moves to **waiting on you** or **blocked** and shows up in the Inbox. Answer or resolve it and the next run picks up from there.

## Avoiding duplicates

When an agent creates scheduled tasks, near-identical ones are detected by matching their text and are not created twice.
