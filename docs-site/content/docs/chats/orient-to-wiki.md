---
title: Orient a chat to a wiki
order: 6
updated: 2026-12-14
---

Orienting a chat to a wiki gives the agent that wiki's overview in every reply: its schema, index and recent log. Use it when the whole conversation is about one body of knowledge, so the agent does not have to find the wiki itself first.

## Orient a chat

1. Select **+** (**Add to message**) beside the message box.
2. Open **Orient to wiki** and tick a wiki. The menu only appears when you have at least one wiki.
3. A card in the thread confirms it: **Oriented to wiki** and the wiki's name.

A chat has one orientation at a time. Ticking another wiki replaces it.

## Clear the orientation

Open **Orient to wiki** again and select **Clear wiki orientation**. The thread shows **No longer oriented to a wiki**. This only clears what you set here. If the agent oriented itself to a wiki through a tool call, content it already pulled in stays in the conversation.

Orientation adds the wiki's overview to what the model reads each turn, so it uses some of the [context budget](/docs/concepts/context-is-scarce/). For what a wiki holds, see [Use the wiki](/docs/wiki/use-the-wiki/).
