---
title: Human-in-the-loop
order: 2
updated: 2026-12-13
redirectFrom:
  - /docs/concepts/human-in-the-loop/
---

An agent that never asks is an agent that guesses. This harness lets the agent stop and ask you.

## Asking you a question

When the agent needs a decision, it calls its `ask_user` tool. The run pauses and the question appears in the thread as a prompt. A question comes in one of three forms:

- **yes or no**
- **multiple choice**, with a list of options
- **free text**

Answer it and the run continues from where it stopped. The same mechanism covers approvals.

![A chat thread where the agent asks for approval before running a shell command, with Deny, Approve and remember, and Approve buttons](/img/docs/human-in-the-loop-approval-light.png 'An approval prompt for a shell command. The run is paused until you answer with Deny, Approve or Approve & remember.')

## Approving a shell command

Before the agent runs a shell command, the run pauses and shows the command, with a **View command** link and three buttons:

- **Deny**: the command does not run.
- **Approve**: it runs once.
- **Approve & remember**: it runs, and the same command is not asked about again in this chat.

In a workspace chat you can skip these prompts entirely. See [Auto-approve shell commands](/docs/chats/auto-approve-shell/).

## Tasks that need you

A task that cannot go on without you moves to the **waiting on you** state, and a task that is blocked by something outside the agent is marked blocked. Both show up in the **Inbox** and on the task board. A task can also be handed off to you with notes explaining why. Resolving a hand-off gives the next run your guidance to work from.

## Limits

- You cannot answer a prompt in an archived thread. Unarchive it first.
- A run that exhausts its retries is escalated to you rather than quietly looping or failing.
- If the agent should have asked and did not, say so in the thread. A small model will sometimes narrate that it should ask without calling the tool.
