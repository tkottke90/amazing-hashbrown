---
title: Tools
order: 1
updated: 2026-12-28
---

A language model can only produce text. A **tool** is how it does anything else: search the wiki, fetch a web page, run a command, ask you a question. This page explains what a tool is, how the harness runs one, and how to decide which ones the agent should have. If you only want the settings screens, go to [Settings → Tools](/docs/settings/tools/).

## What a tool is

A tool is a named action with a short description and a list of inputs. The harness shows the model that description. When the model decides an action is needed, it replies with the tool's name and the inputs to use, instead of an ordinary answer.

The model never runs anything itself. The harness receives that request, runs the action, and gives the result back to the model as part of the conversation. The model reads the result and either answers or asks for another tool.

So a tool call has three parts: the model's **request**, the harness's **execution**, and the **result** the model reads next. Everything the agent does beyond writing text, such as reading a wiki page or running `git status`, happens this way.

## The loop

One message from you can involve many tool calls. The agent works in a loop:

1. The model reads the conversation and the list of available tools.
2. It either writes a reply, or requests one or more tools.
3. The harness runs them and adds the results to the conversation.
4. The model reads again. Back to step 2, until it replies.

You see each call and its result in the thread. This is why a tool result matters twice: it is what the agent learns from, and it also takes up room in the context window. See [Context is scarce](/docs/concepts/context-is-scarce/).

## What the model sees

The model does not see the tool's code. It sees only the **name**, the **description** and the **inputs**. It picks a tool by reading that description, the way you would pick a button from its label.

That has two consequences:

- A vague or misleading description leads to the wrong tool, or none. In **Settings → Tools** you can rewrite a tool's **Description** and add **Instructions** to steer when it is used. See [Tool settings](/docs/settings/tools/tool-settings/).
- Every tool you offer is text in the prompt, on every call. Offering a hundred tools costs context and gives the model more ways to choose badly. A small local model suffers most.

The model can still pick the wrong tool or give it bad inputs. Treat a tool call like a suggestion from a capable but fallible assistant, not a guarantee.

## Where tools come from

- **Built-in tools** ship with the app: searching and reading the wiki, fetching a web page, running shell commands, asking you a question, and others. Some are always on.
- **MCP tools** come from [MCP servers](/docs/settings/mcp-servers/) you add. MCP (Model Context Protocol) is a standard for a program or service to describe the tools it offers, so the harness can use them without custom code. A server might add a code host, a database or a browser. Servers can also host [resources and prompts](/docs/settings/mcp-servers/#resources-and-prompts), which the agent reads through built-in tools.
- **Skill tools** are tools a [skill](/docs/concepts/skills/) declares. They are offered only while that skill is the active one.

**Settings → Tools** lists all three in one table, with a **Source** column to tell them apart.

## Enabled is not the same as offered

Two separate questions decide whether the model can call a tool:

1. **Is the tool enabled?** A tool that is switched off is unavailable everywhere.
2. **Is it offered in this chat?** An enabled tool still has to be in the set the model is shown for this conversation. **Include by default** controls that globally, and the chat's **Edit tools** drawer controls it for one chat. See [Edit a chat's tools](/docs/chats/edit-thread-tools/).

Built-in tools are normally offered by default. MCP tools are not: a connected server can offer dozens, and listing them all would fill the prompt. Instead the agent has two built-in tools, `search_mcp_tools` and `use_mcp_tools`. It searches the enabled MCP tools by keyword, then asks for the ones it needs. A tool it asks for stays available for the rest of that turn only, and the agent asks again when it needs the tool in a later turn.

If you want an MCP tool offered every time, switch **Include by default** on in its drawer, or assign it to the chat.

## Tools can have side effects

A tool that only reads, such as a wiki search, is low risk. A tool that acts, such as running a shell command, changing files or calling a remote service, can do real damage if the model gets it wrong or is misled by text it read.

The harness has controls for this:

- **Approval.** Before a shell command runs, the agent pauses and asks you. See [Human-in-the-loop](/docs/chats/human-in-the-loop/).
- **Allowlist and denylist** on the shell tool limit what it may run. The denylist still applies when you turn on [auto-approve](/docs/chats/auto-approve-shell/). See [Tool settings](/docs/settings/tools/tool-settings/#shell).
- **Switching a tool off** removes it entirely.

An MCP server is code you choose to run, or a service you send data to. A tool it provides receives whatever the model passes it. Add only servers you trust.

## Choosing which tools to give an agent

Start with less than you think you need.

- **Match tools to the job.** An agent that answers questions from your wiki needs the wiki tools, not a browser and a database.
- **Prefer a few well-described tools** over many overlapping ones. If two tools sound alike, the model will mix them up.
- **Use skills for specialised work.** A tool needed only for one procedure belongs in a skill, so it takes no space the rest of the time.
- **Disable what you do not use.** With an MCP server that has many tools, disable them all and switch on the few you want. See [Enable or disable all of a server's tools](/docs/settings/mcp-servers/#enable-or-disable-all-of-a-servers-tools).
- **Mind the model.** A small local model handles a short tool list better than a long one. A larger model copes with more.
- **Name a tool when the agent ignores it.** Type `#` and the tool's id in a message to tell the agent to use it for that request. See [Ask for a tool by name](/docs/chats/ask-for-a-tool/).

## Tools for sub-agents and tasks

A [sub-agent](/docs/chats/sub-agents/) gets its own tool set, separate from the chat that started it. It cannot ask you questions or start further sub-agents. **Include by default** has a separate setting for sub-agents, so you can offer a tool to chats and keep it away from sub-agents, or the reverse.

## Next steps

- [Settings → Tools](/docs/settings/tools/): see every tool, switch tools on or off.
- [Tool settings](/docs/settings/tools/tool-settings/): the fields in a tool's drawer.
- [MCP servers](/docs/settings/mcp-servers/): add tools from outside the app.
