---
title: Task reports
order: 6
updated: 2026-12-14
---

A task report is a single HTML page covering every run of one task: how each run ended, what went wrong and what was handed off. Use it to see why a task keeps failing or took several tries.

## Generate one

Open the task in its [drawer](/docs/workspaces/edit-a-task/) and select **Task Report**. It opens in a new browser tab and is built each time from the stored runs, so it is always current.

## What is in it

The top counts the task's **Status**, **Runs to complete**, **Total runs**, **Failures**, **Wiki writes** and **Anomalies flagged**.

**Anomalies** lists rule-based warnings, computed from the data rather than written by a model:

- **Repeated failures**: how many runs in a row failed before the last one settled, with the last failure summary.
- **Wiki mismatch**: a wiki page was written to a different wiki than the task's own workspace wiki.
- **Recursion limit** or **Loop stagnation**: a run hit the loop guard and escalated to you. See [Loop guard](/docs/workspaces/workspaces-and-tasks/#loop-guard).

**Handoffs** lists runs where the agent stopped and handed the task back to you, with its note. **Runs** has one section per run with its status and summary and a **Full run report** link, which opens that run's thread report. **Files touched** lists what the task changed in the workspace.

## Workspace-wide view

To see every task in a workspace in one report, use a [workspace retrospective](/docs/activity-and-reports/workspace-retrospectives/).
