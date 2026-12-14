---
title: Thread reports
order: 5
updated: 2026-12-14
---

A thread report is a single HTML page describing everything that happened in one thread: the turns, the tool calls, what failed and the full conversation. Use it to find out why a thread went wrong or to share what happened. It is a debugging aid, not a summary.

## Generate one

Open it from any of these. The report opens in a new browser tab.

- The report button on a row of the [Threads page](/docs/activity-and-reports/threads/).
- **Generate thread report** in a thread's options menu in the sidebar.
- The report button in a [workspace chat](/docs/workspaces/workspace-chat/), a wiki chat, an archived thread and a task run's thread.

The report is built each time you ask, from the stored thread and its traces. It is not saved anywhere, so it always reflects the thread as it is now.

## Stats

The top of the report counts **Turns**, **Tool calls**, the **Most popular tool**, **Failures** and **Wiki writes**.

## Tool calls and failures

**Tool Calls** lists every tool the agent called and how many times. A tool whose calls failed shows its failure count with an example error message, so "23 of 23 `fetch_url` calls failed" is visible at a glance. A call that paused for your approval or answer is marked paused, not failed.

**Other Failures** covers errors that were not tool calls. A context-length error is listed separately from everything else.

## Trace

**Trace** is the timeline: one entry per turn, plus background steps such as wiki extraction after a reply and title generation. Each shows when it ran, the provider and model, and the tokens used. A turn that failed shows its error.

## Conversation

**Conversation** is the full message history in order, with tool calls and, when the model produced them, its thinking. A finished reply has an **Export as eval case** link that opens the thread in the app to export that reply as an evaluation scenario.
