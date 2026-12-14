---
title: Workspace retrospectives
order: 7
updated: 2026-12-14
---

A workspace retrospective is a single HTML page that looks back at a whole workspace: its chat, every task and every run. Use it to find out what a workspace did and where it went wrong.

## Generate one

On the [workspace page](/docs/workspaces/the-workspace-page/), select **Retrospective**. On a phone, open **Actions** and select **Generate** beside **Retrospective report**. It opens in a new browser tab and is built when you ask, so it is always current.

## What is in it

- **Goal**: the workspace's goal, if it has one.
- **Summary**: counts of tasks, task runs, failures, wiki writes, anomalies and handoffs.
- **What happened, and why**: a short written account. See the next section.
- **Anomalies** and **Handoffs**: the same rule-based flags as in a [task report](/docs/activity-and-reports/task-reports/), across all tasks.
- **Chat**: the workspace chat's turns, tool calls and failures, taken from its [thread report](/docs/activity-and-reports/thread-reports/).
- **Tasks**: every task with its runs and how each ended.

## The written account

**What happened, and why** is written by a model in one extra call over the same evidence as the rest of the report. It uses the provider and model of the workspace's chat thread, or the default if there is none. Everything else in the report is computed without a model.

If no model is available the account is left out and the report still renders in full.

If that provider is remote, the report's evidence is sent to it for that call, like any other prompt. With a local provider such as Ollama it stays on your machine. See [Your data stays yours](/docs/concepts/your-data/).
