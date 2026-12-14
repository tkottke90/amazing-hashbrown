---
title: The task board
order: 12
updated: 2026-12-14
---

The **Tasks** tab is a board of five lanes. A card moves between lanes as the agent works, and you can move it yourself.

![A workspace task board with one running task and three waiting in the backlog](/img/docs/workspace-task-board-light.png 'A workspace’s task board. Tasks move across the lanes as the agent works through them.')

## The lanes

- **Backlog**: not queued yet. Oldest first.
- **Scheduled**: joins the Queue at its start time. Soonest first.
- **Queue**: runs top to bottom, one at a time. The running task is first.
- **Needs attention**: answer, unblock or retry.
- **Done**: finished or cancelled. Most recent first.

A card shows its status (Pending, Scheduled, Ready, Running, Waiting on you, Blocked, Done, Failed or Cancelled), and a badge showing who it is assigned to: an agent icon, or **You**.

## Add a task

Use **New task**, or ask the agent in the [workspace chat](/docs/workspaces/workspace-chat/). On a phone, the board is a list with a quick-add form: a title ("What needs doing?") and who it is **Assigned to**.

## Tasks assigned to you

The agent can leave you a to-do for a step only a person can do, such as upgrading a server after a review finds pending updates. It appears as a card in **Backlog** with the **You** badge. A task assigned to you is never run by the agent, and the agent cannot close it. It stays open until you move it to **Done**.

If a task assigned to you with the same title is still open, the agent does not create another one. A daily review that finds the same pending update again leaves your existing card alone, so you do not collect duplicates. Once you close it, the next review can create a new one.

Moving a task assigned to you into the Queue asks whether to hand it to the agent. See [Move a card](#move-a-card).

## Move a card

Drag a card to another lane, or open the card and use **Move to** in its drawer. Dragging within the Queue reorders it. Two moves ask a question first:

- Moving to **Scheduled** opens **Schedule task** and asks for a start time.
- Moving a task assigned to you into the Queue asks **Hand to the agent?**. Confirm and it is reassigned to the agent, which runs it when its turn comes.

Some moves are not offered for a task in its current state. **Move to** lists only the lanes that apply, and a lane that needs your answer first is greyed out with "(answer above)".

## Cards that need you

A card in **Needs attention** says why, with the action next to it:

- **Waiting on you**: the agent asked a question. Type the answer in the card's reply form.
- **Failed**: shows the last run's summary and attempt count, with **Retry**.
- **Paused**: **Mark unblocked** puts it back in the Queue.
- **Externally blocked**: the agent needs something only you can do. Use the hand-off guidance in the [task drawer](/docs/workspaces/edit-a-task/) to say what changed, then resume it.
- **Blocked by a dependency**: a task it depends on failed. Take the task over or remove the dependency.
- **Schedule paused** after repeated failures: **Resume schedule**. See [Schedule a task](/docs/workspaces/schedule-a-task/).

A card in **Scheduled** offers **Run now** and **Reschedule**.

## Done, archived and hidden tasks

Done tasks leave the board after a retention window, five days by default and set in [Agent behavior](/docs/settings/agent-behavior/). Nothing is deleted. **Show archived** brings back both aged-out and archived tasks, marked **Archived** where they are. The toggle resets to off whenever you reload the page.

Archived tasks cannot be reopened, rerun or rescheduled until you unarchive them.
