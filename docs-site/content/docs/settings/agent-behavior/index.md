---
title: Agent behavior
order: 6
updated: 2026-12-14
---

**Settings → Agent behavior** groups the settings that shape how the agent runs and what it keeps. It has four cards, plus the [Sub-Agents card](/docs/settings/agent-behavior/sub-agent-roles/). Select **Save changes** at the bottom to apply edits to the four cards; **Discard** drops them.

![The Agent behavior settings page with cards for background processing, conversation history, task board, observability and sub-agents](/img/docs/settings-agent-behavior-light.png 'Settings → Agent behavior. The Sub-Agents card at the bottom manages roles and saves on its own.')

## Background processing

**Enable after-agent pipeline** runs background enrichment after each agent response. It is on by default.

#### In the app

1. In the **Background processing** card, turn **Enable after-agent pipeline** on or off.
2. Select **Save changes**.

#### In config.yaml

```yaml
afterAgent:
  enabled: true
```

## Conversation history

| Field in the app                                    | `config.yaml` key           | Default | What it does                                                                                                                                                       |
| --------------------------------------------------- | --------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Show error messages**                             | `chat.showErrorMessages`    | off     | Shows raw error messages in the chat.                                                                                                                              |
| **Wrap long lines in code blocks**                  | `chat.codeBlockWrap`        | off     | Wraps long lines instead of scrolling sideways.                                                                                                                    |
| **Hide inactive threads from sidebar after (days)** | `chat.sidebarRetentionDays` | 7       | Threads idle longer than this leave the sidebar. `0` turns it off. Nothing is deleted: hidden threads stay on the Threads page, and continuing one brings it back. |

#### In the app

1. In the **Conversation history** card, change the fields.
2. Select **Save changes**.

#### In config.yaml

```yaml
chat:
  showErrorMessages: false
  codeBlockWrap: false
  sidebarRetentionDays: 7
```

## Task board

**Hide Done tasks from the board and Inbox after (days)** (`taskBoard.doneRetentionDays`, default 5) hides Done tasks that have not been touched for that long. `0` turns it off. Hidden tasks are not deleted. They stay available through the **Show Archived** toggle, and touching one brings it back.

#### In the app

1. In the **Task board** card, set the number of days.
2. Select **Save changes**.

#### In config.yaml

```yaml
taskBoard:
  doneRetentionDays: 5
```

## Observability

Tracing records spans for agent runs, kept locally in the database. **Enable tracing** is on by default. When it is on, **Span output preview characters** sets how much of each model reply or tool result is kept (default 500; `-1` keeps everything, `0` keeps none).

#### In the app

1. In the **Observability** card, turn **Enable tracing** on or off.
2. Set **Span output preview characters**.
3. Select **Save changes**.

#### In config.yaml

```yaml
observability:
  enabled: true
  spanOutputPreviewChars: 500
```
