---
title: Slash commands
order: 3
updated: 2026-12-28
---

Type `/` at the start of a message to run a **skill**: a saved set of instructions for one job. The skills you have, built in or your own, show in a menu. See [Skills and skill-gated tools](/docs/concepts/skills/) for what a skill is.

## Run a skill

1. Type `/` as the first character. The menu lists skills and narrows as you keep typing, for example `/back`.
2. Pick one with the arrow keys and **Enter** or **Tab**, or select it. The command is filled in with a trailing space.
3. Add what you want after it, then send.

**Escape** closes the menu. The menu closes once you type a space after the command, and it does not open while the agent is replying.

In a workspace chat, the workspace's own skills appear along with the app-wide ones.

![The chat message box with a slash typed, showing a menu of skills](/img/docs/chat-slash-menu-light.png 'Typing a slash lists the skills you can run.')

## Run an MCP prompt

Prompts from your [MCP servers](/docs/settings/mcp-servers/) appear in the same menu, marked **MCP**, as `/server-name:prompt-name`. The menu shows each prompt's arguments: `name*` is required and `[name]` is optional.

Type arguments after the command as `name="value"`. Quotes are only needed when the value has spaces; write `\"` for a quote inside them.

```text
/code-host:review pr=42 focus="error handling"
```

If a prompt has only one argument, you can leave out its name. Everything after the command is the value.

```text
/docs:explain how deployments roll back
```

If an argument is missing or unknown, or the server cannot be reached, the prompt does not run and the agent tells you why.

## Make your own

Create a skill in **Settings → Skills**. See [Create a skill](/docs/settings/skills/create-a-skill/). A skill's name is its slash command.
