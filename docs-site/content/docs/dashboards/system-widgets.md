---
title: System widgets
order: 7
updated: 2026-12-14
---

A System widget shows a live value the app works out from its own data. Choose **System** as the type in the [widget drawer](/docs/dashboards/add-a-widget/), then pick a **Metric** from the list. The drawer shows a preview ("Loading preview…" while it computes).

![The Add widget drawer with the System type and a metric picked](/img/docs/dashboard-system-widget-light.png 'A System widget: pick a metric and see its live preview.')

## How they behave

- The value is calculated every time the dashboard loads. It is never stored, so nobody, including an agent, can write to it.
- You can change a System widget's **Title**, **Subtitle** and **Metric**. There is no Raw tab and no copy-for-agent button.
- If a metric fails to compute, only that widget is affected; the rest of the dashboard still loads.

## Tasks and workspaces

| Metric                   | Shows                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Workspace Count          | Number of workspaces.                                                                |
| Project Count            | Number of projects.                                                                  |
| Workspace List           | A list of workspaces and projects, each linking to its page.                         |
| Average Runs to Complete | Average number of runs per task that reached Done.                                   |
| Task Non-Completion Rate | Failed plus cancelled tasks as a percentage of all Done, Failed and Cancelled tasks. |

## Usage and cost

| Metric                  | Shows                                                         |
| ----------------------- | ------------------------------------------------------------- |
| Total Inference Spend   | Estimated cost in USD across all recorded usage.              |
| Token Usage by Provider | Pie chart of input plus output tokens per provider, all time. |
| Token Usage by Model    | Pie chart of tokens per model, all time.                      |

Cost is an estimate from the app's own usage records.

## Tools and harness docs

| Metric                        | Shows                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------- |
| Tool Usage                    | Pie chart of how many times each tool was called.                                |
| Tool Failure Rate             | Table of calls, failures and failure rate per tool, worst first.                 |
| Harness Docs Zero-Result Rate | Percentage of the agent's documentation searches that found nothing.             |
| Harness Docs Queries          | Table of what the agent searched the docs for, most recent first, up to 50 rows. |

## Version Info

Shows the running version and commit. If **Check for updates** is on, it also asks GitHub for the latest release and says whether a newer one exists. That is the app's only outbound call of its own accord, and it is off by default. See [Settings → General](/docs/settings/general/) and [Your data stays yours](/docs/concepts/your-data/).
