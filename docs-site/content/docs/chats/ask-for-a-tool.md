---
title: Ask for a tool by name
order: 4
updated: 2026-12-14
---

Type `#` and a tool's id in a message to tell the agent to use that tool for this request. For example, `Check the router page #wiki_read_page`. It is useful when the agent keeps answering from memory instead of looking something up.

## Use it

1. Type `#` after a space, or at the start of a message. A menu lists matching tools.
2. Pick one with the arrow keys and **Enter** or **Tab**. The id is inserted.
3. Send the message.

Only tools that are enabled for the chat appear in the menu. If you type an id that is not available, the app ignores it without a warning, so a typo or a disabled tool simply has no effect. To change which tools a chat has, see [Edit a chat's tools](/docs/chats/edit-thread-tools/).

A `#` in the middle of a word, such as `issue#172`, is not a mention.
