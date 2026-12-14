---
title: Monitoring
order: 4
updated: 2026-12-14
---

**Monitoring** in the sidebar answers two questions at a glance: what is queued to run right now, and who is using each model provider's capacity. It has two sections, one page each.

![The Monitoring page with the task queue and the provider activity view](/img/docs/monitoring-light.png 'Monitoring: the task queue above, provider activity below.')

## What is on the page

- [Task queue](/docs/activity-and-reports/monitoring/task-queue/): every task that is queued or running, across all workspaces, with buttons to pause, cancel or switch the provider.
- [Provider activity](/docs/activity-and-reports/monitoring/provider-activity/): for each configured provider, which requests hold a slot and which are waiting.

## What it is not

Monitoring shows the present. Provider activity is held in memory, updates live and starts empty after a restart. Nothing on this page is a history. For totals over time, such as tokens per provider or tool failure rates, add a [System widget](/docs/dashboards/system-widgets/) to a dashboard.

The page does not decide that anything is stuck. It shows status and how long each task has been in it, and leaves the judgement to you.
