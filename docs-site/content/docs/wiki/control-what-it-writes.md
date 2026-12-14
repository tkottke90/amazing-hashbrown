---
title: Control what the agent writes
order: 10
updated: 2026-12-14
---

After each reply, a background step called **AfterAgent** decides whether anything in the turn is worth keeping, and files it in the wiki. It runs after the reply is delivered, so it does not slow the conversation.

Review what it wrote by browsing a domain in the [Document view](/docs/wiki/browse-pages/). You can edit or delete any page.

## Turn it off

With it off, the agent still writes to the wiki when you ask it to, or when it decides to during a turn. Only the automatic step after each reply stops.

#### In the app

1. Open **Settings → Agent behavior**.
2. In **Background processing**, turn off **Enable after-agent pipeline**.
3. Select **Save changes**.

#### In config.yaml

```yaml
afterAgent:
  enabled: false
```

## Where it may write

A turn can only write to some domains. This is its **write scope**:

- A workspace tied to a domain can write only to that domain.
- A chat or workspace with no domain of its own can write to any domain that is not tied to a different workspace.
- When the app cannot tell where a turn came from, it writes nothing.

When the step is unsure a piece of knowledge belongs in a domain, it does not write it. It creates a task that asks you where it should go, or whether to drop it. See [Human-in-the-loop](/docs/chats/human-in-the-loop/).

For the concepts, see [LLM Wiki as agent memory](/docs/wiki/llm-wiki/).
