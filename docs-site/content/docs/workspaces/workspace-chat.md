---
title: Workspace chat
order: 11
updated: 2026-12-14
---

The **Chat** tab is a conversation that belongs to the workspace. It works like [any chat](/docs/chats/send-a-message/), with the workspace's folder, tasks and goal already in context, so you can ask for work without re-explaining the project.

## Ask the agent for a to-do

You can ask the agent to leave you a task instead of doing the work itself, for example "add a to-do for me to upgrade pve-01, I'll do that part myself". It appears in the Backlog lane assigned to you, and the agent does not run it. See [Tasks assigned to you](/docs/workspaces/task-board/#tasks-assigned-to-you).

## One rolling thread

A workspace has one thread at a time, not a tree of conversations: there is no fork button. When the thread gets long, the app summarises it and reads those summaries back into the workspace's context, so earlier work is not lost.

## Summarise

**Summarise** writes a summary of the conversation so far on demand. The tab shows **Summarising…** while it runs. Summaries are markdown files in the workspace's `.hashbrown/summaries/` folder, and they are read back into the workspace chat's context.

## Replace Thread

**Replace Thread** starts a fresh conversation. It asks **Replace this thread?** first, then:

1. Writes a final summary of the old thread.
2. Archives the old thread, with `(replaced)` added to its title.
3. Starts a blank thread in the workspace. Nothing is copied over except what the summary carries.

Use it when the old thread has drifted or grown unwieldy. The old thread is archived, not deleted.

## Thread report

The report button beside them opens a [thread report](/docs/activity-and-reports/thread-reports/) for the workspace thread.

## Composer features

The composer is the normal one: [attachments](/docs/chats/attachments/), [slash commands](/docs/chats/slash-commands/), [model choice](/docs/chats/choose-a-model/) and [wiki orientation](/docs/chats/orient-to-wiki/). Two things differ in a workspace:

- **Auto-approve shell** is available here and belongs to the workspace. See [Auto-approve shell commands](/docs/chats/auto-approve-shell/).
- Wiki writes follow the workspace's [write scope](/docs/wiki/control-what-it-writes/).
