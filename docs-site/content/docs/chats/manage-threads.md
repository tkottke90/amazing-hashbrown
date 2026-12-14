---
title: Manage threads
order: 9
updated: 2026-12-14
---

Every chat is a **thread**. The sidebar lists your recent threads. The **Threads** page lists all of them. Nothing here deletes data unless you choose **Delete**.

![A thread's options menu in the sidebar with Rename, Regenerate title, Copy thread ID, Generate thread report, Archive and Delete](/img/docs/chat-thread-menu-light.png 'The options menu on a thread in the sidebar.')

## Start a new chat

Select **New conversation** at the top of the sidebar.

## Thread options

Open a thread's options menu in the sidebar (**Options for** the thread's title):

| Option                     | What it does                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Rename**                 | Edit the title in place.                                                                                                                                   |
| **Regenerate title**       | Ask the model to write a new title from the conversation.                                                                                                  |
| **Copy thread ID**         | Copy the thread's id, which is useful when reporting a problem or searching traces.                                                                        |
| **Generate thread report** | Open a report on the whole thread in a new tab: the transcript, a timeline of model and tool calls, and counts. It is built fresh each time and not saved. |
| **Archive**                | Remove the thread from the sidebar. It keeps its history and can be opened read-only, without a prompt.                                                    |
| **Delete**                 | Delete the thread. The row asks **Delete this thread?**; choose **Delete** to confirm or **Cancel**.                                                       |

A thread made by forking another shows **Forked from** and the original's title.

## Archived threads

An archived thread is read-only. You cannot send a message, retry or answer a prompt in it. You can still rename it, delete it and generate a report from it. Unarchive it from the **Threads** page to continue the conversation.

## Why a thread disappeared from the sidebar

The sidebar hides threads that have been idle for a while (seven days by default). They are not archived or deleted: they stay on the **Threads** page, and sending a message in one brings it back. Change the window in [Agent behavior](/docs/settings/agent-behavior/), under **Conversation history**.

#### In the app

1. Open **Settings → Agent behavior**.
2. In **Conversation history**, change **Hide inactive threads from sidebar after (days)**. `0` turns hiding off.
3. Select **Save changes**.

#### In config.yaml

```yaml
chat:
  sidebarRetentionDays: 7
```
