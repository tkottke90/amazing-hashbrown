---
title: Send a message
order: 1
updated: 2026-12-14
---

Type in the box at the bottom of a chat, headed by the placeholder **Message...**, and send. The reply streams in as the model produces it.

![A chat where the agent searches the wiki and answers with what it found](/img/docs/first-chat-reply-light.png 'The agent searched the wiki, then answered. The tool call it made is shown above the reply.')

## Send and stop

- Press **Enter** to send. Press **Shift+Enter** for a new line.
- On a phone or tablet, **Enter** starts a new line instead. Use the **Send message** button.
- While the agent is replying, the send button becomes **Stop generating**. Select it to stop the reply.

You can send a message with attachments, a [slash command](/docs/chats/slash-commands/) or a [`#tool` mention](/docs/chats/ask-for-a-tool/). The **+** button beside the box (**Add to message**) opens the other options.

## Tool calls

When the agent uses a tool, a row appears in the thread. The row shows the tool and one of three states: **running**, **done** or **interrupted**, with how long the call took. Select the row to open it. It lists the **Tool**, its **Inputs** and its **Output**.

Inputs and outputs are what the tool actually received and returned. Read them when the agent's answer looks wrong: a bad answer often traces back to a bad search term or an empty result.

## Where a chat is kept

Each chat is a **thread** in the sidebar. See [Manage threads](/docs/chats/manage-threads/).
